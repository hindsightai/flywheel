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
