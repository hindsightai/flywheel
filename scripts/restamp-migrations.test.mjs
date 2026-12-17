import assert from "node:assert/strict";
import { test } from "node:test";
import { outOfOrder, restamp } from "./restamp-migrations.mjs";

/** The exact shape that cost a migration on 2026-10-21: a lower number generated later than a higher one. */
const parallelBranches = [
  { idx: 17, tag: "0017_link_the_installer", when: 1792615735584 },
  { idx: 19, tag: "0019_email_channels", when: 1792616952605 },
  { idx: 22, tag: "0022_which_apps_are_authorized", when: 1792616915930 },
];

test("leaves a journal whose timestamps already follow its numbering alone", () => {
  const entries = [
    { idx: 1, tag: "0001_a", when: 1000 },
    { idx: 2, tag: "0002_b", when: 2000 },
    { idx: 3, tag: "0003_c", when: 3000 },
  ];
  assert.deepEqual(restamp(entries), entries);
  assert.deepEqual(outOfOrder(entries), []);
});

test("names the entry drizzle would skip", () => {
  assert.deepEqual(outOfOrder(parallelBranches), ["0022_which_apps_are_authorized"]);
});

test("makes timestamps strictly increase with numbering", () => {
  const fixed = restamp(parallelBranches);
  assert.deepEqual(
    fixed.map((entry) => entry.idx),
    [17, 19, 22],
  );
  for (let i = 1; i < fixed.length; i += 1) assert.ok(fixed[i].when > fixed[i - 1].when, `${fixed[i].tag} must come after ${fixed[i - 1].tag}`);
});

test("moves an out-of-order entry by the smallest amount that fixes it, and nothing else", () => {
  const fixed = restamp(parallelBranches);
  // The two that were already in order keep their exact instants.
  assert.equal(fixed[0].when, 1792615735584);
  assert.equal(fixed[1].when, 1792616952605);
  // The one that was behind moves to one millisecond past its predecessor, not to "now".
  assert.equal(fixed[2].when, 1792616952606);
});

test("sorts by number rather than trusting the array's order", () => {
  const shuffled = [parallelBranches[2], parallelBranches[0], parallelBranches[1]];
  assert.deepEqual(
    restamp(shuffled).map((entry) => entry.tag),
    ["0017_link_the_installer", "0019_email_channels", "0022_which_apps_are_authorized"],
  );
});

test("carries every other field through untouched", () => {
  const entries = [{ idx: 5, tag: "0005_x", when: 10, version: "7", breakpoints: true }];
  assert.deepEqual(restamp(entries), [{ idx: 5, tag: "0005_x", when: 10, version: "7", breakpoints: true }]);
});

/** Three branches all generating after the highest-numbered one is the realistic multi-agent case. */
test("fixes a whole run of entries stamped out of order", () => {
  const many = [
    { idx: 17, tag: "0017", when: 100 },
    { idx: 18, tag: "0018", when: 900 },
    { idx: 19, tag: "0019", when: 800 },
    { idx: 20, tag: "0020", when: 700 },
    { idx: 21, tag: "0021", when: 600 },
    { idx: 22, tag: "0022", when: 500 },
  ];
  assert.deepEqual(outOfOrder(many), ["0019", "0020", "0021", "0022"]);
  const fixed = restamp(many);
  for (let i = 1; i < fixed.length; i += 1) assert.ok(fixed[i].when > fixed[i - 1].when);
});

test("the repository's migration journal is in applicable order", async () => {
  const { readFileSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const journalPath = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "db", "migrations", "meta", "_journal.json");
  assert.deepEqual(outOfOrder(JSON.parse(readFileSync(journalPath, "utf8")).entries), []);
});
