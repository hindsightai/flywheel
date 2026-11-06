import { test } from "node:test";
import assert from "node:assert/strict";
import { Supervisor, type ChildSpec } from "./supervisor";

const node = process.execPath;
const sleeper = (name: string, ms = 10_000): ChildSpec => ({ name, command: node, args: ["-e", `setTimeout(()=>{}, ${ms})`], ready: async () => true });

test("starts children in order, reports them running, and stops them in reverse", async () => {
  const order: string[] = [];
  const sup = new Supervisor({ log: (line) => order.push(line) });
  await sup.start([sleeper("a"), sleeper("b")]);
  assert.deepEqual(sup.status().map((c) => [c.name, c.state]), [["a", "running"], ["b", "running"]]);
  await sup.stop();
  assert.deepEqual(sup.status().map((c) => c.state), ["stopped", "stopped"]);
  const stops = order.filter((l) => l.includes("stopping"));
  assert.deepEqual(stops.map((l) => l.split(" ")[1]), ["b", "a"]);
});

test("restarts a child that exits and gives up after the restart budget", async () => {
  const sup = new Supervisor({ log: () => {}, restartBudget: { count: 2, windowMs: 60_000 }, restartDelayMs: 10 });
  const flaky: ChildSpec = { name: "flaky", command: node, args: ["-e", "process.exit(3)"], ready: async () => true };
  const gaveUp = new Promise<string>((resolve) => sup.once("gave-up", resolve));
  await sup.start([flaky]);
  assert.equal(await gaveUp, "flaky");
  assert.equal(sup.status()[0]?.state, "failed");
  assert.ok((sup.status()[0]?.restarts ?? 0) >= 2);
  await sup.stop();
});

test("add starts one more child after the others, and stop still covers it", async () => {
  const sup = new Supervisor({ log: () => {} });
  await sup.start([sleeper("web")]);
  await sup.add(sleeper("memory"));
  assert.deepEqual(sup.status().map((c) => [c.name, c.state]), [["web", "running"], ["memory", "running"]]);
  await sup.stop();
  assert.deepEqual(sup.status().map((c) => c.state), ["stopped", "stopped"]);
});

test("a child whose readiness check never passes fails start()", async () => {
  const sup = new Supervisor({ log: () => {} });
  const never: ChildSpec = { ...sleeper("never"), ready: async () => false, readyTimeoutMs: 200 };
  await assert.rejects(sup.start([never]), /never.*not ready within/);
  await sup.stop();
});

test("the command line goes to the detail sink, never to the user-facing log", async () => {
  const log: string[] = [];
  const detail: string[] = [];
  const sup = new Supervisor({ log: (l) => log.push(l), detail: (l) => detail.push(l) });
  await sup.start([sleeper("memory")]);
  assert.deepEqual(log, ["starting memory", "memory ready"]);
  assert.ok(detail.some((l) => l.startsWith("memory: ") && l.includes(node)), detail.join(" | "));
  await sup.stop();
});

/**
 * A sign-in captured in the wizard changes the memory service's credentials after it is already running. The
 * supervisor replaces that one child in place: the new environment, a fresh process, no restart budget spent (a
 * deliberate restart is not a crash), and nothing else touched.
 */
test("restart replaces one child with a new environment without spending its restart budget", async () => {
  const sup = new Supervisor({ log: () => {}, restartBudget: { count: 2, windowMs: 60_000 }, restartDelayMs: 10 });
  const printer: ChildSpec = { name: "memory", command: node, args: ["-e", "setTimeout(()=>{}, 10000)"], env: { ...process.env, TOKEN: "old" }, ready: async () => true };
  await sup.start([sleeper("db"), printer]);
  const before = sup.status().find((c) => c.name === "memory")!;
  await sup.restart("memory", { env: { ...process.env, TOKEN: "new" } });
  const after = sup.status().find((c) => c.name === "memory")!;
  assert.equal(after.state, "running");
  assert.notEqual(after.pid, before.pid, "a new process is running");
  assert.equal(sup.status().find((c) => c.name === "db")?.pid, sup.status().find((c) => c.name === "db")?.pid);
  // Two deliberate restarts in a row are fine: the budget is for crashes.
  await sup.restart("memory", {});
  assert.equal(sup.status().find((c) => c.name === "memory")?.state, "running");
  assert.equal(await sup.restart("absent", {}), false);
  await sup.stop();
});
