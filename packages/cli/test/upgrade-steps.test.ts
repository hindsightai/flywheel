import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeExec, tempHome } from "./helpers";
import { defaultConfig } from "../src/config";
import { instancePaths } from "../src/home";
import { memoryDataDir } from "../src/instance-backup";
import { drainAndWait, healthy, waitForDatabasesDown, waitHealthy, type Fetch } from "../src/upgrade-steps";

const { home, cleanup } = tempHome();
after(cleanup);

const config = defaultConfig("default");
const api = `http://127.0.0.1:${config.server.port}`;

/** A clock that moves only when a step sleeps, so a 30 minute limit takes no time. */
function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

/** A fake server. `lifecycle` answers each poll in turn and repeats the last answer. */
function fakeApi(lifecycle: { runningRuns: number; queuedRuns: number }[]) {
  const calls: string[] = [];
  let poll = 0;
  const fetch: Fetch = async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (url === `${api}/api/v1/instance/task-drain`) return Response.json({ draining: method === "POST", since: null, reason: null, inFlight: 0 });
    if (url === `${api}/api/v1/instance/lifecycle`) {
      const answer = lifecycle[Math.min(poll, lifecycle.length - 1)]!;
      poll += 1;
      return Response.json({ drain: { draining: true, since: null, reason: null, inFlight: 0 }, queuedWakes: 4, companies: 1, activeAgents: 1, quiet: false, ...answer });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetch, calls };
}

test("drainAndWait starts the drain, polls the lifecycle, and reports the count each time it changes", async () => {
  const server = fakeApi([
    { runningRuns: 2, queuedRuns: 0 },
    { runningRuns: 2, queuedRuns: 0 },
    { runningRuns: 1, queuedRuns: 0 },
    { runningRuns: 0, queuedRuns: 1 },
    { runningRuns: 0, queuedRuns: 0 },
  ]);
  const counts: number[] = [];
  await drainAndWait({ apiUrl: api, fetch: server.fetch, limitMs: 30 * 60_000, onCount: (n) => counts.push(n), ...clock() });
  assert.equal(server.calls[0], `POST ${api}/api/v1/instance/task-drain`);
  assert.deepEqual(counts, [2, 1]);
  assert.ok(!server.calls.some((c) => c.startsWith("DELETE")), "the drain stays on for the update");
});

test("at its limit, drainAndWait ends the drain and throws with the running count", async () => {
  const server = fakeApi([{ runningRuns: 3, queuedRuns: 1 }]);
  await assert.rejects(drainAndWait({ apiUrl: api, fetch: server.fetch, limitMs: 30 * 60_000, onCount: () => {}, ...clock() }), /4 agent runs still run after 30 minutes/);
  assert.equal(server.calls.at(-1), `DELETE ${api}/api/v1/instance/task-drain`);
});

test("drainAndWait throws when the server does not answer, and starts nothing", async () => {
  const fetch: Fetch = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(drainAndWait({ apiUrl: api, fetch, limitMs: 60_000, onCount: () => {}, ...clock() }), /Could not reach Hindsight OS/);
});

test("waitForDatabasesDown returns when postmaster.pid is gone from both directories", async () => {
  const userHome = join(home, "down");
  const paths = instancePaths(join(userHome, ".hindsight-os"), "default");
  mkdirSync(paths.postgres, { recursive: true });
  const memory = join(memoryDataDir(config, userHome), "data");
  mkdirSync(memory, { recursive: true });
  writeFileSync(join(paths.postgres, "postmaster.pid"), "1\n");
  const time = clock();
  let sleeps = 0;
  const sleep = async (ms: number) => {
    sleeps += 1;
    if (sleeps === 3) rmSync(join(paths.postgres, "postmaster.pid"));
    await time.sleep(ms);
  };
  const exec = fakeExec({});
  await waitForDatabasesDown(paths, config, { userHome, exec, limitMs: 120_000, now: time.now, sleep });
  assert.ok(sleeps >= 3);
  assert.deepEqual(exec.calls, [], "pg0 is not asked to stop a cluster that has stopped");
});

test("waitForDatabasesDown stops a pg0 cluster that still runs after the service stopped", async () => {
  const userHome = join(home, "pg0-runs");
  const paths = instancePaths(join(userHome, ".hindsight-os"), "default");
  const pid = join(memoryDataDir(config, userHome), "data", "postmaster.pid");
  mkdirSync(join(pid, ".."), { recursive: true });
  writeFileSync(pid, "1\n");
  const stop = `uvx --from pg0-embedded pg0 stop --name ${config.hindsight.pg0Instance}`;
  const exec = fakeExec({ [stop]: {} });
  const stopping: typeof exec = Object.assign(async (...args: Parameters<typeof exec>) => {
    const r = await exec(...args);
    if ([args[0], ...args[1]].join(" ") === stop) rmSync(pid);
    return r;
  }, { calls: exec.calls });
  const time = clock();
  await waitForDatabasesDown(paths, config, { userHome, exec: stopping, limitMs: 120_000, ...time });
  assert.deepEqual(exec.calls, [stop]);
  assert.ok(!existsSync(pid));
});

