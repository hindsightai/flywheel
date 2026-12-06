import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { migrationProblems, unsafeEnumUse } from "./check-migrations.mjs";

const B = "--> statement-breakpoint";
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "db", "migrations");

test("a file that only adds labels is fine", () => {
  assert.deepEqual(unsafeEnumUse(`ALTER TYPE "x"."r" ADD VALUE 'viewer';${B}\nCREATE TABLE a (b text);`), []);
});

test("a file that uses a pre-existing label is fine", () => {
  assert.deepEqual(unsafeEnumUse(`ALTER TYPE "x"."r" ADD VALUE 'viewer';${B}\nCREATE TABLE a ("role" "r" DEFAULT 'member');`), []);
});

/** The exact shape Postgres refused on 2026-10-21: 'viewer' added at the top, used as a default below. */
test("names the label a file adds and then uses", () => {
  assert.deepEqual(unsafeEnumUse(`ALTER TYPE "x"."r" ADD VALUE 'viewer';${B}\nCREATE TABLE a ("role" "r" DEFAULT 'viewer');`), ["viewer"]);
});

test("names each offending label once however many times it is used", () => {
  const sql = `ALTER TYPE "x"."r" ADD VALUE 'viewer';${B}\nCREATE TABLE a ("role" "r" DEFAULT 'viewer');${B}\nUPDATE a SET "role" = 'viewer';`;
  assert.deepEqual(unsafeEnumUse(sql), ["viewer"]);
});

test("ignores a comment that mentions the label, so documenting the trap does not trip it", () => {
  const sql = `ALTER TYPE "x"."r" ADD VALUE 'viewer';${B}\n-- 'viewer' cannot be used until this commits.\nCREATE TABLE a (b text);`;
  assert.deepEqual(unsafeEnumUse(sql), []);
});

test("does not complain about a label used before it is added, which is a different file's problem", () => {
  assert.deepEqual(unsafeEnumUse(`CREATE TABLE a ("role" "r" DEFAULT 'viewer');${B}\nALTER TYPE "x"."r" ADD VALUE 'viewer';`), []);
});

test("names a label that a file with no breakpoints adds and then uses", () => {
  assert.deepEqual(unsafeEnumUse(`ALTER TYPE "x"."r" ADD VALUE 'viewer';\nCREATE TABLE a ("role" "r" DEFAULT 'viewer');`), ["viewer"]);
});

test("every migration in the repository is applicable", () => {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
  assert.ok(files.length > 25, `expected the full migration history, found ${files.length} files`);
  for (const file of files) assert.deepEqual(unsafeEnumUse(readFileSync(join(migrationsDir, file), "utf8")), [], `${file} is not applicable`);
});

// The rule that keeps a schema usable by the version before it.

const T = '"hindsight_os"."tasks"';

