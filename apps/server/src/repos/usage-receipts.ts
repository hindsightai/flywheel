import { and, eq, sql } from "drizzle-orm";
import { runUsageReceipts, type Executor } from "@hindsight-os/db";

/** The next sequence for the run; receipts are numbered from one so a gap means a lost usage event. */
export async function nextSequence(db: Executor, runId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`coalesce(max(${runUsageReceipts.sequence}), 0)` }).from(runUsageReceipts).where(eq(runUsageReceipts.runId, runId));
  return (row?.n ?? 0) + 1;
}

/** One row per usage event the adapter reported, kept verbatim: the ledger is derived, the receipt is evidence. */
export async function insertReceipt(db: Executor, row: typeof runUsageReceipts.$inferInsert): Promise<void> {
  await db.insert(runUsageReceipts).values(row).onConflictDoNothing({ target: [runUsageReceipts.runId, runUsageReceipts.sequence] });
}

export async function markComplete(db: Executor, companyId: string, runId: string): Promise<void> {
  await db.update(runUsageReceipts).set({ complete: true }).where(and(eq(runUsageReceipts.companyId, companyId), eq(runUsageReceipts.runId, runId)));
}
