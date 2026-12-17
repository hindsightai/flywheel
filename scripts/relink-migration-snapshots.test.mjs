import assert from "node:assert/strict";
import { test } from "node:test";
import { broken, relink } from "./relink-migration-snapshots.mjs";

const snap = (tag, id, prevId) => ({ tag, snapshot: { id, prevId, tables: {} } });

/** The exact shape the four-branch merge of 2026-10-21 left behind: a fan, not a chain. */
const fan = [
  snap("0017_base", "id17", "id16"),
  snap("0018_github", "id18", "id17"),
  snap("0019_email", "id19", "id17"),
  snap("0020_providers", "id20", "id17"),
];

/** And the shape hand-written fix-up migrations leave: several files carrying one id. */
const copies = [snap("0023_a", "id23", "id22"), snap("0024_b", "id23", "id22"), snap("0025_c", "id23", "id22")];

test("leaves an intact chain alone", () => {
  const chain = [snap("0001_a", "a", "zero"), snap("0002_b", "b", "a"), snap("0003_c", "c", "b")];
  assert.deepEqual(relink(chain), chain);
  assert.deepEqual(broken(chain), []);
});

test("names every snapshot drizzle-kit would refuse over", () => {
  assert.deepEqual(broken(fan), [
    "0019_email: prevId points at id17, should be id18",
    "0020_providers: prevId points at id17, should be id19",
  ]);
});

test("relinks a fan into a chain without touching the first snapshot's parent", () => {
  const fixed = relink(fan);
  assert.equal(fixed[0].snapshot.prevId, "id16", "the base keeps the sentinel it points at");
  assert.deepEqual(
    fixed.map((entry) => [entry.snapshot.id, entry.snapshot.prevId]),
    [
      ["id17", "id16"],
      ["id18", "id17"],
      ["id19", "id18"],
      ["id20", "id19"],
    ],
  );
});

test("mints a fresh id for a snapshot that duplicates one already seen, and links to the new one", () => {
  let n = 0;
  const fixed = relink(copies, () => `minted${++n}`);
  assert.deepEqual(
    fixed.map((entry) => [entry.snapshot.id, entry.snapshot.prevId]),
    [
      ["id23", "id22"],
      ["minted1", "id23"],
      ["minted2", "minted1"],
    ],
  );
});

test("reports a duplicate id as a duplicate rather than as a bad parent", () => {
  assert.deepEqual(broken(copies), ["0024_b: duplicate id id23", "0025_c: duplicate id id23"]);
});

test("is idempotent: relinking a relinked chain changes nothing", () => {
  const once = relink(fan);
  assert.deepEqual(relink(once), once);
  assert.deepEqual(broken(once), []);
});

test("preserves everything in a snapshot but its two link fields", () => {
  const withBody = [{ tag: "0001_a", snapshot: { id: "a", prevId: "zero", version: "7", tables: { t: { name: "t" } } } }];
  assert.deepEqual(relink(withBody)[0].snapshot.tables, { t: { name: "t" } });
  assert.equal(relink(withBody)[0].snapshot.version, "7");
});

/**
 * The repository's own snapshots, checked the way the script checks them.
 *
 * Without this the unit tests above pass happily while `drizzle-kit generate` is dead for everyone — which is
 * exactly the state the four-branch merge left the tree in, undetected, until somebody tried to add a table.
 */
test("the repository's migration snapshots are an intact chain", async () => {
  const { readFileSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const metaDir = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "db", "migrations", "meta");
  const journal = JSON.parse(readFileSync(join(metaDir, "_journal.json"), "utf8"));
  const snapshots = [...journal.entries]
    .sort((a, b) => a.idx - b.idx)
    .map((entry) => ({ tag: entry.tag, snapshot: JSON.parse(readFileSync(join(metaDir, `${String(entry.idx).padStart(4, "0")}_snapshot.json`), "utf8")) }));
  assert.deepEqual(broken(snapshots), []);
});
