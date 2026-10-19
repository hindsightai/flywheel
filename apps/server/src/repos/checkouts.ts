import { eq } from "drizzle-orm";
import { taskCheckouts, type Executor } from "@hindsight-os/db";
import type { TaskCheckout } from "@hindsight-os/shared";

export type CheckoutRow = typeof taskCheckouts.$inferSelect;
export const toTaskCheckout = (row: CheckoutRow): TaskCheckout => ({ taskId: row.taskId, agentId: row.agentId, runId: row.runId, checkedOutAt: row.checkedOutAt.toISOString(), forced: row.forced });

export async function findCheckout(db: Executor, taskId: string): Promise<CheckoutRow | null> {
  const [row] = await db.select().from(taskCheckouts).where(eq(taskCheckouts.taskId, taskId)).limit(1);
  return row ?? null;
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
