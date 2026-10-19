import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import pc from "picocolors";
import { childEnv, databaseUrl, hindsightUrl, readConfig, type InstanceConfig } from "../config";
import { ensureHindsight } from "../hindsight";
import { currentPaths, type InstancePaths } from "../home";
import { LogFiles } from "../logs";
import { migrateAndSeed } from "../migrate";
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

/** Where the bundles live when this file runs from dist/, or null in the workspace. */
function bundleDir(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  return existsSync(join(here, "server.js")) ? here : null;
}

export function workspaceRoot(): string {
  // packages/cli/src/commands → repo root, in the workspace only.
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
}

export function readPid(paths: InstancePaths): number | null {
  try {
    const pid = Number.parseInt(readFileSync(paths.pidFile, "utf8"), 10);
    if (!Number.isInteger(pid)) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

export async function runStart(options: StartOptions, deps: { paths?: InstancePaths; config?: InstanceConfig } = {}): Promise<void> {
  const paths = deps.paths ?? currentPaths(options.instance);
  const config = deps.config ?? readConfig(paths);
  if (!config) throw new Error(`No configuration at ${paths.config}. Run ${pc.cyan("hindsight-os onboard")} first.`);
  const existing = readPid(paths);
  if (existing) throw new Error(`Instance ${paths.instanceId} is already running (pid ${existing}). Use ${pc.cyan("hindsight-os stop")} first.`);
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

  const shutdown = async (signal: string) => {
    say(`stopping (${signal})`);
    await sup.stop();
    await cluster?.stop();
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

    const hindsight = await ensureHindsight({ paths, config, env, log: (l) => logs.write("memory", l), say });
    const children: ChildSpec[] = [];
    if (hindsight.child) children.push(hindsight.child);

    const dist = bundleDir();
    if (options.dev || !dist) {
      const root = workspaceRoot();
      children.push(
        { name: "server", command: "pnpm", args: ["--filter", "@hindsight-os/server", "dev"], cwd: root, env, ready: () => httpOk(`http://127.0.0.1:${config.server.port}/api/v1/health`), onOutput: (l) => logs.write("server", l) },
        { name: "web", command: "pnpm", args: ["--filter", "@hindsight-os/web", "dev"], cwd: root, env, ready: () => httpOk(`http://127.0.0.1:${config.web.port}/`), readyTimeoutMs: 120_000, onOutput: (l) => logs.write("web", l) },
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
        { name: "web", command: process.execPath, args: [webServer], env: production, ready: () => httpOk(`http://127.0.0.1:${config.web.port}/`), onOutput: (l) => logs.write("web", l) },
      );
    }
    await sup.start(children);
    writeFileSync(paths.stateFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), webUrl: `http://127.0.0.1:${config.web.port}`, apiUrl: `http://127.0.0.1:${config.server.port}`, hindsightUrl: hindsightUrl(config), children: sup.status() }, null, 2));
    say(`ready: ${pc.cyan(`http://127.0.0.1:${config.web.port}`)}`);
    sup.on("gave-up", (name: string) => {
      say(`${name} keeps crashing; see ${logs.path(name)}`);
      void shutdown("gave-up").then(() => process.exit(1));
    });
    // Stay alive until a signal arrives.
    await new Promise(() => {});
  } catch (err) {
    await sup.stop();
    await cluster?.stop();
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
