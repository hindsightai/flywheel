import { migrate, pendingMigrations, type Database } from "@hindsight-os/db";
import type postgres from "postgres";
import type { Logger } from "../log";

/**
 * One number every replica agrees on, so two servers booting at once take turns rather than both running the
 * migrator. `pg_advisory_lock` is per session, which is why this reserves one connection for the whole step.
 */
const MIGRATION_LOCK = 7_264_001;

/**
 * The database is brought up to the code before anything reads it. The CLI migrates once at `start`, but in dev
 * mode the API process restarts on every code change without going through the CLI, and a schema change merged
 * while it ran left the new code inserting into columns the database did not have: every run failed with
 * `environment_unavailable` until somebody ran the migration by hand. Applying what is pending here, under a lock,
 * closes that gap for every way the server can start. Nothing pending costs one read of the journal table.
 */
export async function migrateOnBoot({ database, sql, log, dir }: { database: Database; sql: postgres.Sql; log: Logger; dir?: string | undefined }): Promise<string[]> {
  const pending = await pendingMigrations(database, { dir });
  if (pending.length === 0) return pending;
  log.info(`applying ${pending.length} pending database migration${pending.length === 1 ? "" : "s"}`, { migrations: pending });
  const reserved = await sql.reserve();
  try {
    await reserved`select pg_advisory_lock(${MIGRATION_LOCK})`;
    try {
      // Another replica may have finished while this one waited for the lock.
      const still = await pendingMigrations(database, { dir });
      if (still.length > 0) await migrate(database, { dir });
    } finally {
      await reserved`select pg_advisory_unlock(${MIGRATION_LOCK})`;
    }
  } finally {
    reserved.release();
  }
  log.info("database migrated", { migrations: pending });
  return pending;
}
