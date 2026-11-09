import { test } from "node:test";
import assert from "node:assert/strict";
import { migrationProblems, unsafeEnumUse } from "./check-migrations.mjs";
import { assertDataRemains, assertOutcome, higherVersion, parseArgs, restartCommandFor, upgradeMigration, variantManifest } from "./verify-install.mjs";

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

test("parseArgs: --upgrade runs the managed copy, because update and rollback work on it", () => {
  assert.equal(parseArgs([]).upgrade, false);
  const a = parseArgs(["--upgrade"]);
  assert.equal(a.upgrade, true);
  assert.equal(a.managed, true);
});

test("higherVersion counts up the patch, or the pre-release number of a next version", () => {
  assert.equal(higherVersion("0.1.0", 1), "0.1.1");
  assert.equal(higherVersion("0.1.9", 2), "0.1.11");
  assert.equal(higherVersion("0.2.0-next.3", 1), "0.2.0-next.4");
  assert.equal(higherVersion("0.2.0-next.3", 2), "0.2.0-next.5");
  assert.throws(() => higherVersion("1.0", 1), /Not a release version/);
});

test("the upgrade migration is the next entry in the journal, newer than the last, and passes the migration check", () => {
  const journal = { version: "7", dialect: "postgresql", entries: [{ idx: 56, version: "7", when: 1794198698853, tag: "0056_instance_acknowledged_version", breakpoints: true }] };
  const m = upgradeMigration(journal);
  assert.equal(m.tag, "0057_verify_upgrade");
  assert.deepEqual(m.journal.entries.at(-1), { idx: 57, version: "7", when: 1794198698854, tag: "0057_verify_upgrade", breakpoints: true });
  assert.equal(m.journal.entries.length, 2);
  assert.equal(journal.entries.length, 1, "the journal it was given does not change");
  assert.deepEqual(migrationProblems(`${m.tag}.sql`, m.sql), []);
  assert.deepEqual(unsafeEnumUse(m.sql), []);
  assert.match(m.sql, /CREATE TABLE IF NOT EXISTS "hindsight_os"\."verify_upgrade"/);
});

test("variantManifest sets the version and the release notes, and keeps every other field", () => {
  const out = JSON.parse(variantManifest(JSON.stringify({ name: "@vectorize-io/hindsight-os", version: "0.1.0", files: ["dist"] }), "0.1.1"));
  assert.deepEqual(out, { name: "@vectorize-io/hindsight-os", version: "0.1.1", files: ["dist"], releaseNotes: ["The upgrade test built 0.1.1."] });
});

test("restartCommandFor starts the shim in the background, and quotes each path for the shell", () => {
  assert.equal(restartCommandFor("/h/bin/hindsight-os", "/h/logs/start.log"), "nohup '/h/bin/hindsight-os' start --foreground >> '/h/logs/start.log' 2>&1 < /dev/null &");
  assert.match(restartCommandFor("/a b/it's/hindsight-os", "/l"), /^nohup '\/a b\/it'\\''s\/hindsight-os' /);
});

test("assertDataRemains names the first record that is gone", () => {
  const kept = { companyId: "c1", taskId: "t1", runId: "r1" };
  const all = { company: { id: "c1" }, tasks: [{ id: "t1" }], runs: [{ id: "r1" }] };
  assert.doesNotThrow(() => assertDataRemains(all, kept, "after the update"));
  assert.throws(() => assertDataRemains({ ...all, company: null }, kept, "after the update"), /organization c1 is gone after the update/);
  assert.throws(() => assertDataRemains({ ...all, tasks: [] }, kept, "after the update"), /task t1 is gone after the update/);
  assert.throws(() => assertDataRemains({ ...all, runs: [{ id: "r2" }] }, kept, "after the rollback"), /run r1 is gone after the rollback/);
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
