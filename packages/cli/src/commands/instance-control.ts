import { readFileSync, rmSync } from "node:fs";
import pc from "picocolors";
import { clearPostgresFailure, checkPostgresFailure } from "../postgres-start";
import { readConfig, shownUrl } from "../config";
import { realExec, type Exec } from "../exec";
import type { InstancePaths } from "../home";
import { detectServiceManager } from "../service-manager";
import { realClock, waitHealthy, type Clock, type Fetch } from "../upgrade-steps";
import type { ServiceControl } from "./update";

/** How long `start` and `restart` wait for the service to answer. */
const READY_LIMIT_MS = 2 * 60_000;

export interface ControlDeps {
  /** Null when this machine has no service manager. Found from the platform when not given. */
  manager?: ServiceControl | null | undefined;
  userHome?: string | undefined;
  exec?: Exec | undefined;
  fetch?: Fetch | undefined;
  clock?: Clock | undefined;
  say?: ((line: string) => void) | undefined;
}

/**
 * The service that runs this instance, when one is installed. `start`, `stop` and `restart` go through it. A copy
 * that `start` runs in a terminal stops when the terminal closes, and the service then cannot start, because that
 * copy holds the instance.
 */
export async function installedService(paths: InstancePaths, deps: ControlDeps = {}): Promise<ServiceControl | null> {
  const manager =
    deps.manager !== undefined
      ? deps.manager
      : await detectServiceManager({ instanceId: paths.instanceId, userHome: deps.userHome ?? process.env.HOME ?? "", cli: paths.managedCli, flywheelHome: paths.home, logDir: paths.logs, exec: deps.exec });
  if (!manager) return null;
  return (await manager.status()).installed ? manager : null;
}

/** Starts the service and waits until the server and the web app answer. */
export async function startService(paths: InstancePaths, manager: ServiceControl, deps: ControlDeps = {}): Promise<void> {
  const say = deps.say ?? ((line: string) => console.log(line));
  const config = readConfig(paths);
  if (!config) throw new Error(`No configuration at ${paths.config}. Run ${pc.cyan("flywheel onboard")} first.`);
  if ((await manager.status()).active) {
    say(`Instance ${paths.instanceId} already runs in ${manager.name} at ${shownUrl(config)}.`);
    return;
  }
  clearPostgresFailure(paths);
  await manager.start();
  const clock = deps.clock ?? realClock;
  const gone = async () => {
    checkPostgresFailure(paths);
    return manager.exited?.() ?? null;
  };
  const health = await waitHealthy(config, { fetch: deps.fetch ?? fetch, limitMs: READY_LIMIT_MS, gone, ...clock });
  if (!health.ok) throw new Error(`${manager.name} started, but ${health.reason}. See ${paths.logs}`);
  say(`Started ${manager.name}. Ready at ${pc.cyan(shownUrl(config))}`);
}

export interface Leftovers {
  /** Whether the process is alive. */
  alive?: ((pid: number) => boolean) | undefined;
  /** When the process started, or null when it is gone. */
  startedAt?: ((pid: number) => Promise<Date | null>) | undefined;
  kill?: ((target: number, signal: NodeJS.Signals) => void) | undefined;
  clock?: Clock | undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** `ps` prints the start time in the local time zone, and `Date` reads it the same way. */
function processStart(exec: Exec): (pid: number) => Promise<Date | null> {
  return async (pid) => {
    const r = await exec("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" } });
    const at = r.code === 0 ? new Date(r.stdout.trim()) : null;
    return at && !Number.isNaN(at.getTime()) ? at : null;
  };
}

/**
 * Stops the children of a supervisor that died without stopping them. Each child runs in its own process group, so
 * a child can outlive its supervisor and keep its port. Then the next start cannot listen there. The web app did
 * this on 2026-11-20 and answered every page with no server behind it.
 *
 * The state file names the children. A pid can belong to a new process after the child exits. That process started
 * after the supervisor wrote the state file, so only a process that started before that time is stopped.
 */
export async function stopLeftoverChildren(paths: InstancePaths, o: Leftovers & { exec?: Exec | undefined; say?: ((line: string) => void) | undefined } = {}): Promise<string[]> {
  let state: { startedAt?: string; children?: { name?: string; pid?: number | null }[] };
  try {
    state = JSON.parse(readFileSync(paths.stateFile, "utf8")) as typeof state;
  } catch {
    return [];
  }
  const alive = o.alive ?? isAlive;
  const startedAt = o.startedAt ?? processStart(o.exec ?? realExec);
  const kill = o.kill ?? ((target: number, signal: NodeJS.Signals) => void process.kill(target, signal));
  const clock = o.clock ?? realClock;
  const written = Date.parse(state.startedAt ?? "");
  const stopped: string[] = [];
  for (const child of state.children ?? []) {
    const pid = child.pid;
    if (!pid || !Number.isFinite(written) || !alive(pid)) continue;
    const at = await startedAt(pid);
    // `ps` gives whole seconds, so a child that started in the same second as the state file still counts.
    if (!at || at.getTime() > written + 1000) continue;
    o.say?.(`stopping ${child.name ?? "a child"} (pid ${pid}), left running by a supervisor that stopped`);
    try {
      kill(-pid, "SIGTERM");
    } catch {
      continue;
    }
    const deadline = clock.now() + 10_000;
    while (alive(pid) && clock.now() < deadline) await clock.sleep(250);
    if (alive(pid)) {
      try {
        kill(-pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    }
    stopped.push(child.name ?? String(pid));
  }
  rmSync(paths.stateFile, { force: true });
  return stopped;
}
