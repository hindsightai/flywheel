import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { budgetReservations, runs, type Executor } from "@hindsight-os/db";

export type ReservationRow = typeof budgetReservations.$inferSelect;

/** `onConflictDoNothing` on (policy, run): a retried claim transaction never holds the same budget twice. */
export async function insertReservation(db: Executor, row: typeof budgetReservations.$inferInsert): Promise<void> {
  await db.insert(budgetReservations).values(row).onConflictDoNothing({ target: [budgetReservations.policyId, budgetReservations.runId] });
}

/** What one policy is holding right now. `amount_cents` is an `integer` column, so the sum casts to a number, unlike the `numeric` ledger. */
export async function sumHeld(db: Executor, policyId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${budgetReservations.amountCents}), 0)::int` })
    .from(budgetReservations)
    .where(and(eq(budgetReservations.policyId, policyId), eq(budgetReservations.state, "held")));
  return row?.total ?? 0;
}

/** The run finished and its actual is in the ledger: the hold becomes a settlement. Only `held` rows move, so a replay is a no-op. */
export async function settleForRun(db: Executor, runId: string): Promise<number> {
  const rows = await db
    .update(budgetReservations)
    .set({ state: "settled", settledAt: new Date() })
    .where(and(eq(budgetReservations.runId, runId), eq(budgetReservations.state, "held")))
    .returning({ id: budgetReservations.id });
  return rows.length;
}

/** The supervisor's drain (Task 9): a hold whose run is terminal and which was never settled, because the process died between the two. */
export async function releaseForRun(db: Executor, runId: string): Promise<number> {
  const rows = await db
    .update(budgetReservations)
    .set({ state: "released", settledAt: new Date() })
    .where(and(eq(budgetReservations.runId, runId), eq(budgetReservations.state, "held")))
    .returning({ id: budgetReservations.id });
  return rows.length;
}

/** Held rows whose run is already terminal, oldest first. `scheduled_retry` is not terminal: that run will spend the hold. */
export async function listHeldForTerminalRuns(db: Executor, limit: number): Promise<{ runId: string; policyId: string; companyId: string }[]> {
  return db
    .select({ runId: budgetReservations.runId, policyId: budgetReservations.policyId, companyId: budgetReservations.companyId })
    .from(budgetReservations)
    .innerJoin(runs, eq(runs.id, budgetReservations.runId))
    .where(and(eq(budgetReservations.state, "held"), inArray(runs.status, ["completed", "failed", "cancelled"])))
    .orderBy(asc(budgetReservations.createdAt))
    .limit(limit);
}
