import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import pc from "picocolors";
import { accessLink, readAccessToken } from "./access-token";
import { childEnv, databaseUrl, hindsightUrl, isManaged, readConfig, shownUrl, WEB_HOSTNAME, webUrl, writeConfig, type HindsightLlmProvider, type InstanceConfig, type ManagedConfig } from "../config";
import { ensureHindsight } from "../hindsight";
import { currentPaths, type InstancePaths } from "../home";
import { LogFiles } from "../logs";
import { memoryHasModel, openInstanceSecrets, resolveMemoryCredential, watchCredentialSignal, type SecretReader } from "../memory-credential";
import { migrateAndSeed } from "../migrate";
import { readPid } from "../pid";
import { realExec } from "../exec";
import { checkForRelease, scheduleReleaseChecks } from "../release-check";
import { postgresFailure } from "../postgres-start";
import { Pg0Cluster } from "../pg0";
import { EmbeddedCluster, takeShutdownSignals } from "../postgres";
import { Supervisor, type ChildSpec } from "../supervisor";
import { PACKAGE_NAME } from "../version";
import { installedService, startService, stopLeftoverChildren } from "./instance-control";

export interface StartOptions {
  instance?: string | undefined;
  /** tsx watch + next dev from the workspace instead of the bundles. */
  dev?: boolean | undefined;
  /** Run in the foreground and open nothing (the service manager and test-drive set this). */
  foreground?: boolean | undefined;
}

async function httpOk(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * The web app is up as soon as it answers. Its pages redirect — the language is decided per request — so a redirect is
 * not a failure, and nothing here follows one: a page that redirects to itself would otherwise look like a hang and
 * the supervisor would give up on a web app that is running perfectly well.
 */
export async function httpAnswers(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    return true;
  } catch {
    return false;
  }
}

/** `WEB_HOSTNAME` and `webUrl` live in ../config, because `childEnv` hands the web address to the server. */
export { WEB_HOSTNAME, webUrl } from "../config";

/**
 * `localhost` is both loopback addresses, and Node binds whichever its resolver returns first — on macOS ::1, which
 * nothing here can reach. Pinning the resolution to IPv4 makes the web app bind 127.0.0.1: the address this command
 * prints, waits for, and hands the operator.
 */
export const WEB_NODE_ARGS: readonly string[] = ["--dns-result-order=ipv4first"];

/**
 * The web child's environment. Next's standalone server takes its port from PORT and its host from HOSTNAME; both
 * are pinned here, after everything else, so neither the operator's shell nor the instance .env can send the web app
 * to an address the rest of this command does not know about. `next dev` reads no environment variable for its
 * address — the development script passes `-H localhost` itself — so the IPv4 pin travels in NODE_OPTIONS, which is
 * the one channel both children have, and goes last so it wins over anything already there.
 */
export function webChildEnv(config: InstanceConfig, base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const nodeOptions = [base.NODE_OPTIONS, ...WEB_NODE_ARGS].filter((part) => part && part.length > 0).join(" ");
  return { ...base, PORT: String(config.web.port), HOSTNAME: WEB_HOSTNAME, NODE_OPTIONS: nodeOptions };
}

/** Where the bundles live when this file runs from dist/, or null in the workspace. */
function bundleDir(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  return existsSync(join(here, "server.js")) ? here : null;
}

export function workspaceRoot(): string {
  // packages/cli/src/commands → repo root, in the workspace only.
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
}

