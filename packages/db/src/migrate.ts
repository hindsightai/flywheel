import { sql } from "drizzle-orm";
import { migrate as runMigrations } from "drizzle-orm/postgres-js/migrator";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Database } from "./client";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

export interface MigrateOptions {
  /** Where the SQL files live. The CLI bundle ships them under dist/migrations and passes that path; everything else uses the package's own directory. */
  dir?: string | undefined;
}

/** Applies every pending migration. Drizzle keeps its journal in `drizzle.__drizzle_migrations`. */
export async function migrate(db: Database, options: MigrateOptions = {}): Promise<void> {
  await runMigrations(db, { migrationsFolder: options.dir ?? MIGRATIONS_DIR });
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

