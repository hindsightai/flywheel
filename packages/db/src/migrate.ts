import { migrate as runMigrations } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import type { Database } from "./client";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

/** Applies every pending migration in packages/db/migrations. Drizzle keeps its journal in `drizzle.__drizzle_migrations`. */
export async function migrate(db: Database): Promise<void> {
  await runMigrations(db, { migrationsFolder: MIGRATIONS_DIR });
}
