import postgres from "postgres";
import type { ProbeResult } from "@hindsight-os/shared";
import { describeError } from "@hindsight-os/shared";

export interface Db {
  sql: postgres.Sql;
  ping(): Promise<ProbeResult>;
  close(): Promise<void>;
}

export interface DbOptions {
  maxConnections?: number;
  /** Seconds allowed for TCP connect and auth (postgres.js connect_timeout). */
  connectTimeoutSeconds?: number;
  /** Upper bound for a ping round trip once connected, so a stuck database degrades health instead of hanging it. */
  pingTimeoutMs?: number;
}

export function createDb(url: string, options: DbOptions = {}): Db {
  const pingTimeoutMs = options.pingTimeoutMs ?? 2000;
  const sql = postgres(url, {
    max: options.maxConnections ?? 10,
    connect_timeout: options.connectTimeoutSeconds ?? 5,
    onnotice: () => {},
  });
  return {
    sql,
    async ping() {
      const started = performance.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Postgres ping timed out after ${pingTimeoutMs}ms`)), pingTimeoutMs);
      });
      try {
        await Promise.race([sql`select 1`, timeout]);
        return { ok: true, latencyMs: Math.round(performance.now() - started) };
      } catch (err) {
        // A refused localhost connection surfaces as an AggregateError with an empty message;
        // describeError walks it so the operator sees host, port, and code.
        const error = describeError(err) || "Postgres connection failed";
        return { ok: false, latencyMs: Math.round(performance.now() - started), error };
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      await sql.end({ timeout: 2 });
    },
  };
}