/** Each change the previous version cannot run against, in the shape drizzle-kit writes it. */
const unsafe = {
  "DROP TABLE": `DROP TABLE ${T} CASCADE;`,
  "DROP COLUMN": `ALTER TABLE ${T} DROP COLUMN "stage";`,
  "DROP without COLUMN": `ALTER TABLE ${T} DROP "stage";`,
  "RENAME COLUMN": `ALTER TABLE ${T} RENAME COLUMN "stage" TO "phase";`,
  "RENAME without COLUMN": `ALTER TABLE ${T} RENAME "stage" TO "phase";`,
  "ALTER TABLE ... RENAME TO": `ALTER TABLE ${T} RENAME TO "jobs";`,
  "RENAME VALUE": `ALTER TYPE "hindsight_os"."task_status" RENAME VALUE 'done' TO 'finished';`,
  "ALTER COLUMN ... TYPE": `ALTER TABLE ${T} ALTER COLUMN "kind" SET DATA TYPE text;`,
  "ALTER ... TYPE without COLUMN": `ALTER TABLE ${T} ALTER "kind" TYPE text;`,
  "SET NOT NULL": `ALTER TABLE ${T} ALTER COLUMN "owner" SET NOT NULL;`,
  "ADD COLUMN ... NOT NULL": `ALTER TABLE ${T} ADD COLUMN "owner" text NOT NULL;`,
  "ADD ... NOT NULL without COLUMN": `ALTER TABLE ${T} ADD "owner" text NOT NULL;`,
  "ADD COLUMN ... PRIMARY KEY": `ALTER TABLE ${T} ADD COLUMN "key" text PRIMARY KEY;`,
  "NOT NULL with ON DELETE SET DEFAULT": `ALTER TABLE ${T} ADD COLUMN "owner" text NOT NULL REFERENCES "hindsight_os"."users"("id") ON DELETE SET DEFAULT;`,
  "ADD VALUE": `ALTER TYPE "hindsight_os"."task_status" ADD VALUE 'parked';`,
  "DROP DEFAULT": `ALTER TABLE ${T} ALTER COLUMN "owner" DROP DEFAULT;`,
  "DROP INDEX": `DROP INDEX "hindsight_os"."tasks_owner_idx";`,
  "DROP CONSTRAINT": `ALTER TABLE ${T} DROP CONSTRAINT "tasks_owner_fk";`,
  "ADD CONSTRAINT ... UNIQUE": `ALTER TABLE ${T} ADD CONSTRAINT "tasks_key_unique" UNIQUE("key");`,
  "ADD CONSTRAINT ... CHECK": `ALTER TABLE ${T} ADD CONSTRAINT "tasks_n_check" CHECK ("n" > 0);`,
  "ADD CONSTRAINT ... FOREIGN KEY": `ALTER TABLE ${T} ADD CONSTRAINT "tasks_owner_fk" FOREIGN KEY ("owner") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;`,
  "ADD CONSTRAINT ... PRIMARY KEY": `ALTER TABLE ${T} ADD CONSTRAINT "tasks_pk" PRIMARY KEY("id");`,
  "ADD UNIQUE": `ALTER TABLE ${T} ADD UNIQUE ("key");`,
  "ADD EXCLUDE": `ALTER TABLE ${T} ADD EXCLUDE USING gist ("span" WITH &&);`,
  "CREATE UNIQUE INDEX": `CREATE UNIQUE INDEX "tasks_key_idx" ON ${T} USING btree ("key");`,
  "DROP TYPE": `DROP TYPE "hindsight_os"."task_status";`,
  "DROP VIEW": `DROP VIEW "hindsight_os"."open_tasks";`,
  "DROP MATERIALIZED VIEW": `DROP MATERIALIZED VIEW "hindsight_os"."open_tasks";`,
  "DROP FUNCTION": `DROP FUNCTION "hindsight_os"."touch"();`,
  "DROP SEQUENCE": `DROP SEQUENCE "hindsight_os"."task_number";`,
  "DROP SCHEMA": `DROP SCHEMA "old" CASCADE;`,
  "SET SCHEMA": `ALTER TABLE ${T} SET SCHEMA "archive";`,
  TRUNCATE: `TRUNCATE ${T};`,
};

for (const [name, statement] of Object.entries(unsafe)) {
  test(`${name} fails with the file name and the statement`, () => {
    const sql = `CREATE TABLE "hindsight_os"."a" ("b" text);${B}\n${statement}`;
    const problems = migrationProblems("0056_change.sql", sql);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.ok(problems[0].startsWith("0056_change.sql: "), problems[0]);
    assert.ok(problems[0].endsWith(statement.replace(/;$/, "")), problems[0]);
  });

  test(`${name} passes with a contract first line`, () => {
    assert.deepEqual(migrationProblems("0056_change.sql", `-- contract: 0.3.0\n${statement}`), []);
  });
}

test("the rule reads lower-case SQL too", () => {
  assert.equal(migrationProblems("0056_change.sql", `alter table ${T} drop column "stage";`).length, 1);
});

test("a contract line names a version, and only the first line counts", () => {
  assert.equal(migrationProblems("0056_change.sql", `CREATE TABLE "a" ("b" text);${B}\n-- contract: 0.3.0\n${unsafe["DROP COLUMN"]}`).length, 1);
  assert.equal(migrationProblems("0056_change.sql", `-- contract:\n${unsafe["DROP COLUMN"]}`).length, 1, "a contract line names the release");
  assert.equal(migrationProblems("0056_change.sql", `-- contract: soon\n${unsafe["DROP COLUMN"]}`).length, 1, "the release is a version");
  assert.deepEqual(migrationProblems("0056_change.sql", `-- contract: 0.3.0-next.2\n${unsafe["DROP COLUMN"]}`), []);
});

test("a comment that names a change does not trip the rule, at the start or at the end of a line", () => {
  assert.deepEqual(migrationProblems("0056_change.sql", `-- A later release will DROP COLUMN "stage".\nALTER TABLE ${T} ADD COLUMN "phase" text;`), []);
  assert.deepEqual(migrationProblems("0056_change.sql", `ALTER TABLE ${T} ADD COLUMN "phase" text; -- then DROP COLUMN "stage"\n/* DROP TABLE x; */`), []);
});

