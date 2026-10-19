import { desc, eq } from "drizzle-orm";
import { runWatchdogDecisions, type Executor } from "@hindsight-os/db";
import type { WatchdogDecision } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type DecisionRow = typeof runWatchdogDecisions.$inferSelect;

export function toWatchdogDecision(row: DecisionRow): WatchdogDecision {
  return { id: row.id, runId: row.runId, decision: row.decision, snoozedUntil: row.snoozedUntil ? row.snoozedUntil.toISOString() : null, note: row.note, decidedBy: toActor(row.decidedByKind, row.decidedById), createdAt: row.createdAt.toISOString() };
}

export async function insertDecision(db: Executor, row: typeof runWatchdogDecisions.$inferInsert): Promise<DecisionRow> {
  const [inserted] = await db.insert(runWatchdogDecisions).values(row).returning();
  if (!inserted) throw new Error("insert into run_watchdog_decisions returned no row");
  return inserted;
}

/** Newest first: the run page shows the latest decision on top. */
export async function listDecisions(db: Executor, runId: string): Promise<DecisionRow[]> {
  return db.select().from(runWatchdogDecisions).where(eq(runWatchdogDecisions.runId, runId)).orderBy(desc(runWatchdogDecisions.createdAt), desc(runWatchdogDecisions.id));
}
