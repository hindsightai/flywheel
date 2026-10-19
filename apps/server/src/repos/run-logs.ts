import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { runLogs, runs, type Executor } from "@hindsight-os/db";

export type RunLogRow = typeof runLogs.$inferSelect;
export const MAX_LOG_CHUNK_BYTES = 64 * 1024; // Paperclip run-log.ts:4

export async function nextLogPosition(db: Executor, runId: string): Promise<{ seq: number; offset: number }> {
  const [last] = await db.select({ seq: runLogs.seq, end: sql<number>`${runLogs.byteOffset} + ${runLogs.byteLength}` }).from(runLogs).where(eq(runLogs.runId, runId)).orderBy(desc(runLogs.seq)).limit(1);
  return last ? { seq: last.seq + 1, offset: Number(last.end) } : { seq: 1, offset: 0 };
}

export async function insertLogChunk(db: Executor, row: typeof runLogs.$inferInsert): Promise<void> {
  await db.insert(runLogs).values(row);
  await db.update(runs).set({ logBytes: sql`${runs.logBytes} + ${row.byteLength}`, lastOutputAt: new Date() }).where(eq(runs.id, row.runId));
}

/** Chunks overlapping [offset, offset + limit): those whose end is past `offset`, in order, until the window is covered. */
export async function listChunksFrom(db: Executor, runId: string, offset: number, limit: number): Promise<RunLogRow[]> {
  return db
    .select()
    .from(runLogs)
    .where(and(eq(runLogs.runId, runId), gt(sql`${runLogs.byteOffset} + ${runLogs.byteLength}`, offset)))
    .orderBy(asc(runLogs.byteOffset))
    .limit(Math.ceil(limit / MAX_LOG_CHUNK_BYTES) + 2);
}

export async function listAllChunks(db: Executor, runId: string): Promise<RunLogRow[]> {
  return db.select().from(runLogs).where(eq(runLogs.runId, runId)).orderBy(asc(runLogs.seq));
}