test("at its limit, waitForDatabasesDown throws and names the file", async () => {
  const userHome = join(home, "stuck");
  const paths = instancePaths(join(userHome, ".hindsight-os"), "default");
  mkdirSync(paths.postgres, { recursive: true });
  writeFileSync(join(paths.postgres, "postmaster.pid"), "1\n");
  await assert.rejects(waitForDatabasesDown(paths, config, { userHome, exec: fakeExec({}), limitMs: 60_000, ...clock() }), new RegExp(`${paths.postgres}/postmaster\\.pid`));
});

test("healthy checks the server's health and the web app, and returns the reason when either fails", async () => {
  const web = `http://localhost:${config.web.port}`;
  const answers = (health: Response | Error, page: Response | Error): Fetch => async (url) => {
    const answer = url === `${api}/api/v1/health` ? health : url.startsWith(web) ? page : new Error("unexpected");
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const ok = () => Response.json({ status: "ok", postgres: { ok: true, latencyMs: 1 }, hindsight: { ok: true, latencyMs: 1, url: "x" } });
  assert.deepEqual(await healthy(config, answers(ok(), new Response(null, { status: 307 }))), { ok: true });
  assert.match((await healthy(config, answers(new TypeError("fetch failed"), new Response("")))) .reason ?? "", /server did not answer/);
  const noDatabase = Response.json({ status: "degraded", postgres: { ok: false, latencyMs: 0, error: "connection refused" }, hindsight: { ok: true, latencyMs: 1, url: "x" } });
  assert.match((await healthy(config, answers(noDatabase, new Response("")))).reason ?? "", /database.*connection refused/);
  assert.match((await healthy(config, answers(ok(), new TypeError("fetch failed")))).reason ?? "", /web app did not answer/);
  assert.match((await healthy(config, answers(ok(), new Response("", { status: 500 })))).reason ?? "", /web app answered 500/);
});

test("for the docker runner, waitForDatabasesDown waits for the container, and stops it after the grace time", async () => {
  const docker = { ...config, hindsight: { ...config.hindsight, runner: "docker" as const } };
  const userHome = join(home, "docker-wait");
  const paths = instancePaths(join(userHome, ".hindsight-os"), "default");
  const name = `${config.hindsight.pg0Instance}-memory`;
  const ps = `docker ps -q -f name=^${name}$`;
  let up = true;
  const calls: string[] = [];
  const exec = async (file: string, args: readonly string[]) => {
    const key = [file, ...args].join(" ");
    calls.push(key);
    if (key === ps) return { code: 0, stdout: up ? "abc123\n" : "", stderr: "" };
    if (key === `docker stop ${name}`) {
      up = false;
      return { code: 0, stdout: name, stderr: "" };
    }
    return { code: 127, stdout: "", stderr: "" };
  };
  await waitForDatabasesDown(paths, docker, { userHome, exec, limitMs: 120_000, ...clock() });
  assert.ok(calls.includes(`docker stop ${name}`));
  assert.equal(calls.at(-1), ps);

  up = true;
  const stuck = async (file: string, args: readonly string[]) => ({ code: 0, stdout: [file, ...args].join(" ") === ps ? "abc123\n" : "", stderr: "" });
  await assert.rejects(waitForDatabasesDown(paths, docker, { userHome, exec: stuck, limitMs: 60_000, ...clock() }), new RegExp(`container ${name}`));
});

test("healthy fails when the server reports another version than the one installed", async () => {
  const web = `http://localhost:${config.web.port}`;
  const fetch: Fetch = async (url) => {
    if (url === `${api}/api/v1/health`) return Response.json({ status: "ok", postgres: { ok: true, latencyMs: 1 } });
    if (url === `${api}/api/v1/instance`) return Response.json({ provides: {}, version: "0.2.1" });
    if (url.startsWith(web)) return new Response(null, { status: 200 });
    throw new Error("unexpected");
  };
  assert.deepEqual(await healthy(config, fetch, "0.2.1"), { ok: true });
  assert.match((await healthy(config, fetch, "0.3.0")).reason ?? "", /reports version 0\.2\.1.*0\.3\.0/);
});

test("waitHealthy stops at once when the service says its process is gone, and gives that reason", async () => {
  const down: Fetch = async () => {
    throw new TypeError("fetch failed");
  };
  const c = clock();
  let asked = 0;
  const gone = async () => (++asked >= 2 ? "Hindsight OS stopped after the start" : null);
  const health = await waitHealthy(config, { fetch: down, limitMs: 5 * 60_000, gone, ...c });
  assert.deepEqual(health, { ok: false, reason: "Hindsight OS stopped after the start" });
  assert.ok(c.now() < 60_000, "it does not wait out the limit");
});
