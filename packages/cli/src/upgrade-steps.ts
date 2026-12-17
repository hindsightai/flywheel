import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isManaged, webUrl, type InstanceConfig } from "./config";
import { realExec, type Exec } from "./exec";
import type { InstancePaths } from "./home";
import { Pg0Cluster } from "./pg0";
import { memoryStore } from "./instance-backup";

/**
 * The steps of `update` and `rollback` that wait on something outside this process: the server, Postgres, the web
 * app. Each one takes its clock and its I/O as arguments, so a test runs a 30 minute limit in no time.
 */

export type Fetch = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string>; redirect?: "manual"; signal?: AbortSignal }) => Promise<Response>;

export interface Clock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

const POLL_MS = 2000;

/** The loopback address of this instance's API. `update` never goes through the public address. */
export function apiUrlOf(config: InstanceConfig): string {
  return `http://127.0.0.1:${config.server.port}`;
}

async function call(fetch: Fetch, apiUrl: string, method: string, path: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${apiUrl}${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    throw new Error(`Could not reach Flywheel at ${apiUrl}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) throw new Error(`Flywheel at ${apiUrl} answered ${res.status} to ${method} ${path}`);
  return res.json();
}

/** New work waits. Running work goes on. */
export async function startDrain(apiUrl: string, fetch: Fetch): Promise<void> {
  await call(fetch, apiUrl, "POST", "/api/v1/instance/task-drain", { reason: "update" });
}

/** Lets new work start again. */
export async function endDrain(apiUrl: string, fetch: Fetch): Promise<void> {
  await call(fetch, apiUrl, "DELETE", "/api/v1/instance/task-drain");
}

/**
 * Starts the drain, then polls the lifecycle until no run is running or queued. A drain keeps wakes waiting, so a
 * waiting wake does not block. `onCount` hears the count of runs each time it changes. At `limitMs`, it ends the
 * drain, so the instance takes work again, and throws.
 */
export async function drainAndWait(o: { apiUrl: string; fetch: Fetch; limitMs: number; onCount: (runs: number) => void } & Clock): Promise<void> {
  await startDrain(o.apiUrl, o.fetch);
  const deadline = o.now() + o.limitMs;
  let reported = 0;
  for (;;) {
    let runs: number;
    try {
      const lifecycle = (await call(o.fetch, o.apiUrl, "GET", "/api/v1/instance/lifecycle")) as { runningRuns: number; queuedRuns: number };
      runs = lifecycle.runningRuns + lifecycle.queuedRuns;
    } catch (err) {
      // The update stops here, so new work must not wait for it.
      await endDrain(o.apiUrl, o.fetch).catch(() => undefined);
      throw err;
    }
    if (runs === 0) return;
    if (runs !== reported) o.onCount(runs);
    reported = runs;
    if (o.now() >= deadline) {
      await endDrain(o.apiUrl, o.fetch);
      const minutes = Math.round(o.limitMs / 60_000);
      throw new Error(`${runs} agent ${runs === 1 ? "run still runs" : "runs still run"} after ${minutes} ${minutes === 1 ? "minute" : "minutes"}. Nothing changed, and new work starts again. Try again later, or run the update with --wait-minutes or --no-wait.`);
    }
    await o.sleep(POLL_MS);
  }
}

/** pg0 or the memory container gets this long to stop on its own after the service stops. Then it is told to stop. */
const PG0_GRACE_MS = 15_000;

/**
 * Returns when both databases have stopped. Postgres removes `postmaster.pid` when it stops. The memory service
 * starts its pg0 cluster as its own process, and that cluster can outlive it, so pg0 is told to stop it. For the
 * docker runner, the memory data is in a volume, so the wait is for the container to stop. At `limitMs` it throws,
 * and nothing is copied.
 */
export async function waitForDatabasesDown(paths: InstancePaths, config: InstanceConfig, o: { userHome?: string | undefined; exec?: Exec | undefined; limitMs: number } & Clock): Promise<void> {
  const exec = o.exec ?? realExec;
  const store = memoryStore(config, o.userHome);
  const control = config.database.mode === "embedded" ? join(paths.postgres, "postmaster.pid") : null;
  const memory = store?.kind === "directory" ? join(store.dir, "data", "postmaster.pid") : null;
  // `hindsight.ts` names the container the same as its volume.
  const container = store?.kind === "volume" ? store.volume : null;
  const containerRuns = async () => container !== null && (await exec("docker", ["ps", "-q", "-f", `name=^${container}$`], { timeoutMs: 30_000 })).stdout.trim() !== "";
  const started = o.now();
  let askedMemory = false;
  let askedControl = false;
  for (;;) {
    const running = [control, memory].filter((f): f is string => f !== null && existsSync(f));
    const memoryRuns = (memory !== null && running.includes(memory)) || (await containerRuns());
    if (container && memoryRuns) running.push(`the container ${container}`);
    if (running.length === 0) return;
    if (control && running.includes(control) && !askedControl && o.now() - started >= PG0_GRACE_MS &&
        config.database.mode === "embedded" && config.database.engine === "pg0") {
      askedControl = true;
      await new Pg0Cluster(paths, config.database.port).stopLeftover();
    }
    if (memoryRuns && !askedMemory && o.now() - started >= PG0_GRACE_MS) {
      askedMemory = true;
      if (container) await exec("docker", ["stop", container], { timeoutMs: 120_000 });
      // The same pg0 that `uninstall` uses. Its `stop` runs `pg_ctl stop -w` and returns when postmaster.pid is gone.
      else if (isManaged(config)) await exec("uvx", ["--from", "pg0-embedded", "pg0", "stop", "--name", config.hindsight.pg0Instance], { timeoutMs: 120_000 });
      continue;
    }
    if (o.now() - started >= o.limitMs) throw new Error(`A database did not stop within ${Math.round(o.limitMs / 1000)} seconds: ${running.join(" and ")} still runs. Nothing was copied.`);
    await o.sleep(1000);
  }
}

export type Health = { ok: true; reason?: undefined } | { ok: false; reason: string };

/**
 * The server answers its health check and reaches its database, and the web app answers. With `version`, the server
 * must also report that version, so an old process that still answers does not pass.
 */
export async function healthy(config: InstanceConfig, fetch: Fetch, version?: string): Promise<Health> {
  const api = `${apiUrlOf(config)}/api/v1/health`;
  try {
    const res = await fetch(api, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { ok: false, reason: `the server answered ${res.status} at ${api}` };
    const body = (await res.json()) as { postgres?: { ok?: boolean; error?: string } };
    if (body.postgres?.ok !== true) return { ok: false, reason: `the server cannot reach its database: ${body.postgres?.error ?? "no reason given"}` };
  } catch {
    return { ok: false, reason: `the server did not answer at ${api}` };
  }
  const web = webUrl(config.web.port);
  try {
    const res = await fetch(`${web}/`, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    if (res.status >= 500) return { ok: false, reason: `the web app answered ${res.status} at ${web}` };
  } catch {
    return { ok: false, reason: `the web app did not answer at ${web}` };
  }
  if (version) {
    const info = `${apiUrlOf(config)}/api/v1/instance`;
    try {
      const res = await fetch(info, { signal: AbortSignal.timeout(5000) });
      const reported = res.ok ? ((await res.json()) as { version?: unknown }).version : undefined;
      if (reported !== version) return { ok: false, reason: `the server reports version ${String(reported ?? "none")}. This command started ${version}` };
    } catch {
      return { ok: false, reason: `the server did not answer at ${info}` };
    }
  }
  return { ok: true };
}

/**
 * Polls `healthy` until it passes or `limitMs` ends. Returns the last answer. When `gone` gives a reason, the process
 * that should answer is gone, so the wait ends with that reason.
 */
export async function waitHealthy(config: InstanceConfig, o: { fetch: Fetch; limitMs: number; version?: string | undefined; gone?: (() => Promise<string | null>) | undefined } & Clock): Promise<Health> {
  const deadline = o.now() + o.limitMs;
  for (;;) {
    const health = await healthy(config, o.fetch, o.version);
    if (health.ok || o.now() >= deadline) return health;
    const reason = await o.gone?.();
    if (reason) return { ok: false, reason };
    await o.sleep(POLL_MS);
  }
}

/**
 * `lib/`, the manifest and the shim belong to the home, and every instance in it shares them. So `update` and
 * `rollback` refuse when more than one instance in the home has a service, and name the instances.
 */
export async function assertOneInstance(home: string, serviceInstalled: (instanceId: string) => Promise<boolean>): Promise<void> {
  const instances = existsSync(home) ? readdirSync(home).filter((name) => existsSync(join(home, name, "config.json"))).sort() : [];
  const withService: string[] = [];
  for (const id of instances) if (await serviceInstalled(id)) withService.push(id);
  if (withService.length > 1) {
    throw new Error(`This home holds ${withService.length} instances with a service: ${withService.join(", ")}. They share one installed version, so update and rollback work only with one. Nothing changed.`);
  }
}
