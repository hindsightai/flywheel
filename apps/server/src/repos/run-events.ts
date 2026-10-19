import { and, asc, eq, gt, sql } from "drizzle-orm";
import { runEvents, runs, type Executor } from "@hindsight-os/db";
import type { RunEvent, RunEventKind } from "@hindsight-os/shared";

export type RunEventRow = typeof runEvents.$inferSelect;

export function toRunEvent(row: RunEventRow): RunEvent {
  return { id: row.id, runId: row.runId, seq: row.seq, kind: row.kind, data: row.data, createdAt: row.createdAt.toISOString() };
}

/** Allocates the next seq with one UPDATE on the run row (Paperclip's next_event_seq CTE, heartbeat-run-events.ts:71-94). */
export async function insertRunEvent(db: Executor, id: string, companyId: string, runId: string, kind: RunEventKind, data: Record<string, unknown>): Promise<RunEventRow> {
  const [seqRow] = await db
    .update(runs)
    .set({ nextEventSeq: sql`${runs.nextEventSeq} + 1` })
    .where(eq(runs.id, runId))
    .returning({ seq: runs.nextEventSeq });
  if (!seqRow) throw new Error(`run ${runId} not found`);
  const [row] = await db.insert(runEvents).values({ id, companyId, runId, seq: seqRow.seq - 1, kind, data }).returning();
  if (!row) throw new Error("insert into run_events returned no row");
  return row;
}

export async function listRunEvents(db: Executor, runId: string, after: number, limit: number): Promise<RunEventRow[]> {
  return db.select().from(runEvents).where(and(eq(runEvents.runId, runId), gt(runEvents.seq, after))).orderBy(asc(runEvents.seq)).limit(limit);
}