test("text inside a string does not trip the rule, and a semicolon inside it does not end the statement", () => {
  assert.deepEqual(migrationProblems("0056_change.sql", `UPDATE ${T} SET "note" = 'DROP TABLE x; TRUNCATE y; it''s fine';`), []);
  assert.deepEqual(migrationProblems("0056_change.sql", `ALTER TABLE ${T} ADD COLUMN "note" text DEFAULT 'x;\nDROP COLUMN y';`), []);
});

test("additive changes pass", () => {
  for (const statement of [
    `CREATE TABLE "hindsight_os"."jobs" ("id" text PRIMARY KEY NOT NULL, "n" integer NOT NULL, CONSTRAINT "jobs_n_unique" UNIQUE("n"));`,
    `ALTER TABLE ${T} ADD COLUMN "phase" text;`,
    `ALTER TABLE ${T} ADD COLUMN "missing_reads" integer DEFAULT 0 NOT NULL;`,
    `ALTER TABLE ${T} ADD COLUMN "ready" boolean NOT NULL DEFAULT false;`,
    `ALTER TABLE ${T} ADD COLUMN "owner" text REFERENCES "hindsight_os"."users"("id") ON DELETE SET NULL;`,
    `CREATE INDEX "tasks_owner_idx" ON ${T} USING btree ("owner");`,
    `ALTER INDEX "hindsight_os"."tasks_owner_idx" RENAME TO "tasks_owner_index";`,
    `ALTER TABLE ${T} RENAME CONSTRAINT "tasks_owner_fk" TO "tasks_owner_fkey";`,
    `CREATE TYPE "hindsight_os"."mood" AS ENUM('calm', 'busy');`,
    `ALTER TABLE ${T} ALTER COLUMN "owner" DROP NOT NULL;`,
    `ALTER TABLE ${T} ALTER COLUMN "owner" SET DEFAULT 'nobody';`,
    `ALTER TABLE ${T} ENABLE ROW LEVEL SECURITY;`,
  ]) {
    assert.deepEqual(migrationProblems("0056_change.sql", statement), [], statement);
  }
});

test("a constraint or a unique index on a table the file creates passes, because the previous version never writes it", () => {
  const sql = [
    `CREATE TABLE "hindsight_os"."hits" ("id" uuid PRIMARY KEY NOT NULL, "company_id" uuid NOT NULL, "kind" text NOT NULL);`,
    `ALTER TABLE "hindsight_os"."hits" ADD CONSTRAINT "hits_company_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;`,
    `CREATE UNIQUE INDEX "hits_claim_uq" ON "hindsight_os"."hits" USING btree ("company_id") WHERE kind = 'claimed';`,
  ].join(`${B}\n`);
  assert.deepEqual(migrationProblems("0056_change.sql", sql), []);
});

test("a constraint or a unique index on a table that the file does not create still fails", () => {
  const sql = [
    `CREATE TABLE "hindsight_os"."hits" ("id" uuid PRIMARY KEY NOT NULL);`,
    `ALTER TABLE ${T} ADD CONSTRAINT "tasks_key_unique" UNIQUE("key");`,
    `CREATE UNIQUE INDEX "tasks_key_idx" ON ${T} USING btree ("key");`,
  ].join(`${B}\n`);
  assert.equal(migrationProblems("0056_change.sql", sql).length, 2);
});

test("a table created with IF NOT EXISTS can exist already, so a unique index or a constraint on it still fails", () => {
  const sql = [
    `CREATE TABLE IF NOT EXISTS ${T} ("id" uuid PRIMARY KEY NOT NULL, "key" text);`,
    `CREATE UNIQUE INDEX "tasks_key_idx" ON ${T} USING btree ("key");`,
    `ALTER TABLE ${T} ADD CONSTRAINT "tasks_key_unique" UNIQUE("key");`,
  ].join(`${B}\n`);
  assert.equal(migrationProblems("0056_change.sql", sql).length, 2);
});

test("a table the file creates still fails a change that is not a constraint or a unique index", () => {
  const sql = `CREATE TABLE "hindsight_os"."hits" ("id" uuid PRIMARY KEY NOT NULL);${B}\nALTER TABLE "hindsight_os"."hits" ADD COLUMN "kind" text NOT NULL;`;
  assert.equal(migrationProblems("0056_change.sql", sql).length, 1);
});

test("SET NOT NULL fails even when the file gives the column a default, because old code can write NULL", () => {
  const sql = `ALTER TABLE ${T} ALTER COLUMN "owner" SET DEFAULT 'nobody';${B}\nALTER TABLE ${T} ALTER COLUMN "owner" SET NOT NULL;`;
  assert.equal(migrationProblems("0056_change.sql", sql).length, 1);
});

