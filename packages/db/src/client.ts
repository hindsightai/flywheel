import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type postgres from "postgres";
import * as schema from "./schema";

/** Drizzle over the postgres.js client the server already owns; `createDb` keeps using the same `sql` for pings. */
export type Database = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** Repositories accept either, so a service can compose them inside one transaction. */
export type Executor = Database | Tx;

export function createDatabase(sql: postgres.Sql): Database {
  return drizzle(sql, { schema });
}
