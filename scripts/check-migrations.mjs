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
 * index that is not unique. A table the file creates may also get a constraint or a unique index, because the previous
 * version never writes it. A known gap: a foreign key from the new table with `ON DELETE no action` can stop the
 * previous version from deleting a parent row. Give such a key `ON DELETE cascade` or `set null`, as 0087 does.
 * A table created with `IF NOT EXISTS` can exist already, so it gets no such exception. Any other change needs the first line `-- contract: <the release that stopped using it>`.
 * The release script reads that line. Files up to 0055 were written before releases, and this check skips them.
 *
 *   node scripts/check-migrations.mjs
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "db", "migrations");

/**
 * The labels a migration adds and then uses in the same transaction. Empty means the file is applicable.
 *
 * Exported so the test can drive it with a string. Walking statement by statement is deliberate: a regex over
 * the whole file with `[\s\S]*` between the add and the use matches a *correctly* written file too, because the
 * add is always above the use whether or not they are in the same transaction. The transaction boundary is the
 * file, so every statement after an add is a place it may not appear.
 */
export function unsafeEnumUse(sql) {
  const added = [];
  const problems = [];
  for (const { text } of statementsOf(sql)) {
    const label = /ALTER TYPE[\s\S]*?ADD VALUE\s*'([^']+)'/i.exec(text)?.[1];
    if (label) {
      added.push(label);
      continue;
    }
    for (const used of added) if (text.includes(`'${used}'`)) problems.push(used);
  }
  return [...new Set(problems)];
}

/**
 * The statements of a migration, in order. A statement ends at a `;` outside a string, an identifier and a comment, so
 * a file with no breakpoints splits too. `text` is the statement with no comments. `code` is the same with each string
 * and dollar-quoted body emptied and each quoted identifier replaced by `"_"`, so the words inside them match nothing.
 */
export function statementsOf(sql) {
  const statements = [];
  let text = "";
  let code = "";
  const end = () => {
    const t = text.replace(/\s+/g, " ").trim();
    if (t) statements.push({ text: t, code: code.replace(/\s+/g, " ").trim() });
    text = "";
    code = "";
  };
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const pair = sql.slice(i, i + 2);
    if (pair === "--" || pair === "/*") {
      const close = pair === "--" ? sql.indexOf("\n", i) : sql.indexOf("*/", i + 2);
      i = close === -1 ? sql.length : pair === "--" ? close : close + 2;
      text += " ";
      code += " ";
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) j += sql[j] === "'" ? 2 : 1;
      text += sql.slice(i, j + 1);
      code += "''";
      i = j + 1;
      continue;
    }
    if (c === '"') {
      const close = sql.indexOf('"', i + 1);
      const stop = close === -1 ? sql.length : close + 1;
      text += sql.slice(i, stop);
      code += '"_"';
      i = stop;
      continue;
    }
    const dollar = c === "$" ? /^\$[A-Za-z_]*\$/.exec(sql.slice(i))?.[0] : undefined;
    if (dollar) {
      const close = sql.indexOf(dollar, i + dollar.length);
      const stop = close === -1 ? sql.length : close + dollar.length;
      text += sql.slice(i, stop);
      code += "''";
      i = stop;
      continue;
    }
    if (c === ";") end();
    else {
      text += c;
      code += c;
    }
    i += 1;
  }
  end();
  return statements;
}

/** The first file that the rollback rule reads. Every file before it was written before releases. */
export const FIRST_RELEASED_MIGRATION = 56;

/** A first line that says the file contracts the schema, and names the release that stopped using the old shape. */
export const CONTRACT_LINE = /^--\s*contract:\s*\d+\.\d+\.\d+(?:-next\.\d+)?\s*$/i;

/** The number at the start of a migration file name, or null. */
export function migrationNumber(file) {
  const m = /^(\d+)_/.exec(file);
  return m ? Number(m[1]) : null;
}

/** The changes the previous version cannot run against, for a whole statement. Each test reads `code`. */
const STATEMENT_RULES = [
  { reason: "drops a table", test: /^DROP\s+TABLE\b/i },
  { reason: "drops an index", test: /^DROP\s+INDEX\b/i },
  { reason: "drops a type", test: /^DROP\s+TYPE\b/i },
  { reason: "drops a view", test: /^DROP\s+(?:MATERIALIZED\s+)?VIEW\b/i },
  { reason: "drops a function", test: /^DROP\s+FUNCTION\b/i },
  { reason: "drops a sequence", test: /^DROP\s+SEQUENCE\b/i },
  { reason: "drops a schema", test: /^DROP\s+SCHEMA\b/i },
  { reason: "removes every row of a table", test: /^TRUNCATE\b/i },
  { reason: "adds a unique index, so the previous version's inserts can fail", test: /^CREATE\s+UNIQUE\s+INDEX\b/i, newTableSafe: true },
  { reason: "renames an enum or its value", test: /^ALTER\s+TYPE\b.*\bRENAME\b/i },
  // Every new label. The previous version's zod parse fails on a row with it. This turns off keep-data for the release.
  { reason: "adds an enum value the previous version cannot read", test: /^ALTER\s+TYPE\b.*\bADD\s+VALUE\b/i },
];

