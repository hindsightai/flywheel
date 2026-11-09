import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOutcome, parseArgs } from "./verify-install.mjs";

test("parseArgs defaults to the fake harness and a temp home", () => {
  const a = parseArgs([]);
  assert.equal(a.harness, "fake");
  assert.match(a.home, /hindsight-os-verify-/);
  assert.equal(a.keep, false);
  assert.equal(parseArgs(["--harness", "claude_local", "--home", "/tmp/x"]).home, "/tmp/x");
  assert.equal(parseArgs(["--keep"]).keep, true);
  assert.equal(a.managed, false);
  assert.equal(parseArgs(["--managed"]).managed, true);
  assert.equal(a.tarball, null);
  assert.equal(parseArgs(["--tarball", "/tmp/p/x-0.2.0.tgz", "--managed"]).tarball, "/tmp/p/x-0.2.0.tgz");
});

const agent = { role: "general", status: "active" };
const task = { id: "t1", title: "Say hello" };

test("assertOutcome passes when an active agent, its task, and one completed run exist", () => {
  assert.doesNotThrow(() => assertOutcome({ agents: [agent], tasks: [task], runs: [{ status: "completed" }], taskId: "t1" }));
});

test("assertOutcome names the first thing that is missing", () => {
  assert.throws(() => assertOutcome({ agents: [], tasks: [], runs: [], taskId: "t1" }), /active agent/);
  assert.throws(() => assertOutcome({ agents: [{ role: "general", status: "pending_approval" }], tasks: [], runs: [], taskId: "t1" }), /active agent/);
  assert.throws(() => assertOutcome({ agents: [agent], tasks: [], runs: [], taskId: "t1" }), /task/);
  assert.throws(() => assertOutcome({ agents: [agent], tasks: [{ id: "other" }], runs: [], taskId: "t1" }), /task/);
  assert.throws(() => assertOutcome({ agents: [agent], tasks: [task], runs: [{ status: "failed" }], taskId: "t1" }), /completed run/);
});
