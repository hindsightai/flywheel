import postgres from "postgres";

export type PingResult = { ok: true; latencyMs: number } | { ok: false; latencyMs: number; error: string };

export interface Db {
  sql: postgres.Sql;
  ping(): Promise<PingResult>;
  close(): Promise<void>;
}

export function createDb(url: string, options: { connectTimeoutSeconds?: number } = {}): Db {
  const sql = postgres(url, {
    max: 10,
    connect_timeout: options.connectTimeoutSeconds ?? 5,
    onnotice: () => {},
  });
  return {
    sql,
    async ping() {
      const started = performance.now();
      try {
        await sql`select 1`;
        return { ok: true, latencyMs: Math.round(performance.now() - started) };
      } catch (err) {
        // On Node 22 a refused localhost connection surfaces as an AggregateError with an
        // empty message and only `code`; the health schema requires a non-empty error string.
        const e = err as Error & { code?: string };
        const error = e.message || e.code || "Postgres connection failed";
        return { ok: false, latencyMs: Math.round(performance.now() - started), error };
      }
    },
    async close() {
      await sql.end({ timeout: 2 });
    },
  };
}
