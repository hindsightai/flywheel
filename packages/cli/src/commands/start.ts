import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import pc from "picocolors";
import { childEnv, databaseUrl, hindsightUrl, readConfig, writeConfig, type InstanceConfig } from "../config";
import { ensureHindsight } from "../hindsight";
import { currentPaths, type InstancePaths } from "../home";
import { LogFiles } from "../logs";
import { openInstanceSecrets, resolveMemoryCredential, watchCredentialSignal, type SecretReader } from "../memory-credential";
import { migrateAndSeed } from "../migrate";
import { readPid } from "../pid";
import { EmbeddedCluster } from "../postgres";
import { Supervisor, type ChildSpec } from "../supervisor";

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

/**
 * The host the web app is given. Next writes the host it was started with into every URL it builds for itself, and
 * its own URL parser rewrites a loopback address to the name `localhost`: with HOSTNAME=127.0.0.1 the next-intl
 * rewrite comes back as `http://localhost:<port>/en` while the router compares it against `http://127.0.0.1:<port>/`.
 * The two origins differ, so the rewrite is taken for a rewrite to a different server and the page answers 307 to
 * itself — an endless redirect for anything that follows one, a browser included. `localhost` is the one spelling
 * that comes back out of that parser unchanged, so it is the one the web child is started with.
 */
export const WEB_HOSTNAME = "localhost";

/**
 * The address to hand a person, and the only one every part of this agrees on. `next dev` refuses to serve its own
 * development resources to a page whose origin it does not recognise, and `127.0.0.1` is not `localhost` by that
 * check however the name resolves — the IPv4 pin above decides which socket is bound, not which origin Next trusts.
 *
 * Printing the other spelling cost an operator a morning. The page answered 200, every script on it answered 403, so
 * nothing hydrated: the onboarding form showed the name they had typed, a Continue button that never enabled, and no
 * reason for either. `allowedDevOrigins` in apps/web/next.config.ts now accepts both spellings so a typed address
 * works too, but this is the one that has always worked and the one this command says out loud.
 */
