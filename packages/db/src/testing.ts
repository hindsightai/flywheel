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
  /** Drop and recreate first, to prove the migration applies to an empty database. */
  fresh?: boolean;
}

/** `hindsight_os` → `hindsight_os_test`, so tests never touch the development data. */
export function testDatabaseName(url: string): string {
  const name = new URL(url).pathname.replace(/^\//, "");
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Cannot derive a test database name from "${name}"`);
  return `${name}_test`;
}

function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

export async function createTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const baseUrl = options.url ?? process.env.HOS_DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const name = testDatabaseName(baseUrl);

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
