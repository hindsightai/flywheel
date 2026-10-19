import postgres from "postgres";
import { createDatabase, type Database } from "./client";
import { migrate } from "./migrate";
import { seed } from "./seed";

/** Mirrors scripts/env.mjs: vitest does not load .env, so honor HOS_PG_PORT the same way `pnpm dev` does. */
export const DEFAULT_DATABASE_URL = `postgresql://hos:hos@localhost:${process.env.HOS_PG_PORT ?? "5440"}/hindsight_os`;

export interface TestDatabase {
  db: Database;
  sql: postgres.Sql;
  name: string;
  /** The seeded operator's id; refreshed by every reset(). */
  operatorId: string;
  /** Truncates every hindsight_os table and re-seeds the operator. Call it in beforeEach. */
  reset(): Promise<string>;
  close(): Promise<void>;
}

export interface TestDatabaseOptions {
  /** Base URL; the test database name is derived from it. Defaults to HOS_DATABASE_URL, then the compose default. */
  url?: string;
  /**
   * Drop and recreate first, to prove the migration applies to an empty database. Requires `suffix`: the drop is a
   * `WITH (FORCE)`, which disconnects every other suite on that database, so a suite that recreates owns its own.
   */
  fresh?: boolean;
  /**
   * Names a database of this suite's own, `<base>_test_<suffix>`, instead of the shared `<base>_test`. Suites that
   * only truncate can share; a suite that drops, recreates, or migrates from empty cannot, so it passes one.
   */
  suffix?: string;
}

/** `hindsight_os` → `hindsight_os_test`, so tests never touch the development data. A suffix gives one suite its own. */
export function testDatabaseName(url: string, suffix?: string): string {
  const name = new URL(url).pathname.replace(/^\//, "");
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Cannot derive a test database name from "${name}"`);
  if (suffix === undefined) return `${name}_test`;
  if (!/^[a-z][a-z0-9_]*$/.test(suffix)) throw new Error(`Not a usable test database suffix: "${suffix}"`);
  return `${name}_test_${suffix}`;
}

function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

export async function createTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const baseUrl = options.url ?? process.env.HOS_DATABASE_URL ?? DEFAULT_DATABASE_URL;
  if (options.fresh && options.suffix === undefined) {
    throw new Error("createTestDatabase({ fresh: true }) needs a suffix: a fresh database is dropped WITH (FORCE), which would disconnect every other suite sharing it");
  }
  const name = testDatabaseName(baseUrl, options.suffix);

  // CREATE DATABASE cannot run inside a transaction and needs a connection to another database.
  const maintenance = postgres(withDatabase(baseUrl, "postgres"), { max: 1, onnotice: () => {} });
  try {
    if (options.fresh) await maintenance.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    const [exists] = await maintenance`select 1 as one from pg_database where datname = ${name}`;
    if (!exists) await maintenance.unsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await maintenance.end({ timeout: 2 });
  }

  const sql = postgres(withDatabase(baseUrl, name), { max: 4, onnotice: () => {} });
  const db = createDatabase(sql);
  await migrate(db);

  const t: TestDatabase = {
    db,
    sql,
    name,
    operatorId: "",
    async reset() {
      const tables = await sql<{ table_name: string }[]>`
        select table_name from information_schema.tables
        where table_schema = 'hindsight_os' and table_type = 'BASE TABLE'`;
      if (tables.length > 0) {
        await sql.unsafe(`TRUNCATE ${tables.map((row) => `"hindsight_os"."${row.table_name}"`).join(", ")} RESTART IDENTITY CASCADE`);
      }
      const { userId } = await seed(db);
      t.operatorId = userId;
      return userId;
    },
    async close() {
      await sql.end({ timeout: 2 });
    },
  };
  await t.reset();
  return t;
}
