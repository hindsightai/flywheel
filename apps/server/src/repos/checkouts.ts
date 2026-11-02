import { and, eq, inArray } from "drizzle-orm";
import { taskCheckouts, tasks, type Executor } from "@hindsight-os/db";
import type { TaskCheckout } from "@hindsight-os/shared";
import { findRunById } from "./runs";

export type CheckoutRow = typeof taskCheckouts.$inferSelect;
export const toTaskCheckout = (row: CheckoutRow): TaskCheckout => ({ taskId: row.taskId, agentId: row.agentId, runId: row.runId, checkedOutAt: row.checkedOutAt.toISOString(), forced: row.forced });

export async function findCheckout(db: Executor, taskId: string): Promise<CheckoutRow | null> {
  const [row] = await db.select().from(taskCheckouts).where(eq(taskCheckouts.taskId, taskId)).limit(1);
  return row ?? null;
}
/**
 * Run seven, fault N1: a checkout whose run has ended holds nothing.
 *
 * The row outlives its run. `checkout` already took such a row as stale, and admission did not, so the next stage
 * owner's wake was refused until a timer run called checkout. Both now ask this one question.
 */
export async function isStaleCheckout(db: Executor, row: CheckoutRow): Promise<boolean> {
  if (!row.runId) return true;
  const run = await findRunById(db, row.runId);
  return !run || (run.status !== "queued" && run.status !== "running");
}

/** The checkout on the task, or null when there is none or its run has ended. */
export async function findLiveCheckout(db: Executor, taskId: string): Promise<CheckoutRow | null> {
  const row = await findCheckout(db, taskId);
  return row && !(await isStaleCheckout(db, row)) ? row : null;
}
export async function lockCheckout(tx: Executor, taskId: string): Promise<CheckoutRow | null> {
  const [row] = await tx.select().from(taskCheckouts).where(eq(taskCheckouts.taskId, taskId)).for("update");
  return row ?? null;
}
/** INSERT … ON CONFLICT DO NOTHING on the task id: the primary key is the lock. */
export async function tryInsertCheckout(tx: Executor, row: typeof taskCheckouts.$inferInsert): Promise<CheckoutRow | null> {
  const [inserted] = await tx.insert(taskCheckouts).values(row).onConflictDoNothing().returning();
  return inserted ?? null;
}
export async function deleteCheckout(tx: Executor, taskId: string): Promise<CheckoutRow | null> {
  const [row] = await tx.delete(taskCheckouts).where(eq(taskCheckouts.taskId, taskId)).returning();
  return row ?? null;
}
export async function listCheckoutsForRun(db: Executor, runId: string): Promise<CheckoutRow[]> {
  return db.select().from(taskCheckouts).where(eq(taskCheckouts.runId, runId));
}
/** The same agent checking out again from a later run: the lock follows the live run. */
export async function updateCheckoutRun(tx: Executor, taskId: string, runId: string): Promise<CheckoutRow | null> {
  const [row] = await tx.update(taskCheckouts).set({ runId }).where(eq(taskCheckouts.taskId, taskId)).returning();
  return row ?? null;
}

/**
 * What each of these agents is holding right now, by agent.
 *
 * The people page listed name, role, harness and idle time, and could not answer "who is on what", which is
 * the question it exists to answer. The checkout table is keyed by task, so reading it per agent needed its
 * own query rather than one per row.
 */
export async function listCheckoutsForAgents(db: Executor, companyId: string, agentIds: readonly string[]): Promise<{ agentId: string; taskId: string; identifier: string; title: string }[]> {
  if (agentIds.length === 0) return [];
  return db
    .select({ agentId: taskCheckouts.agentId, taskId: taskCheckouts.taskId, identifier: tasks.identifier, title: tasks.title })
    .from(taskCheckouts)
    .innerJoin(tasks, eq(tasks.id, taskCheckouts.taskId))
    .where(and(eq(taskCheckouts.companyId, companyId), inArray(taskCheckouts.agentId, [...agentIds])));
}
