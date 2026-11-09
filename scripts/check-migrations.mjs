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
 * The second check keeps each schema usable by the version before it, so `hindsight-os rollback --keep-data` can run
 * the previous version on the new schema. A file may add a table, a nullable column, a column with a default, or an
 * index. Any other change needs the first line `-- contract: <the release that stopped using it>`. The release script
 * reads that line. Files up to 0055 were written before releases, and this check skips them.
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

/** The first file that the rollback rule reads. Every file before it was written before releases. */
export const FIRST_RELEASED_MIGRATION = 56;

/** A first line that says the file contracts the schema, and names the release that stopped using the old shape. */
export const CONTRACT_LINE = /^--\s*contract:\s*\S+/i;

/** The number at the start of a migration file name, or null. */
export function migrationNumber(file) {
  const m = /^(\d+)_/.exec(file);
  return m ? Number(m[1]) : null;
}

const IDENT = String.raw`(?:"[^"]+"|[\w$]+)`;
const QUALIFIED = String.raw`${IDENT}(?:\.${IDENT})?`;

/** The changes the previous version cannot run against. Each test reads one statement with no comments. */
const CONTRACTING = [
  { reason: "drops a table", test: (s) => /\bDROP\s+TABLE\b/i.test(s) },
  { reason: "drops a column", test: (s) => /\bDROP\s+COLUMN\b/i.test(s) },
  // Any rename on a table: RENAME COLUMN, RENAME TO, and the short form RENAME a TO b. A constraint rename is safe.
  { reason: "renames a table or a column", test: (s) => /\bALTER\s+TABLE\b/i.test(s) && /\bRENAME\s+(?!CONSTRAINT\b)/i.test(s) },
  { reason: "renames an enum or its value", test: (s) => /\bALTER\s+TYPE\b/i.test(s) && /\bRENAME\b/i.test(s) },
  { reason: "changes the type of a column", test: (s) => new RegExp(String.raw`\bALTER\s+COLUMN\s+${IDENT}\s+(?:SET\s+DATA\s+)?TYPE\b`, "i").test(s) },
  { reason: "adds an enum value the previous version cannot read", test: (s) => /\bALTER\s+TYPE\b/i.test(s) && /\bADD\s+VALUE\b/i.test(s) },
  {
    reason: "adds a NOT NULL column with no default, so the previous version's inserts fail",
    test: (s) =>
      s
        .split(/,(?=\s*ADD\s+COLUMN\b)/i)
        .some((part) => /\bADD\s+COLUMN\b/i.test(part) && /\bNOT\s+NULL\b/i.test(part) && !/\b(?:DEFAULT|GENERATED)\b/i.test(part)),
  },
];

/** `table.column` for `ALTER TABLE <table> ALTER COLUMN <column> <rest>`, or null. */
function alteredColumn(statement, rest) {
  const m = new RegExp(String.raw`\bALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?(${QUALIFIED})\s+ALTER\s+COLUMN\s+(${IDENT})\s+${rest}`, "i").exec(statement);
  return m ? `${m[1]}.${m[2]}`.toLowerCase() : null;
}

/** A statement with its comments removed, so a comment that names a change does not trip the rule. */
function codeOf(statement) {
  return statement.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*--.*$/gm, "").trim();
}

/**
 * The statements in a migration that the previous version cannot run against, each with its reason. Empty when the
 * first line is a contract line. `SET NOT NULL` passes when the same file gives that column a default.
 */
export function contractingStatements(sql) {
  if (CONTRACT_LINE.test(sql.split("\n", 1)[0].trim())) return [];
  const statements = sql.split("--> statement-breakpoint").map(codeOf).filter(Boolean);
  const defaults = new Set(statements.map((s) => alteredColumn(s, String.raw`SET\s+DEFAULT\b`)).filter(Boolean));
  const problems = [];
  for (const statement of statements) {
    const found = CONTRACTING.find((rule) => rule.test(statement));
    if (found) {
      problems.push({ statement, reason: found.reason });
      continue;
    }
    const notNull = alteredColumn(statement, String.raw`SET\s+NOT\s+NULL\b`);
    if (notNull && !defaults.has(notNull)) problems.push({ statement, reason: "sets NOT NULL on a column with no default, so the previous version's inserts fail" });
  }
  return problems;
}

/** Every problem in one file, each as a line that names the file. The rollback rule skips files up to 0055. */
export function migrationProblems(file, sql) {
  const problems = unsafeEnumUse(sql).map((label) => `${file}: uses enum label '${label}' in the transaction that adds it`);
  const number = migrationNumber(file);
  if (number !== null && number >= FIRST_RELEASED_MIGRATION) {
    for (const { statement, reason } of contractingStatements(sql)) {
      problems.push(`${file}: ${reason}: ${statement.replace(/\s+/g, " ").replace(/;$/, "")}`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
  const problems = files.flatMap((file) => migrationProblems(file, readFileSync(join(migrationsDir, file), "utf8")));
  if (problems.length > 0) {
    console.log(`migrations: ${problems.length} problem${problems.length === 1 ? "" : "s"}:`);
    for (const problem of problems) console.log(`  ${problem}`);
    console.log("A change the previous version cannot use needs the first line `-- contract: <the release that stopped using it>`.");
    process.exit(1);
  }
  console.log(`migrations: ${files.length} files. Postgres can apply each one, and the version before each release can use its schema.`);
}
