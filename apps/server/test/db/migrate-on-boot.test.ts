import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "@hindsight-os/db";
import { createTestDatabase, type TestDatabase } from "@hindsight-os/db/testing";
import { createLogger } from "../../src/log";
import { migrateOnBoot } from "../../src/db/migrate-on-boot";

let t: TestDatabase;
let dir: string;

beforeAll(async () => {
  t = await createTestDatabase({ fresh: true, suffix: "bootmigrate" });
  // The real migrations plus one the database has not seen, the shape of a schema change merged while the server ran.
  dir = await mkdtemp(join(tmpdir(), "hos-boot-migrations-"));
  await cp(MIGRATIONS_DIR, dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8")) as { entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }> };
  const last = journal.entries.at(-1)!;
  journal.entries.push({ idx: last.idx + 1, version: last.version, when: last.when + 1000, tag: "9999_boot_probe", breakpoints: true });
  await writeFile(journalPath, JSON.stringify(journal));
  await writeFile(join(dir, "9999_boot_probe.sql"), 'CREATE TABLE "hindsight_os"."boot_probe" ("id" integer PRIMARY KEY);');
  // A fresh database runs every migration there is; under a loaded shard that is longer than the default ten seconds.
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  await t?.close();
});

describe("migrateOnBoot", () => {
  it("applies what the journal has and the database lacks, then has nothing to do", async () => {
    const log = createLogger("error");
    expect(await migrateOnBoot({ database: t.db, sql: t.sql, log, dir })).toEqual(["9999_boot_probe"]);
    const tables = await t.sql<{ table_name: string }[]>`select table_name from information_schema.tables where table_schema = 'hindsight_os' and table_name = 'boot_probe'`;
    expect(tables).toHaveLength(1);
    expect(await migrateOnBoot({ database: t.db, sql: t.sql, log, dir })).toEqual([]);
  });
});
