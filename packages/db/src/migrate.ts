import { sql } from "drizzle-orm";
import { readMigrationFiles, type MigrationMeta } from "drizzle-orm/migrator";
import type { PgDialect, PgSession } from "drizzle-orm/pg-core";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Database } from "./client";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

export interface MigrateOptions {
  /** Where the SQL files live. The CLI bundle ships them under dist/migrations and passes that path; everything else uses the package's own directory. */
  dir?: string | undefined;
}

/** A statement that adds a label to an enum. Postgres refuses to use the label before its transaction commits. */
const ADDS_ENUM_LABEL = /ALTER\s+TYPE[\s\S]*?ADD\s+VALUE/i;

/**
 * The pending migrations in batches. A batch ends after each file that adds an enum label, so a later file can use
 * that label. Returns the end index of each batch in `migrations`.
 */
export function batchEnds(migrations: readonly Pick<MigrationMeta, "sql">[]): number[] {
  const ends = migrations.flatMap((migration, index) => (migration.sql.some((statement) => ADDS_ENUM_LABEL.test(statement)) ? [index + 1] : []));
  return ends.at(-1) === migrations.length ? ends : [...ends, migrations.length];
}

/**
 * Applies every pending migration. Drizzle keeps its journal in `drizzle.__drizzle_migrations`.
 *
 * Drizzle applies the pending files in one transaction. Then a file cannot use an enum label that an earlier pending
 * file adds: Postgres fails with "unsafe use of new value". So each batch of `batchEnds` runs in its own transaction.
 * Drizzle skips the files that a batch before applied.
 */
export async function migrate(db: Database, options: MigrateOptions = {}): Promise<void> {
  const config = { migrationsFolder: options.dir ?? MIGRATIONS_DIR };
  const migrations = readMigrationFiles(config);
  // The drizzle migrator runs every file in one transaction, and a batch needs its own. So this reads the private
  // `dialect` and `session` of drizzle-orm ^0.45.4, as package.json pins it. An upgrade can rename them. The migrate
  // tests run every batch, so they fail when the cast breaks.
  const internal = db as unknown as { dialect: PgDialect; session: PgSession };
  for (const end of batchEnds(migrations)) await internal.dialect.migrate(migrations.slice(0, end), internal.session, config);
}

/**
 * The migrations in the journal that the database has not applied, by tag, oldest first. Drizzle records each
 * applied migration's journal timestamp as `created_at`, so anything newer than the newest row is pending; a
 * database with no journal table has applied nothing. Read before boot so a server that was reloaded with new code
 * can say what it is about to apply, rather than failing its first insert against a column that is not there.
 */
export async function pendingMigrations(db: Database, options: MigrateOptions = {}): Promise<string[]> {
  const dir = options.dir ?? MIGRATIONS_DIR;
  const journal = JSON.parse(await readFile(join(dir, "meta", "_journal.json"), "utf8")) as { entries: Array<{ tag: string; when: number }> };
  const rows = await db.execute<{ created_at: string | number | null }>(sql`
    select max(created_at) as created_at from drizzle.__drizzle_migrations
    where exists (select 1 from information_schema.tables where table_schema = 'drizzle' and table_name = '__drizzle_migrations')`).catch(() => [] as Array<{ created_at: string | number | null }>);
  const latest = rows[0]?.created_at === null || rows[0]?.created_at === undefined ? -1 : Number(rows[0].created_at);
  return journal.entries.filter((entry) => entry.when > latest).map((entry) => entry.tag);
}

