import { migrate as runMigrations } from "drizzle-orm/postgres-js/migrator";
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
