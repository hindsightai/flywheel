import postgres from "postgres";
import { createDatabase, type Database } from "./client";
import { migrate } from "./migrate";
import { seed } from "./seed";

/** Mirrors scripts/env.mjs: vitest does not load .env, so honor FLYWHEEL_PG_PORT the same way `pnpm dev` does. */
export const DEFAULT_DATABASE_URL = `postgresql://flywheel:flywheel@localhost:${process.env.FLYWHEEL_PG_PORT ?? "5440"}/flywheel`;

/**
 * The variable a Vitest global setup sets to the template it migrated. When it is set, a worker uses a database of
 * its own, copied from that template, instead of the shared `<base>_test`.
 */
export const TEMPLATE_DATABASE_ENV = "FLYWHEEL_TEST_DATABASE_TEMPLATE";

export interface TestDatabase {
  db: Database;
  sql: postgres.Sql;
  name: string;
  /** The seeded operator's id; refreshed by every reset(). */
  operatorId: string;
  /** Empties every flywheel table and re-seeds the operator. Call it in beforeEach. */
  reset(): Promise<string>;
  close(): Promise<void>;
}

export interface TestDatabaseOptions {
  /** Base URL; the test database name is derived from it. Defaults to FLYWHEEL_DATABASE_URL, then the compose default. */
  url?: string;
  /**
   * Drop and recreate first, to prove the migration applies to an empty database. Requires `suffix`: the drop is a
   * `WITH (FORCE)`, which disconnects every other connection to that database, so a suite that recreates owns its own.
   */
  fresh?: boolean;
  /**
   * Names a database of this suite's own, `<base>_test_<suffix>`, instead of the default one. A suite that drops,
   * recreates, or migrates from empty passes one. So does a second context inside a file, because creating a
   * context resets its database.
   */
  suffix?: string;
  /**
   * A folder of migrations to apply in place of every migration. A test of an old data migration gives the schema of
   * that time. It needs `fresh` and `suffix`: a database that exists is at the schema of today already. `reset` then
   * empties the tables and seeds nothing, because the seed writes the columns of today.
   */
  dir?: string;
}

