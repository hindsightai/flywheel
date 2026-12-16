import postgres from "postgres";
import { createDatabase, migrate, seed } from "@hindsightai/db";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The bundle ships migrations next to itself (esbuild.config.mjs); the workspace resolves to packages/db/migrations through the package's own default. */
export function bundledMigrationsDir(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidate = join(here, "migrations");
  return process.env.FLYWHEEL_MIGRATIONS_DIR ?? (here.endsWith("dist") ? candidate : undefined);
}

export async function migrateAndSeed(url: string): Promise<{ operatorCreated: boolean; operatorId: string }> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const db = createDatabase(sql);
    await migrate(db, { dir: bundledMigrationsDir() });
    const result = await seed(db);
    return { operatorCreated: result.created, operatorId: result.userId };
  } finally {
    await sql.end({ timeout: 2 });
  }
}
