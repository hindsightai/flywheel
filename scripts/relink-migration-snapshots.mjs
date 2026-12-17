#!/usr/bin/env node
/**
 * Make the migration snapshots a chain again.
 *
 * `restamp-migrations.mjs` fixes the journal's half of what parallel branches break. This fixes the other half.
 *
 * Every snapshot under `migrations/meta` carries its own `id` and the `prevId` of the one it was generated
 * from. Generated serially that is a chain. Generated on four branches from one base it is a fan: on 2026-10-21
 * the snapshots for 0018 through 0022 all recorded `prevId` = 0017's id, because each branch generated from
 * 0017 and none of them knew about the others. Merging produced a tree that looks right in every file and is
 * not a chain.
 *
 * `drizzle-kit generate` refuses to run at all in that state — "are pointing to a parent snapshot … which is a
 * collision" — so the first person to add a table after such a merge finds the toolchain dead and no obvious
 * cause. Hand-written fix-up migrations make it worse: their snapshots are copied from the previous one, so
 * several files end up sharing a single `id` as well.
 *
 * This walks the journal in numbering order and rewrites each snapshot's `prevId` to the `id` of the snapshot
 * before it, minting a fresh `id` for any snapshot that duplicates one already seen. It changes nothing else —
 * not the recorded tables, not the SQL, not the journal.
 *
 *   node scripts/relink-migration-snapshots.mjs            # report what is broken
 *   node scripts/relink-migration-snapshots.mjs --write    # fix it
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const metaDir = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "db", "migrations", "meta");

/**
 * The snapshots, in numbering order, linked head to tail.
 *
 * Takes `[{ tag, snapshot }]` and returns the same shape with `id` and `prevId` corrected, so the test can drive
 * it without touching a file. `mintId` is injectable for the same reason: a test that asserts a chain cannot do
 * so against random values.
 *
 * The first snapshot keeps its `prevId` — it points at drizzle's own empty-database sentinel, which is not one
 * of these files and is not ours to invent.
 */
export function relink(snapshots, mintId = randomUUID) {
  const seen = new Set();
  let previousId = null;
  return snapshots.map((entry, index) => {
    const id = seen.has(entry.snapshot.id) ? mintId() : entry.snapshot.id;
    seen.add(id);
    const prevId = index === 0 ? entry.snapshot.prevId : previousId;
    previousId = id;
    return { ...entry, snapshot: { ...entry.snapshot, id, prevId } };
  });
}

/** Which snapshots this would change, and why. Empty means the chain is already intact. */
export function broken(snapshots) {
  const fixed = relink(snapshots, () => "<new>");
  return fixed.flatMap((entry, index) => {
    const before = snapshots[index].snapshot;
    if (entry.snapshot.id !== before.id) return [`${entry.tag}: duplicate id ${before.id}`];
    if (entry.snapshot.prevId !== before.prevId) return [`${entry.tag}: prevId points at ${before.prevId}, should be ${entry.snapshot.prevId}`];
    return [];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const journal = JSON.parse(readFileSync(join(metaDir, "_journal.json"), "utf8"));
  const ordered = [...journal.entries].sort((a, b) => a.idx - b.idx);
  const snapshots = ordered.map((entry) => {
    const file = join(metaDir, `${String(entry.idx).padStart(4, "0")}_snapshot.json`);
    return { tag: entry.tag, file, snapshot: JSON.parse(readFileSync(file, "utf8")) };
  });
  const problems = broken(snapshots);
  if (problems.length === 0) {
    console.log(`migration snapshots: ${snapshots.length} files, chain intact`);
    process.exit(0);
  }
  if (!process.argv.includes("--write")) {
    console.log(`migration snapshots: ${problems.length} problem${problems.length === 1 ? "" : "s"}; drizzle-kit generate will refuse to run:`);
    for (const problem of problems) console.log(`  ${problem}`);
    console.log("re-run with --write to fix");
    process.exit(1);
  }
  for (const entry of relink(snapshots)) writeFileSync(entry.file, `${JSON.stringify(entry.snapshot, null, 2)}\n`);
  console.log(`migration snapshots: relinked ${problems.length} (${problems.map((p) => p.split(":")[0]).join(", ")})`);
}
