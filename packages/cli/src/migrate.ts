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

/** Never boot the backup itself. PostgreSQL writes to its data directory even on a clean start. */
export async function rehearseMigrations(backup: string, dir: string): Promise<void> {
  const { EmbeddedCluster } = await import("./postgres");
  const { findFreePort } = await import("./ports");
  const { copyDirectory } = await import("./instance-backup");
  const { existsSync, mkdtempSync, rmSync, realpathSync, readdirSync } = await import("node:fs");
  const source = join(backup, "control");
  if (!existsSync(join(source, "PG_VERSION"))) throw new Error("The backup lacks an embedded database.");
  if (readdirSync(source, { recursive: true, withFileTypes: true }).some(file => file.isSymbolicLink())) {
    throw new Error("Cannot safely rehearse a database with linked files.");
  }
  const port = await findFreePort(54530);
  const dataDir = mkdtempSync(join(dirname(backup), ".rehearsal-"));
  const cluster = new EmbeddedCluster({ dataDir, port, log: () => {} });
  try {
    copyDirectory(source, dataDir);
    await cluster.start();
    const client = postgres(cluster.url("flywheel"), { max: 1, onnotice: () => {} });
    try {
      const [row] = await client`show data_directory`;
      if (realpathSync(row!.data_directory) !== realpathSync(dataDir)) throw new Error("Unexpected rehearsal database.");
      await migrate(createDatabase(client), { dir });
    } finally {
      await client.end({ timeout: 2 });
    }
  } catch (error) {
    const detail = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    throw new Error(`Migration rehearsal failed. The installed version is unchanged. ${detail instanceof Error ? detail.message : detail}`, { cause: error });
  } finally {
    await cluster.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
}
