import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, OPERATOR_DISPLAY_NAME, users } from "@hindsightai/db";
import { createTestDatabase, type TestDatabase } from "@hindsightai/db/testing";
import { createLogger } from "../../src/log";
import { migrateOnBoot } from "../../src/db/migrate-on-boot";

let t: TestDatabase;
let dir: string;

beforeAll(async () => {
  t = await createTestDatabase({ fresh: true, suffix: "bootmigrate" });
  // The real migrations plus one the database has not seen, the shape of a schema change merged while the server ran.
  dir = await mkdtemp(join(tmpdir(), "flywheel-boot-migrations-"));
  // Boot reads SQL and the journal. Generator snapshots are large and never read at runtime.
  await cp(MIGRATIONS_DIR, dir, { recursive: true, filter: path => !path.endsWith("_snapshot.json") });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8")) as { entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }> };
  const last = journal.entries.at(-1)!;
  journal.entries.push({ idx: last.idx + 1, version: last.version, when: last.when + 1000, tag: "9999_boot_probe", breakpoints: true });
  await writeFile(journalPath, JSON.stringify(journal));
  await writeFile(join(dir, "9999_boot_probe.sql"), 'CREATE TABLE "flywheel"."boot_probe" ("id" integer PRIMARY KEY);');
  // A fresh database runs every migration there is; under a loaded shard that is longer than the default ten seconds.
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  await t?.close();
});

describe("migrateOnBoot", () => {
  const log = createLogger("error");
  const people = () => t.db.select({ id: users.id, displayName: users.displayName }).from(users);
  // A database that only the server touched has no person. The test database has the person of the test helper.
  beforeEach(async () => {
    await t.db.delete(users);
  });

  it("applies what the journal has and the database lacks, and adds the one person once when 2 servers start together", async () => {
    const both = await Promise.all([migrateOnBoot({ database: t.db, sql: t.sql, log, dir, seedPerson: true }), migrateOnBoot({ database: t.db, sql: t.sql, log, dir, seedPerson: true })]);
    expect(both).toContainEqual(["9999_boot_probe"]);
    const tables = await t.sql<{ table_name: string }[]>`select table_name from information_schema.tables where table_schema = 'flywheel' and table_name = 'boot_probe'`;
    expect(tables).toHaveLength(1);
    expect(await people()).toMatchObject([{ displayName: OPERATOR_DISPLAY_NAME }]);
  });

  it("adds the person to a migrated database that has none, and leaves a database with a person as it is", async () => {
    expect(await migrateOnBoot({ database: t.db, sql: t.sql, log, dir, seedPerson: true })).toEqual([]);
    const [person] = await people();
    expect(person).toMatchObject({ displayName: OPERATOR_DISPLAY_NAME });
    expect(await migrateOnBoot({ database: t.db, sql: t.sql, log, dir, seedPerson: true })).toEqual([]);
    expect(await people()).toEqual([person]);
  });

  it("adds no person when another identity setup gives the people", async () => {
    expect(await migrateOnBoot({ database: t.db, sql: t.sql, log, dir, seedPerson: false })).toEqual([]);
    expect(await people()).toEqual([]);
  });
});