export function webUrl(port: number): string {
  return `http://${WEB_HOSTNAME}:${port}`;
}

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
  if (!config) throw new Error(`No configuration at ${paths.config}. Run ${pc.cyan("hindsight-os onboard")} first.`);
  const existing = readPid(paths);
  // `start` was asked to start something, so a running instance is a refusal and stays an error. It still names where
  // the instance already is, because that is what the person wanted; `onboard` answers the same situation as a plain
  // sentence, since the state it was asked to reach is the state it found.
  if (existing) throw new Error(`Instance ${paths.instanceId} is already running (pid ${existing}) at ${webUrl(config.web.port)}. Stop it with ${pc.cyan("hindsight-os stop")} if you want to restart it.`);
  mkdirSync(paths.run, { recursive: true, mode: 0o700 });
  writeFileSync(paths.pidFile, `${process.pid}\n`);

  const logs = new LogFiles(paths.logs);
  const say = (line: string) => {
    logs.write("supervisor", line);
    if (!options.foreground) console.log(pc.dim(`▸ ${line}`));
  };
  const env = childEnv(paths, config);
  // The screen is product copy; command lines and the memory service's resolution chain stay in the log files.
  const note = (line: string) => logs.write("supervisor", line);
  const sup = new Supervisor({ log: say, detail: note });
  let cluster: EmbeddedCluster | null = null;
  let secrets: (SecretReader & { close(): Promise<void> }) | null = null;
  let credentialWatcher: { stop(): void } | null = null;

  const shutdown = async (signal: string) => {
    say(`stopping (${signal})`);
    credentialWatcher?.stop();
    await sup.stop();
    await cluster?.stop();
    await secrets?.close();
    rmSync(paths.pidFile, { force: true });
    rmSync(paths.stateFile, { force: true });
    logs.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    if (config.database.mode === "embedded") {
      cluster = new EmbeddedCluster({ dataDir: paths.postgres, port: config.database.port, log: (l) => logs.write("postgres", l) });
      const { initialised } = await cluster.start();
      say(initialised ? `postgres initialised at ${paths.postgres}` : `postgres started on :${config.database.port}`);
    }
    const migrated = await migrateAndSeed(databaseUrl(config));
    say(migrated.operatorCreated ? "database migrated; operator user seeded" : "database migrated");

    // The model the memory service runs on follows the sign-ins stored on this instance, not only what `onboard`
    // could detect before anyone had signed in: on a fresh machine the wizard's sign-in is the first one there is.
    secrets = openInstanceSecrets(paths, databaseUrl(config));
    let credential = await resolveMemoryCredential(config, secrets, note);
    const memoryConfig = (provider: typeof credential.provider) => ({ ...config, hindsight: { ...config.hindsight, llmProvider: provider } });
    const hindsight = await ensureHindsight({ paths, config: memoryConfig(credential.provider), env: { ...env, ...credential.env }, log: (l) => logs.write("memory", l), say });
    const children: ChildSpec[] = [];
    if (hindsight.child) children.push(hindsight.child);

    const dist = bundleDir();
    if (options.dev || !dist) {
      const root = workspaceRoot();
      children.push(
        { name: "server", command: "pnpm", args: ["--filter", "@hindsight-os/server", "dev"], cwd: root, env, ready: () => httpOk(`http://127.0.0.1:${config.server.port}/api/v1/health`), onOutput: (l) => logs.write("server", l) },
        { name: "web", command: "pnpm", args: ["--filter", "@hindsight-os/web", "dev"], cwd: root, env: webChildEnv(config, env), ready: () => httpAnswers(`http://127.0.0.1:${config.web.port}/`), readyTimeoutMs: 120_000, onOutput: (l) => logs.write("web", l) },
      );
    } else {
      const webServer = join(dist, "web", "apps", "web", "server.js");
      if (!existsSync(webServer)) throw new Error(`The web app is missing from this build (${webServer}). Reinstall with: npm install -g hindsight-os`);
      // The bundles run as production: the Next standalone server expects it, and P2's registry registers the `fake`
      // adapter only when NODE_ENV !== "production" or HOS_FAKE_ADAPTER=1 (the clean-HOME verification sets the latter).
      const production = { ...env, NODE_ENV: "production" };
      children.push(
        {
          name: "server",
          command: process.execPath,
          args: [join(dist, "server.js")],
          // What the bundle ships next to itself: the SQL migrations (Task 2), the onboarding assets (Task 5), the agents' MCP server (Task 1; P2's `agentMcpSpec` honours the variable).
          env: { ...production, HOS_MIGRATIONS_DIR: join(dist, "migrations"), HOS_ONBOARDING_ASSETS_DIR: join(dist, "onboarding-assets"), HOS_AGENT_MCP_BIN: join(dist, "agent-mcp.js") },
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
    if (hindsight.child && envFor) {
      credentialWatcher = watchCredentialSignal(paths, () => {
        void (async () => {
          const next = await resolveMemoryCredential(config, secrets!, note);
          if (next.provider === credential.provider && JSON.stringify(next.env) === JSON.stringify(credential.env)) return;
          credential = next;
          if (next.provider !== config.hindsight.llmProvider) writeConfig(paths, memoryConfig(next.provider));
          say("a sign-in arrived; restarting the memory service so it can use it");
          await sup.restart("memory", { env: envFor(memoryConfig(next.provider), { ...env, ...next.env }) });
        })().catch((err: unknown) => note(`could not restart the memory service with the new sign-in: ${err instanceof Error ? err.message : String(err)}`));
      });
    }
    writeFileSync(paths.stateFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), webUrl: webUrl(config.web.port), apiUrl: `http://127.0.0.1:${config.server.port}`, hindsightUrl: hindsightUrl(config), children: sup.status() }, null, 2));
    say(`ready: ${pc.cyan(webUrl(config.web.port))}`);
    sup.on("gave-up", (name: string) => {
      say(`${name} keeps crashing; see ${logs.path(name)}`);
      void shutdown("gave-up").then(() => process.exit(1));
    });
    // Stay alive until a signal arrives.
    await new Promise(() => {});
  } catch (err) {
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
    .description("Start this instance in the foreground (Postgres, memory service, API, web)")
    .option("--dev", "run the API and web app from the workspace with hot reload", false)
    .option("--foreground", "quiet mode for service managers", false)
    .action(async (opts: { dev: boolean; foreground: boolean }) => {
      const instance = program.opts<{ instance?: string }>().instance;
      await runStart({ instance, dev: opts.dev, foreground: opts.foreground });
    });
}
