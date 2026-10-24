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

const chief = { role: "chief_of_staff", status: "active" };
const conversation = { id: "t1", title: "Getting started" };

test("assertOutcome passes when the Chief of Staff, her conversation, and one completed run exist", () => {
  assert.doesNotThrow(() => assertOutcome({ agents: [chief], tasks: [conversation], runs: [{ status: "completed" }], conversationTaskId: "t1" }));
});

test("assertOutcome names the first thing that is missing", () => {
  assert.throws(() => assertOutcome({ agents: [], tasks: [], runs: [], conversationTaskId: "t1" }), /Chief of Staff/);
  assert.throws(() => assertOutcome({ agents: [{ role: "chief_of_staff", status: "pending_approval" }], tasks: [], runs: [], conversationTaskId: "t1" }), /Chief of Staff/);
  assert.throws(() => assertOutcome({ agents: [{ role: "ceo", status: "active" }], tasks: [conversation], runs: [], conversationTaskId: "t1" }), /Chief of Staff/);
  assert.throws(() => assertOutcome({ agents: [chief], tasks: [], runs: [], conversationTaskId: "t1" }), /conversation/);
  assert.throws(() => assertOutcome({ agents: [chief], tasks: [{ id: "other" }], runs: [], conversationTaskId: "t1" }), /conversation/);
  assert.throws(() => assertOutcome({ agents: [chief], tasks: [conversation], runs: [{ status: "failed" }], conversationTaskId: "t1" }), /completed run/);
});
