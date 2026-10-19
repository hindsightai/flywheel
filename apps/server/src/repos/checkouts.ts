import { eq } from "drizzle-orm";
import { taskCheckouts, type Executor } from "@hindsight-os/db";
import type { TaskCheckout } from "@hindsight-os/shared";

export type CheckoutRow = typeof taskCheckouts.$inferSelect;

export function toTaskCheckout(row: CheckoutRow): TaskCheckout {
  return { taskId: row.taskId, agentId: row.agentId, runId: row.runId, checkedOutAt: row.checkedOutAt.toISOString(), forced: row.forced };
}

/** The table exists since Task 1; the service around it (checkout, release, force-release) is Task 7. */
export async function findCheckout(db: Executor, taskId: string): Promise<CheckoutRow | null> {
  const [row] = await db.select().from(taskCheckouts).where(eq(taskCheckouts.taskId, taskId)).limit(1);
  return row ?? null;
}
