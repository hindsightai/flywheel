import { migrate, pendingMigrations, seed, users, type Database } from "@hindsight-os/db";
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
 *
 * `seedPerson` adds the one person of the default identity after the migration, under the same lock. A server that
 * started alone on an empty database had no person, and each request failed. Two servers that start together take
 * turns, so one of them adds the person and the other finds it. The caller gives false when an identity extension
 * gives the people.
 */
export async function migrateOnBoot({ database, sql, log, dir, seedPerson }: { database: Database; sql: postgres.Sql; log: Logger; dir?: string | undefined; seedPerson: boolean }): Promise<string[]> {
  const pending = await pendingMigrations(database, { dir });
  // The table of the people exists only after the migrations, so a database with a pending migration is not asked.
  const noPerson = async () => seedPerson && (await database.select({ id: users.id }).from(users).limit(1)).length === 0;
  if (pending.length === 0 && !(await noPerson())) return pending;
  if (pending.length > 0) log.info(`applying ${pending.length} pending database migration${pending.length === 1 ? "" : "s"}`, { migrations: pending });
  const reserved = await sql.reserve();
  try {
    await reserved`select pg_advisory_lock(${MIGRATION_LOCK})`;
    try {
      // Another replica may have finished while this one waited for the lock.
      const still = await pendingMigrations(database, { dir });
      if (still.length > 0) await migrate(database, { dir });
      if (seedPerson && (await seed(database)).created) log.info("added the one person of this install");
    } finally {
      await reserved`select pg_advisory_unlock(${MIGRATION_LOCK})`;
    }
  } finally {
    reserved.release();
  }
  if (pending.length > 0) log.info("database migrated", { migrations: pending });
  return pending;
}
