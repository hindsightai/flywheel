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
});

test("assertOutcome passes when the CEO, the first task, and one completed run exist", () => {
  assert.doesNotThrow(() =>
    assertOutcome({ agents: [{ role: "ceo", status: "active" }], tasks: [{ identifier: "ONB-1", status: "todo" }], runs: [{ status: "completed" }] }),
  );
});

test("assertOutcome names the first thing that is missing", () => {
  assert.throws(() => assertOutcome({ agents: [], tasks: [], runs: [] }), /CEO/);
  assert.throws(() => assertOutcome({ agents: [{ role: "ceo", status: "pending_approval" }], tasks: [], runs: [] }), /CEO/);
  assert.throws(() => assertOutcome({ agents: [{ role: "ceo", status: "active" }], tasks: [], runs: [] }), /ONB-1/);
  assert.throws(
    () => assertOutcome({ agents: [{ role: "ceo", status: "active" }], tasks: [{ identifier: "ONB-1", status: "todo" }], runs: [{ status: "failed" }] }),
    /completed run/,
  );
});