test("a file with no breakpoints is read one statement at a time", () => {
  // A default in one statement does not cover a NOT NULL column in the next.
  const columns = `ALTER TABLE ${T} ADD COLUMN "a" text DEFAULT 'x';\nALTER TABLE ${T} ADD COLUMN "b" text NOT NULL;\n`;
  const problems = migrationProblems("0056_change.sql", columns);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /NOT NULL column with no default.*"b" text NOT NULL$/);
  // An index rename next to a table change is not a table rename.
  assert.deepEqual(migrationProblems("0056_change.sql", `ALTER INDEX "i" RENAME TO "j";\nALTER TABLE ${T} ADD COLUMN "a" text;\n`), []);
});

test("each clause of an ALTER TABLE is judged on its own, and the message names its reason", () => {
  const notNull = migrationProblems("0056_change.sql", `ALTER TABLE ${T} ADD COLUMN "a" text DEFAULT 'x', ALTER COLUMN "b" SET NOT NULL;`);
  assert.equal(notNull.length, 1, notNull.join("\n"));
  assert.match(notNull[0], /: sets NOT NULL/);
  const added = migrationProblems("0056_change.sql", `ALTER TABLE ${T} ADD COLUMN "a" integer NOT NULL, ADD COLUMN "b" integer DEFAULT 0;`);
  assert.equal(added.length, 1, added.join("\n"));
  assert.match(added[0], /: adds a NOT NULL column/);
});

test("a file numbered 0055 or lower is skipped", () => {
  assert.deepEqual(migrationProblems("0055_pull_request_review_faults.sql", unsafe["DROP COLUMN"]), []);
  assert.deepEqual(migrationProblems("0026_drop_approvals_decisions.sql", readFileSync(join(migrationsDir, "0026_drop_approvals_decisions.sql"), "utf8")), []);
  assert.equal(migrationProblems("0056_change.sql", unsafe["DROP COLUMN"]).length, 1);
});

test("the rule finds the old files that would break the version before them", () => {
  // These files were written before releases. Read as new files, each one breaks the rule.
  for (const file of ["0026_drop_approvals_decisions.sql", "0027_drop_cases.sql", "0046_tasks_lose_stage.sql"]) {
    const problems = migrationProblems(`0099_${file.slice(5)}`, readFileSync(join(migrationsDir, file), "utf8"));
    assert.ok(problems.length > 0, `${file} breaks the rule`);
  }
});

test("a nullable column that a later release adds passes, the shape of 0056", () => {
  assert.deepEqual(migrationProblems("0056_acknowledged_version.sql", `ALTER TABLE "hindsight_os"."instance_settings" ADD COLUMN "acknowledged_version" text;`), []);
});

test("every migration in the repository keeps the schema usable by the version before it", () => {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files) assert.deepEqual(migrationProblems(file, readFileSync(join(migrationsDir, file), "utf8")), [], `${file} breaks the rule`);
});

test("unique observation identities exempt old writes only when the guard is a newly added nullable column", () => {
  const column = `ALTER TABLE ${T} ADD COLUMN "event_key" text;`;
  const index = `CREATE UNIQUE INDEX "event_uq" ON ${T} USING btree ("event_key") WHERE ${T}."event_key" IS NOT NULL;`;
  assert.deepEqual(migrationProblems("0173_check.sql", column + index), []);
  for (const unsafe of [index, column.replace("text", "text DEFAULT 'x'") + index, column + index.replace('IS NOT NULL','IS NOT NULL OR true'), column + index + `ALTER TABLE ${T} ALTER COLUMN "event_key" SET DEFAULT 'x';`]) {
    assert.ok(migrationProblems("0173_check.sql", unsafe).length);
  }
});

test("rebuilding a unique index must preserve its previous keys and predicate for rows written with the default", () => {
  const facts = '"hindsight_os"."facts"';
  const name = '"facts_work_product_measure_read_at_unique"';
  const old = `CREATE UNIQUE INDEX ${name} ON ${facts} USING btree ("work_product_id","measure_id","read_at") WHERE ${facts}."work_product_id" IS NOT NULL`;
  const prefix = `DROP INDEX "hindsight_os".${name}; ALTER TABLE ${facts} ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;`;
  const create = `${old} AND ${facts}."revision" = 1;`;
  assert.deepEqual(migrationProblems("0173_check.sql", prefix + create), []);
  for (const modified of [create.replace('"measure_id",',''), create.replace('IS NOT NULL','IS NULL'), create.replace('= 1','= 2'), '']) {
    assert.ok(migrationProblems("0173_check.sql", prefix + modified).length);
  }
});