/** `flywheel` → `flywheel_test`, so tests never touch the development data. A suffix gives one suite its own. */
export function testDatabaseName(url: string, suffix?: string): string {
  const name = new URL(url).pathname.replace(/^\//, "");
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Cannot derive a test database name from "${name}"`);
  if (suffix === undefined) return `${name}_test`;
  if (!/^[a-z][a-z0-9_]*$/.test(suffix)) throw new Error(`Not a usable test database suffix: "${suffix}"`);
  return `${name}_test_${suffix}`;
}

/** `flywheel` → `flywheel_test_template`: the global setup migrates it once per run. */
export function templateDatabaseName(url: string): string {
  return testDatabaseName(url, "template");
}

/** `flywheel` and worker 3 → `flywheel_test_3`. A suffix starts with a letter, so the two never collide. */
export function workerDatabaseName(url: string, poolId: string): string {
  if (!/^[1-9][0-9]*$/.test(poolId)) throw new Error(`Not a usable worker id: "${poolId}"`);
  return `${testDatabaseName(url)}_${poolId}`;
}

function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** CREATE DATABASE cannot run inside a transaction and needs a connection to another database. */
function maintenanceConnection(baseUrl: string): postgres.Sql {
  return postgres(withDatabase(baseUrl, "postgres"), { max: 1, onnotice: () => {} });
}

const pgCode = (error: unknown): string | undefined => (error as { code?: string } | null)?.code;

/**
 * Creates `name`, as a copy of `template` when one is given. Two contexts in one file can race to create the same
 * database: the loser finds it made (42P04) and goes on. A copy fails with 55006 while any other session is
 * connected to the template; Postgres waits five seconds for one to leave, and this waits five more.
 */
async function createDatabaseIfMissing(maintenance: postgres.Sql, name: string, template?: string): Promise<void> {
  const [exists] = await maintenance`select 1 as one from pg_database where datname = ${name}`;
  if (exists) return;
  const statement = template === undefined ? `CREATE DATABASE "${name}"` : `CREATE DATABASE "${name}" TEMPLATE "${template}"`;
  for (let attempt = 1; ; attempt++) {
    try {
      await maintenance.unsafe(statement);
      return;
    } catch (error) {
      if (pgCode(error) === "42P04") return;
      if (pgCode(error) !== "55006" || attempt === 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

/**
 * Drops every worker database of this base, `<base>_test_<digits>`. The global setup calls it before a run, so a
 * crashed run leaves nothing a later one inherits, and after a run, so nothing is left behind.
 */
export async function dropWorkerDatabases(options: { url?: string } = {}): Promise<string[]> {
  const baseUrl = options.url ?? process.env.FLYWHEEL_DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const pattern = `^${testDatabaseName(baseUrl)}_[0-9]+$`;
  const maintenance = maintenanceConnection(baseUrl);
  try {
    const rows = await maintenance<{ datname: string }[]>`select datname from pg_database where datname ~ ${pattern}`;
    for (const { datname } of rows) await maintenance.unsafe(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
    return rows.map((row) => row.datname);
  } finally {
    await maintenance.end({ timeout: 2 });
  }
}

/**
 * Drops the stale worker databases, recreates the template from empty, and migrates it. Returns the template's
 * name. The migrating connection is closed before this returns: Postgres refuses to copy a template that has one.
 */
export async function prepareTemplateDatabase(options: { url?: string } = {}): Promise<string> {
  const baseUrl = options.url ?? process.env.FLYWHEEL_DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const template = templateDatabaseName(baseUrl);
  await dropWorkerDatabases({ url: baseUrl });
  const maintenance = maintenanceConnection(baseUrl);
  try {
    await maintenance.unsafe(`DROP DATABASE IF EXISTS "${template}" WITH (FORCE)`);
    await maintenance.unsafe(`CREATE DATABASE "${template}"`);
  } finally {
    await maintenance.end({ timeout: 2 });
  }
  const sql = postgres(withDatabase(baseUrl, template), { max: 1, onnotice: () => {} });
  try {
    await migrate(createDatabase(sql));
  } finally {
    await sql.end({ timeout: 5 });
  }
  return template;
}

/** Drops the template. The global setup calls it after the worker databases are gone. */
export async function dropTemplateDatabase(options: { url?: string } = {}): Promise<void> {
  const baseUrl = options.url ?? process.env.FLYWHEEL_DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const maintenance = maintenanceConnection(baseUrl);
  try {
    await maintenance.unsafe(`DROP DATABASE IF EXISTS "${templateDatabaseName(baseUrl)}" WITH (FORCE)`);
  } finally {
    await maintenance.end({ timeout: 2 });
  }
}

export async function createTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const baseUrl = options.url ?? process.env.FLYWHEEL_DATABASE_URL ?? DEFAULT_DATABASE_URL;
  if (options.fresh && options.suffix === undefined) {
    throw new Error("createTestDatabase({ fresh: true }) needs a suffix: a fresh database is dropped WITH (FORCE), which would disconnect every other suite sharing it");
  }
  if (options.dir !== undefined && !(options.fresh && options.suffix !== undefined)) {
    throw new Error("createTestDatabase({ dir }) needs fresh and a suffix: a database that exists is at the schema of today, so the old migrations would apply nothing");
  }
  // Under the server suite's global setup, each Vitest worker has a database of its own, copied from the template.
  // The files of one worker run one after another, so they share that database the way every file once shared one.
  const template = process.env[TEMPLATE_DATABASE_ENV];
  const poolId = process.env.VITEST_POOL_ID;
  const perWorker = options.suffix === undefined && template !== undefined && template !== "" && poolId !== undefined;
  const name = perWorker ? workerDatabaseName(baseUrl, poolId) : testDatabaseName(baseUrl, options.suffix);

  const maintenance = maintenanceConnection(baseUrl);
  try {
    if (options.fresh) await maintenance.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await createDatabaseIfMissing(maintenance, name, perWorker ? template : undefined);
  } finally {
    await maintenance.end({ timeout: 2 });
  }

  // Each pool names its sessions, so a test can count its own sessions in `pg_stat_activity` and no others.
  const sql = postgres(withDatabase(baseUrl, name), { max: 4, onnotice: () => {}, connection: { application_name: `flywheel-test-${process.pid}-${name}`.slice(0, 63) } });
  const db = createDatabase(sql);
  // A copy of the template is migrated already, and this finds nothing to apply. A suffixed database may be older.
  await migrate(db, options.dir === undefined ? {} : { dir: options.dir });

  // Null until the first reset finds out whether this role may switch off foreign-key checks.
  let canSkipForeignKeys: boolean | null = null;
  const t: TestDatabase = {
    db,
    sql,
    name,
    operatorId: "",
    async reset() {
      const tables = (
        await sql<{ table_name: string }[]>`
          select table_name from information_schema.tables
          where table_schema = 'flywheel' and table_type = 'BASE TABLE'`
      ).map((row) => `"flywheel"."${row.table_name.replace(/"/g, '""')}"`);
      if (tables.length > 0) {
        // A test writes to a few of the 158 tables. TRUNCATE gives every table and every one of its 429 indexes a
        // new file, and Postgres syncs each index file to disk. That took about half a second per test, and seven
        // workers doing it at once queued on the disk until tests timed out. So only the tables with rows are
        // emptied, with DELETE, which writes no new files. The schema has no sequences, so no identity to restart.
        const filled = (await sql.unsafe<{ name: string }[]>(tables.map((table) => `select '${table.replace(/'/g, "''")}' as name where exists (select 1 from ${table})`).join(" union all "))).map((row) => row.name);
        if (filled.length > 0 && canSkipForeignKeys !== false) {
          try {
            // `replica` switches off the foreign-key triggers, so the order of the deletes does not matter. Only
            // a superuser may set it. The compose Postgres and CI connect as one.
            await sql.begin(async (tx) => {
              await tx.unsafe("set local session_replication_role = replica");
              for (const table of filled) await tx.unsafe(`delete from ${table}`);
            });
            canSkipForeignKeys = true;
          } catch (error) {
            if (canSkipForeignKeys === true || pgCode(error) !== "42501") throw error;
            canSkipForeignKeys = false;
          }
        }
        if (filled.length > 0 && canSkipForeignKeys === false) await sql.unsafe(`TRUNCATE ${tables.join(", ")} CASCADE`);
      }
      if (options.dir !== undefined) return t.operatorId;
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
