#!/usr/bin/env node
/**
 * Static checks on the migration files, run without a database.
 *
 * The one that matters is the enum trap. Postgres allows `ALTER TYPE … ADD VALUE` inside a transaction but
 * refuses to let the new label be *used* until that transaction commits — `unsafe use of new value … New enum
 * values must be committed before they can be used` — and the migrator runs each file as a single transaction.
 * So a file that adds a label at the top and gives a column that label as a default further down is a file
 * that cannot be applied, anywhere, ever.
 *
 * That has to be caught *before* the migration runs, which is why this is here and not in `migrate.test.ts`:
 * a database test discovers it by failing to set itself up, and reports a setup error rather than the cause.
 * Nothing in this file touches a database, so it fails with the file name and the label.
 *
 *   node scripts/check-migrations.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "db", "migrations");

/**
 * The labels a migration adds and then uses in the same transaction. Empty means the file is applicable.
 *
 * Exported so the test can drive it with a string. Splitting on the breakpoint and walking statement by
 * statement is deliberate: a regex over the whole file with `[\s\S]*` between the add and the use matches a
 * *correctly* written file too, because the add is always above the use whether or not they are in the same
 * transaction. The transaction boundary is the file, so every statement after an add is a place it may not
 * appear.
 */
export function unsafeEnumUse(sql) {
  const added = [];
  const problems = [];
  for (const statement of sql.split("--> statement-breakpoint")) {
    const label = /ALTER TYPE[\s\S]*?ADD VALUE\s*'([^']+)'/i.exec(statement)?.[1];
    if (label) {
      added.push(label);
      continue;
    }
    // A comment is not a statement; stripping them stops a line that *explains* the trap from tripping it.
    const code = statement.replace(/^\s*--.*$/gm, "");
    for (const used of added) if (new RegExp(`'${used}'`).test(code)) problems.push(used);
  }
  return [...new Set(problems)];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
  const problems = files.flatMap((file) => unsafeEnumUse(readFileSync(join(migrationsDir, file), "utf8")).map((label) => `${file}: uses enum label '${label}' in the transaction that adds it`));
  if (problems.length > 0) {
    console.log(`migrations: ${problems.length} file${problems.length === 1 ? "" : "s"} Postgres will refuse to apply:`);
    for (const problem of problems) console.log(`  ${problem}`);
    process.exit(1);
  }
  console.log(`migrations: ${files.length} files, no enum label used before its transaction commits`);
}
