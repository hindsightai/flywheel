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
  "RENAME COLUMN": `ALTER TABLE ${T} RENAME COLUMN "stage" TO "phase";`,
  "ALTER TABLE ... RENAME TO": `ALTER TABLE ${T} RENAME TO "jobs";`,
  "RENAME VALUE": `ALTER TYPE "hindsight_os"."task_status" RENAME VALUE 'done' TO 'finished';`,
  "ALTER COLUMN ... TYPE": `ALTER TABLE ${T} ALTER COLUMN "kind" SET DATA TYPE text;`,
  "SET NOT NULL": `ALTER TABLE ${T} ALTER COLUMN "owner" SET NOT NULL;`,
  "ADD COLUMN ... NOT NULL": `ALTER TABLE ${T} ADD COLUMN "owner" text NOT NULL;`,
  "ADD VALUE": `ALTER TYPE "hindsight_os"."task_status" ADD VALUE 'parked';`,
};

for (const [name, statement] of Object.entries(unsafe)) {
  test(`${name} fails with the file name and the statement`, () => {
    const sql = `CREATE TABLE "hindsight_os"."a" ("b" text);${B}\n${statement}`;
    const problems = migrationProblems("0056_change.sql", sql);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.ok(problems[0].startsWith("0056_change.sql: "), problems[0]);
    assert.ok(problems[0].includes(statement.replace(/;$/, "")), problems[0]);
  });

  test(`${name} passes with a contract first line`, () => {
    assert.deepEqual(migrationProblems("0056_change.sql", `-- contract: 0.3.0\n${statement}`), []);
  });
}

test("the rule reads lower-case SQL too", () => {
  assert.equal(migrationProblems("0056_change.sql", `alter table ${T} drop column "stage";`).length, 1);
});

test("a contract line that is not the first line does not count", () => {
  assert.equal(migrationProblems("0056_change.sql", `CREATE TABLE "a" ("b" text);${B}\n-- contract: 0.3.0\n${unsafe["DROP COLUMN"]}`).length, 1);
  assert.equal(migrationProblems("0056_change.sql", `-- contract:\n${unsafe["DROP COLUMN"]}`).length, 1, "a contract line names the release");
});

test("a comment that names a change does not trip the rule", () => {
  assert.deepEqual(migrationProblems("0056_change.sql", `-- A later release will DROP COLUMN "stage".\nALTER TABLE ${T} ADD COLUMN "phase" text;`), []);
});

test("additive changes pass", () => {
  for (const statement of [
    `CREATE TABLE "hindsight_os"."jobs" ("id" text PRIMARY KEY NOT NULL, "n" integer NOT NULL);`,
    `ALTER TABLE ${T} ADD COLUMN "phase" text;`,
    `ALTER TABLE ${T} ADD COLUMN "missing_reads" integer DEFAULT 0 NOT NULL;`,
    `ALTER TABLE ${T} ADD COLUMN "ready" boolean NOT NULL DEFAULT false;`,
    `CREATE INDEX "tasks_owner_idx" ON ${T} USING btree ("owner");`,
    `ALTER INDEX "hindsight_os"."tasks_owner_idx" RENAME TO "tasks_owner_index";`,
    `ALTER TABLE ${T} RENAME CONSTRAINT "tasks_owner_fk" TO "tasks_owner_fkey";`,
    `CREATE TYPE "hindsight_os"."mood" AS ENUM('calm', 'busy');`,
    `ALTER TABLE ${T} ALTER COLUMN "owner" DROP NOT NULL;`,
    `ALTER TABLE ${T} ALTER COLUMN "owner" SET DEFAULT 'nobody';`,
  ]) {
    assert.deepEqual(migrationProblems("0056_change.sql", statement), [], statement);
  }
});

test("SET NOT NULL passes when the same file gives the column a default", () => {
  const sql = `ALTER TABLE ${T} ALTER COLUMN "owner" SET DEFAULT 'nobody';${B}\nALTER TABLE ${T} ALTER COLUMN "owner" SET NOT NULL;`;
  assert.deepEqual(migrationProblems("0056_change.sql", sql), []);
  const other = `ALTER TABLE ${T} ALTER COLUMN "lead" SET DEFAULT 'nobody';${B}\nALTER TABLE ${T} ALTER COLUMN "owner" SET NOT NULL;`;
  assert.equal(migrationProblems("0056_change.sql", other).length, 1, "a default on another column does not count");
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