export async function runStart(options: StartOptions, deps: { paths?: InstancePaths; config?: InstanceConfig } = {}): Promise<void> {
  const paths = deps.paths ?? currentPaths(options.instance);
  const config = deps.config ?? readConfig(paths);
  if (!config) throw new Error(`No configuration at ${paths.config}. Run ${pc.cyan("flywheel onboard")} first.`);
  const existing = readPid(paths);
  // `start` was asked to start something, so a running instance is a refusal and stays an error. It still names where
  // the instance already is, because that is what the person wanted; `onboard` answers the same situation as a plain
  // sentence, since the state it was asked to reach is the state it found.
  if (existing) throw new Error(`Instance ${paths.instanceId} is already running (pid ${existing}) at ${webUrl(config.web.port)}. Stop it with ${pc.cyan("flywheel stop")} if you want to restart it.`);
  mkdirSync(paths.run, { recursive: true, mode: 0o700 });
  writeFileSync(paths.pidFile, `${process.pid}\n`);

  const logs = new LogFiles(paths.logs);
  const say = (line: string) => {
    logs.write("supervisor", line);
    if (!options.foreground) console.log(pc.dim(`▸ ${line}`));
  };
  // A closed terminal makes writes to it fail. The shutdown that SIGHUP starts must still run to its end.
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
  await stopLeftoverChildren(paths, { say });
  const dist = bundleDir();
  const fromWorkspace = Boolean(options.dev) || !dist;
  const env = childEnv(paths, config, process.env, { workspace: fromWorkspace });
  // The screen is product copy; command lines and the memory service's resolution chain stay in the log files.
  const note = (line: string) => logs.write("supervisor", line);
  const sup = new Supervisor({ log: say, detail: note });
  let cluster: EmbeddedCluster | Pg0Cluster | null = null;
  let secrets: (SecretReader & { close(): Promise<void> }) | null = null;
  let credentialWatcher: { stop(): void } | null = null;
  let stopReleaseChecks: (() => void) | null = null;

  const shutdown = async (signal: string) => {
    say(`stopping (${signal})`);
    stopReleaseChecks?.();
    credentialWatcher?.stop();
    await sup.stop();
    await cluster?.stop();
    await secrets?.close();
    rmSync(paths.pidFile, { force: true });
    rmSync(paths.stateFile, { force: true });
    logs.close();
    process.exit(0);
  };
  // The exit hook of embedded-postgres must not exit the process before the supervisor stops its children.
  takeShutdownSignals((signal) => void shutdown(signal));

  try {
    if (config.database.mode === "embedded") {
      // embedded-postgres sends stderr to its callback, then rejects without a reason on early exit.
      let startupOutput: string | null = "";
      const log = (line: string) => {
        if (startupOutput !== null) startupOutput = (startupOutput + line + "\n").slice(-4096);
        logs.write("postgres", line);
      };
      cluster = config.database.engine === "pg0"
        ? new Pg0Cluster(paths, config.database.port)
        : new EmbeddedCluster({ dataDir: paths.postgres, port: config.database.port, log });
      const { initialised } = await cluster.start().catch((cause: unknown) => {
        throw postgresFailure(paths, cause, startupOutput ?? "");
      });
      startupOutput = null;
      say(initialised ? `postgres initialised at ${paths.postgres}` : `postgres started on :${config.database.port}`);
    }
    const migrated = await migrateAndSeed(databaseUrl(config));
    say(migrated.operatorCreated ? "database migrated; operator user seeded" : "database migrated");

    // The model the memory service runs on follows the sign-ins stored on this instance, not only what `onboard`
    // could detect before anyone had signed in: on a fresh machine the wizard's sign-in is the first one there is.
    // A memory service on another computer, or a simulated one, brings its own model.
    const managed = isManaged(config) ? config : null;
    secrets = managed ? openInstanceSecrets(paths, databaseUrl(config)) : null;
    const credential = managed && secrets ? await resolveMemoryCredential(managed, secrets, note, env) : null;
    const memoryConfig = (m: ManagedConfig, provider: HindsightLlmProvider): ManagedConfig => ({ ...m, hindsight: { ...m.hindsight, llmProvider: provider } });
    // With no model the memory service refuses to start, and the first organization needs its bank. So it runs with no
    // model until a sign-in arrives, and the web app opens, which is where a person signs in.
    const noModel = credential === null || memoryHasModel(credential, env) ? {} : { HINDSIGHT_API_LLM_PROVIDER: "none" };
    const memoryInput = managed && credential ? memoryConfig(managed, credential.provider) : config;
    const hindsight = await ensureHindsight({ paths, config: memoryInput, env: { ...env, ...credential?.env, ...noModel }, log: (l) => logs.write("memory", l), say });
    const children: ChildSpec[] = [];
    if (hindsight.child) children.push(hindsight.child);

    if (fromWorkspace || !dist) {
      const root = workspaceRoot();
      children.push(
        { name: "server", command: "pnpm", args: ["--filter", "@hindsightai/server", "dev"], cwd: root, env, ready: () => httpOk(`http://127.0.0.1:${config.server.port}/api/v1/health`), onOutput: (l) => logs.write("server", l) },
        { name: "web", command: "pnpm", args: ["--filter", "@hindsightai/web", "dev"], cwd: root, env: webChildEnv(config, env), ready: () => httpAnswers(`http://127.0.0.1:${config.web.port}/`), readyTimeoutMs: 120_000, onOutput: (l) => logs.write("web", l) },
      );
    } else {
      const webServer = join(dist, "web", "apps", "web", "server.js");
      if (!existsSync(webServer)) throw new Error(`The web app is missing from this build (${webServer}). Reinstall with: npm install -g ${PACKAGE_NAME}`);
      // The bundles run as production: the Next standalone server expects it, and P2's registry registers the `fake`
      // adapter only when NODE_ENV !== "production" or FLYWHEEL_FAKE_ADAPTER=1 (the clean-HOME verification sets the latter).
      const production = { ...env, NODE_ENV: "production" };
      children.push(
        {
          name: "server",
          command: process.execPath,
          args: [join(dist, "server.js")],
          // What the bundle ships next to itself: the SQL migrations (Task 2) and the agents' MCP server (Task 1; P2's `agentMcpSpec` honours the variable).
          env: { ...production, FLYWHEEL_MIGRATIONS_DIR: join(dist, "migrations"), FLYWHEEL_AGENT_MCP_BIN: join(dist, "agent-mcp.js") },
          ready: () => httpOk(`http://127.0.0.1:${config.server.port}/api/v1/health`),
          onOutput: (l) => logs.write("server", l),
        },
        { name: "web", command: process.execPath, args: [...WEB_NODE_ARGS, webServer], env: webChildEnv(config, production), ready: () => httpAnswers(`http://127.0.0.1:${config.web.port}/`), onOutput: (l) => logs.write("web", l) },
      );
    }
    await sup.start(children);
    // A sign-in finished in the wizard reaches the database minutes after all of this started, and a process reads
    // its environment once. The server touches the signal file; the memory service is restarted with what it now has,
    // so the first memory write of a brand-new company works without anyone restarting anything.
    const envFor = hindsight.envFor;
    if (hindsight.child && envFor && managed && secrets && credential) {
      const reader = secrets;
      let current = credential;
      credentialWatcher = watchCredentialSignal(paths, () => {
        void (async () => {
          const next = await resolveMemoryCredential(managed, reader, note, env);
          if (next.provider === current.provider && JSON.stringify(next.env) === JSON.stringify(current.env)) return;
          current = next;
          if (next.provider !== managed.hindsight.llmProvider) writeConfig(paths, memoryConfig(managed, next.provider));
          say("a sign-in arrived; restarting the memory service so it can use it");
          await sup.restart("memory", { env: envFor(memoryConfig(managed, next.provider), { ...env, ...next.env }) });
        })().catch((err: unknown) => note(`could not restart the memory service with the new sign-in: ${err instanceof Error ? err.message : String(err)}`));
      });
    }
    writeFileSync(paths.stateFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), webUrl: shownUrl(config), apiUrl: `http://127.0.0.1:${config.server.port}`, hindsightUrl: hindsightUrl(config), children: sup.status() }, null, 2));
    say(`ready: ${pc.cyan(shownUrl(config))}`);
    // The link goes to the terminal only. A service writes `say` to its log, and the log must not hold the token.
    const token = readAccessToken(paths);
    if (token && !options.foreground) console.log(`Open Flywheel with this link: ${pc.cyan(accessLink(config, token))}`);
    // The built package asks the registry for a new version once a day. The workspace has no release to compare.
    if (!fromWorkspace) {
      stopReleaseChecks = scheduleReleaseChecks(async () => checkForRelease(paths, readConfig(paths) ?? config, realExec), {
        onError: (err) => note(`could not check for a new version: ${err instanceof Error ? err.message : String(err)}`),
      });
    }
    sup.on("gave-up", (name: string) => {
      say(`${name} keeps crashing; see ${logs.path(name)}`);
      void shutdown("gave-up").then(() => process.exit(1));
    });
    // Stay alive until a signal arrives.
    await new Promise(() => {});
  } catch (err) {
    stopReleaseChecks?.();
    credentialWatcher?.stop();
    await sup.stop();
    await cluster?.stop();
    await secrets?.close();
    rmSync(paths.pidFile, { force: true });
    logs.close();
    throw err;
  }
}

export function registerStartCommand(program: Command): void {
  program
    .command("start")
    .description("Start this instance: through its service when one is installed, else in this terminal")
    .option("--dev", "run the API and web app from the workspace with hot reload", false)
    .option("--foreground", "quiet mode for service managers", false)
    .action(async (opts: { dev: boolean; foreground: boolean }) => {
      const instance = program.opts<{ instance?: string }>().instance;
      // The service runs `start --foreground` itself. A terminal copy beside it would hold the instance, and the
      // copy stops when the terminal closes.
      const service = opts.foreground || opts.dev ? null : await installedService(currentPaths(instance));
      if (service) await startService(currentPaths(instance), service);
      else await runStart({ instance, dev: opts.dev, foreground: opts.foreground });
    });
}
