#!/usr/bin/env node
/**
 * Make the migration journal's timestamps agree with its numbering.
 *
 * Drizzle's migrator does not apply migrations in journal order. It applies every entry whose `when` is greater
 * than the newest `when` already recorded in the database, walking the array once — so an entry with a *smaller*
 * `when` than one applied before it is skipped, silently and permanently.
 *
 * That is fine while migrations are generated one at a time on one branch, because `when` is the moment of
 * generation and numbering follows it. It breaks the moment two branches generate in parallel: on 2026-10-21 an
 * agent's `0019_email_channels` was stamped 37 seconds *after* `0022_which_apps_are_authorized` on another
 * branch, so merging the two would have applied 0019, moved the watermark past 0022, and left two tables that
 * every later migration and every test assumes exist permanently uncreated. Nothing would have failed loudly:
 * `drizzle-kit` is happy, the journal looks right, and the tables are simply absent.
 *
 * So after merging branches that each added migrations, run this. It rewrites `when` to increase strictly with
 * `idx`, preserving each entry's original instant where that is already true and nudging only the ones that are
 * out of order. It touches nothing else — not the SQL, not the snapshots, not the tags.
 *
 *   node scripts/restamp-migrations.mjs            # report what is out of order
 *   node scripts/restamp-migrations.mjs --write    # fix it
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const journalPath = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "db", "migrations", "meta", "_journal.json");

/**
 * The entries, in numbering order, with `when` made strictly increasing.
 *
 * Exported so the test can drive it without touching a file. An entry already later than everything before it
 * keeps its own instant exactly; one that is not is moved to a millisecond past its predecessor, which is the
 * smallest change that restores the ordering drizzle relies on.
 */
export function restamp(entries) {
  const ordered = [...entries].sort((a, b) => a.idx - b.idx);
  let previous = 0;
  return ordered.map((entry) => {
    const when = entry.when > previous ? entry.when : previous + 1;
    previous = when;
    return { ...entry, when };
  });
}

/** Which entries this would move, and by how much. Empty means the journal is already consistent. */
export function outOfOrder(entries) {
  const fixed = restamp(entries);
  return fixed.filter((entry, index) => entry.when !== [...entries].sort((a, b) => a.idx - b.idx)[index].when).map((entry) => entry.tag);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const moved = outOfOrder(journal.entries);
  if (moved.length === 0) {
    console.log(`migration journal: ${journal.entries.length} entries, timestamps already increase with numbering`);
    process.exit(0);
  }
  if (!process.argv.includes("--write")) {
    console.log(`migration journal: ${moved.length} entr${moved.length === 1 ? "y" : "ies"} out of order and would never be applied:`);
    for (const tag of moved) console.log(`  ${tag}`);
    console.log("re-run with --write to fix");
    process.exit(1);
  }
  journal.entries = restamp(journal.entries);
  writeFileSync(journalPath, `${JSON.stringify(journal, null, 2)}\n`);
  console.log(`migration journal: restamped ${moved.length} entr${moved.length === 1 ? "y" : "ies"} (${moved.join(", ")})`);
}
