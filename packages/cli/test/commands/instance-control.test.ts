import { join } from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fakeExec, tempHome } from "../helpers";
import { defaultConfig, writeConfig } from "../../src/config";
import { instancePaths } from "../../src/home";
import { SystemdManager, type ServiceStatus } from "../../src/service-manager";
import type { Fetch } from "../../src/upgrade-steps";
import { installedService, startService, stopLeftoverChildren } from "../../src/commands/instance-control";
import { runStopAll } from "../../src/commands/stop";
import type { ServiceControl } from "../../src/commands/update";

const { home, cleanup } = tempHome();
after(cleanup);

const clock = { now: () => Date.now(), sleep: async () => {} };

/** A service manager that records what it was asked to do. */
function fakeService(state: { installed: boolean; active: boolean }): ServiceControl & { calls: string[] } {
  const calls: string[] = [];
  return {
    name: "flywheel-test.service",
    calls,
    status: async (): Promise<ServiceStatus> => ({ platform: "systemd", name: "flywheel-test.service", installed: state.installed, active: state.active, pid: state.active ? 4242 : null, definitionPath: "" }),
    start: async () => {
      calls.push("start");
      state.active = true;
    },
    stop: async () => {
      calls.push("stop");
      state.active = false;
    },
  };
}

/** The server reports a reachable database and the web app answers. */
const healthyFetch: Fetch = async (url) => (url.endsWith("/api/v1/health") ? Response.json({ postgres: { ok: true } }) : new Response("", { status: 401 }));

test("start and stop leave the terminal alone when no service is installed", async () => {
  const paths = instancePaths(home, "no-service");
  assert.equal(await installedService(paths, { manager: fakeService({ installed: false, active: false }) }), null);
  assert.equal(await installedService(paths, { manager: null }), null);
});

test("start starts the installed service and waits until the server and the web app answer", async () => {
  const paths = instancePaths(home, "starts");
  writeConfig(paths, defaultConfig("starts"));
  const service = fakeService({ installed: true, active: false });
  const lines: string[] = [];
  await startService(paths, service, { fetch: healthyFetch, clock, say: (l) => lines.push(l) });
  assert.deepEqual(service.calls, ["start"]);
  assert.match(lines.join("\n"), /Started flywheel-test\.service\. Ready at/);
});

test("start names the reason when the service starts and the server does not answer", async () => {
  const paths = instancePaths(home, "no-answer");
  writeConfig(paths, defaultConfig("no-answer"));
  const service = fakeService({ installed: true, active: false });
  let now = 0;
  const fetch: Fetch = async () => {
    throw new Error("connection refused");
  };
  await assert.rejects(
    startService(paths, service, { fetch, clock: { now: () => now, sleep: async (ms) => void (now += ms) }, say: () => {} }),
    /flywheel-test\.service started, but the server did not answer at .*\/api\/v1\/health/,
  );
});

test("start does not start a service that already runs", async () => {
  const paths = instancePaths(home, "runs");
  writeConfig(paths, defaultConfig("runs"));
  const service = fakeService({ installed: true, active: true });
  const lines: string[] = [];
  await startService(paths, service, { fetch: healthyFetch, clock, say: (l) => lines.push(l) });
  assert.deepEqual(service.calls, []);
  assert.match(lines.join("\n"), /already runs in flywheel-test\.service/);
});

test("stop stops the service, so the service manager does not start it again", async () => {
  const paths = instancePaths(home, "stops");
  const service = fakeService({ installed: true, active: true });
  const lines: string[] = [];
  await runStopAll(paths, { manager: service, say: (l) => lines.push(l) });
  assert.deepEqual(service.calls, ["stop"]);
  assert.deepEqual(lines, ["Stopped flywheel-test.service."]);
});

test("a systemd start clears a unit that failed too often, so the start is not refused", async () => {
  const paths = instancePaths(home, "reset");
  const exec = fakeExec({ "systemctl --user reset-failed flywheel-reset.service": {}, "systemctl --user start flywheel-reset.service": {}, "systemctl --user restart flywheel-reset.service": {} });
  const manager = new SystemdManager({ instanceId: "reset", userHome: home, cli: paths.managedCli, flywheelHome: home, logDir: paths.logs, exec });
  await manager.start();
  await manager.restart();
  assert.deepEqual(exec.calls, [
    "systemctl --user reset-failed flywheel-reset.service",
    "systemctl --user start flywheel-reset.service",
    "systemctl --user reset-failed flywheel-reset.service",
    "systemctl --user restart flywheel-reset.service",
  ]);
});

test("start stops a child that a dead supervisor left running, and leaves a process that took its pid later", async () => {
  const paths = instancePaths(home, "leftovers");
  mkdirSync(paths.run, { recursive: true });
  const written = new Date("2026-11-20T00:57:02Z");
  writeFileSync(paths.stateFile, JSON.stringify({ pid: 1, startedAt: written.toISOString(), children: [{ name: "server", pid: 101 }, { name: "web", pid: 102 }, { name: "memory", pid: null }] }));
  const live = new Set([101, 102]);
  const started: Record<number, Date> = { 101: new Date("2026-11-20T03:00:00Z"), 102: new Date("2026-11-20T00:56:59Z") };
  const kills: string[] = [];
  const stopped = await stopLeftoverChildren(paths, {
    alive: (pid) => live.has(pid),
    startedAt: async (pid) => started[pid] ?? null,
    kill: (target, signal) => {
      kills.push(`${target} ${signal}`);
      live.delete(-target);
    },
    clock,
  });
  assert.deepEqual(stopped, ["web"]);
  assert.deepEqual(kills, ["-102 SIGTERM"], "the whole process group of the web app stops, and pid 101 is a newer process");
  assert.equal(existsSync(paths.stateFile), false);
});

test("start kills a leftover child that ignores SIGTERM", async () => {
  const paths = instancePaths(home, "stubborn");
  mkdirSync(paths.run, { recursive: true });
  writeFileSync(paths.stateFile, JSON.stringify({ startedAt: "2026-11-20T00:57:02Z", children: [{ name: "web", pid: 202 }] }));
  const kills: string[] = [];
  let now = 0;
  await stopLeftoverChildren(paths, {
    alive: () => !kills.includes("-202 SIGKILL"),
    startedAt: async () => new Date("2026-11-20T00:57:00Z"),
    kill: (target, signal) => void kills.push(`${target} ${signal}`),
    clock: { now: () => now, sleep: async (ms) => void (now += ms) },
  });
  assert.deepEqual(kills, ["-202 SIGTERM", "-202 SIGKILL"]);
});

test("start finds no leftovers when there is no state file", async () => {
  assert.deepEqual(await stopLeftoverChildren(instancePaths(home, "clean")), []);
});

test("service start ignores a previous failure and surfaces the new Postgres error immediately", async () => {
  const paths = instancePaths(home, "db-failure");
  writeConfig(paths, defaultConfig(paths.instanceId));
  mkdirSync(paths.run, { recursive: true });
  const file = join(paths.run, "postgres-start-error");
  writeFileSync(file, "stale error");
  const service = fakeService({ installed: true, active: false });
  service.start = async () => {
    assert.equal(existsSync(file), false);
    writeFileSync(file, "Postgres failed to start: lock file already exists");
  };
  await assert.rejects(startService(paths, service, {
    fetch: async () => new Response("", { status: 503 }),
    clock: { ...clock, sleep: async () => assert.fail("should report the failure before another poll") },
  }), /lock file already exists/);
});
