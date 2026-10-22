import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { unsafeEnumUse } from "./check-migrations.mjs";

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