/** The same, for one clause of an `ALTER TABLE`, with the table name removed. COLUMN is optional, as Postgres has it. */
const CLAUSE_RULES = [
  { reason: "drops a constraint", test: /^DROP\s+CONSTRAINT\b/i },
  { reason: "drops a column", test: /^DROP\b/i },
  { reason: "renames a constraint", test: /^RENAME\s+CONSTRAINT\b/i, safe: true },
  { reason: "renames a table or a column", test: /^RENAME\b/i },
  { reason: "moves a table to another schema", test: /^SET\s+SCHEMA\b/i },
  { reason: "adds a constraint, so the previous version's writes can fail", test: /^ADD\s+(?:CONSTRAINT|UNIQUE|CHECK|FOREIGN\s+KEY|PRIMARY\s+KEY|EXCLUDE)\b/i, newTableSafe: true },
  {
    reason: "adds a NOT NULL column with no default, so the previous version's inserts fail",
    test: (clause) => {
      if (!/^ADD\b/i.test(clause)) return false;
      // `ON DELETE SET DEFAULT` names what a foreign key does. It gives the column no default.
      const column = clause.replace(/\bON\s+(?:DELETE|UPDATE)\s+SET\s+DEFAULT\b/gi, "");
      return /\b(?:NOT\s+NULL|PRIMARY\s+KEY)\b/i.test(column) && !/\b(?:DEFAULT|GENERATED)\b/i.test(column);
    },
  },
  { reason: "changes the type of a column", test: /^ALTER\s+(?:COLUMN\s+)?\S+\s+(?:SET\s+DATA\s+)?TYPE\b/i },
  // Old code can write NULL on purpose, so a default does not make this safe.
  { reason: "sets NOT NULL on a column, so the previous version's writes can fail", test: /^ALTER\s+(?:COLUMN\s+)?\S+\s+SET\s+NOT\s+NULL\b/i },
  { reason: "drops the default of a column, so the previous version's inserts can fail", test: /^ALTER\s+(?:COLUMN\s+)?\S+\s+DROP\s+DEFAULT\b/i },
];

const matches = (rule, code) => (typeof rule.test === "function" ? rule.test(code) : rule.test.test(code));

/** A table name as a statement writes it, with or without a schema and quotes. */
const NAME = String.raw`((?:"[^"]+"|[\w$]+)(?:\s*\.\s*(?:"[^"]+"|[\w$]+))?)`;
/** No `IF NOT EXISTS`: with it, the table can exist already, and the previous version can write it. */
const CREATES_TABLE = new RegExp(String.raw`^CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?!IF\s+NOT\s+EXISTS\b)${NAME}`, "i");
const ALTERS_TABLE = new RegExp(String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${NAME}`, "i");
const INDEXES_TABLE = new RegExp(String.raw`^CREATE\s+UNIQUE\s+INDEX\b.*?\bON\s+(?:ONLY\s+)?${NAME}`, "i");

/** One spelling for one table: no spaces around the dot. Quotes stay, because a quoted name keeps its case. */
const tableKey = (name) => name.replace(/\s*\.\s*/, ".");

/**
 * The reasons one statement breaks the rule. Each clause of an `ALTER TABLE` is judged on its own.
 *
 * `onNewTable` is true when the statement changes a table that this file creates. The previous version never writes
 * that table, so a constraint or a unique index on it cannot fail one of its writes.
 */
function reasonsOf(code, onNewTable) {
  const keep = (rule) => rule && !rule.safe && !(onNewTable && rule.newTableSafe);
  const statementRule = STATEMENT_RULES.find((rule) => matches(rule, code));
  if (statementRule) return keep(statementRule) ? [statementRule.reason] : [];
  const table = /^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?\S+\s*/i.exec(code);
  if (!table) return [];
  return code
    .slice(table[0].length)
    .split(/,(?=\s*(?:ADD|ALTER|DROP)\b)/i)
    .map((clause) => CLAUSE_RULES.find((rule) => matches(rule, clause.trim())))
    .filter(keep)
    .map((rule) => rule.reason);
}

/** Old writers omit newly added columns. A partial unique index whose sole guard
 * requires that new column to be non-null imposes no constraint on those writes.
 * For an existing unique index we also verify its old definition against the
 * preceding Drizzle snapshot. These two indexes are used by plain INSERT, never
 * as ON CONFLICT inference targets (which would require the original predicate).
 */
const PLAIN_INSERT_INDEXES = new Set(["hindsight_os.facts.facts_work_product_measure_read_at_unique", "hindsight_os.facts.facts_task_measure_read_at_unique"]);
const uniqueIndex = /^CREATE UNIQUE INDEX "(\w+)" ON "(\w+)"\."(\w+)" USING btree \(("\w+"(?:,"\w+")*)\) WHERE (.+)$/;
const freshColumn = /^ALTER TABLE ("\w+"\."\w+") ADD COLUMN ("\w+") (text|uuid|integer)(?: DEFAULT (\d+) NOT NULL)?$/;

function compatibleIndexes(statements, previousVersion) {
  const safe = new Set();
  if (statements.some(stmt => /\bSET\s+DEFAULT\b/i.test(stmt.code))) return safe;
  const defaults = new Map();
  const dropped = new Map();
  let previous;
  for (const stmt of statements) {
    const column = freshColumn.exec(stmt.text);
    if (column) defaults.set(column[1] + "." + column[2], column[4] ?? null);
    const drop = /^DROP INDEX ("\w+"\."\w+")$/.exec(stmt.text);
    if (drop) dropped.set(drop[1], stmt);
    const index = uniqueIndex.exec(stmt.text);
    if (!index) continue;
    const [, name, schema, table, columns, predicate] = index;
    const qualified = `"${schema}"."${table}".`;
    const nullable = /^("\w+"\."\w+"\."\w+") IS NOT NULL$/.exec(predicate)?.[1];
    if (nullable?.startsWith(qualified) && defaults.get(nullable) === null) {
      safe.add(stmt);
      continue;
    }
    if (!PLAIN_INSERT_INDEXES.has(`${schema}.${table}.${name}`) || previousVersion === undefined) continue;
    const priorDrop = dropped.get(`"${schema}"."${name}"`);
    if (!priorDrop) continue;
    const guard = / AND ("\w+"\."\w+"\."\w+") = (\d+)$/.exec(predicate);
    if (!guard || !guard[1].startsWith(qualified) || defaults.get(guard[1]) !== guard[2]) continue;
    if (!previous) {
      const path = join(migrationsDir, "meta", String(previousVersion).padStart(4, "0") + "_snapshot.json");
      if (!existsSync(path)) continue;
      previous = JSON.parse(readFileSync(path, "utf8"));
    }
    const old = previous.tables[`${schema}.${table}`]?.indexes[name];
    if (!old?.isUnique || old.method !== "btree" || Object.keys(old.with ?? {}).length || old.where !== predicate.slice(0, guard.index)) continue;
    if (old.columns.some(c => c.isExpression || !c.asc || c.nulls !== "last" || c.opclass || c.opClass)) continue;
    if (columns !== old.columns.map(c => `"${c.expression}"`).join(",")) continue;
    safe.add(priorDrop);
    safe.add(stmt);
  }
  return safe;
}

/**
 * The statements in a migration that the previous version cannot run against, each with its reason. Empty when the
 * first line is a contract line.
 */
export function contractingStatements(sql, previousVersion) {
  if (CONTRACT_LINE.test(sql.split("\n", 1)[0].trim())) return [];
  const created = new Set();
  const statements = statementsOf(sql);
  const safeIndexes = compatibleIndexes(statements, previousVersion);
  return statements.flatMap((statement) => {
    if (safeIndexes.has(statement)) return [];
    const { text, code } = statement;
    const made = CREATES_TABLE.exec(text)?.[1];
    if (made) created.add(tableKey(made));
    const target = (ALTERS_TABLE.exec(text) ?? INDEXES_TABLE.exec(text))?.[1];
    const onNewTable = target !== undefined && created.has(tableKey(target));
    return reasonsOf(code, onNewTable).map((reason) => ({ statement: text, reason }));
  });
}

/** Every problem in one file, each as a line that names the file. The rollback rule skips files up to 0055. */
export function migrationProblems(file, sql) {
  const problems = unsafeEnumUse(sql).map((label) => `${file}: uses enum label '${label}' in the transaction that adds it`);
  const number = migrationNumber(file);
  if (number !== null && number >= FIRST_RELEASED_MIGRATION) {
    for (const { statement, reason } of contractingStatements(sql, number - 1)) {
      problems.push(`${file}: ${reason}: ${statement}`);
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
