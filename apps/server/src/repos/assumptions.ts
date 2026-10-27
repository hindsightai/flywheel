import { and, desc, eq, sql } from "drizzle-orm";
import { assumptions, type Executor } from "@hindsight-os/db";
import type { Assumption, AssumptionStatus } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type AssumptionRow = typeof assumptions.$inferSelect;
export type NewAssumptionRow = typeof assumptions.$inferInsert;

export function toAssumption(row: AssumptionRow): Assumption {
  return {
    id: row.id,
    companyId: row.companyId,
    statement: row.statement,
    testTaskId: row.testTaskId,
    status: row.status,
    resolvedByFindingId: row.resolvedByFindingId,
    raisedBy: toActor(row.raisedByKind, row.raisedById),
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

/** Newest first, the same way findings read. */
export async function listAssumptions(db: Executor, companyId: string): Promise<AssumptionRow[]> {
  return db.select().from(assumptions).where(eq(assumptions.companyId, companyId)).orderBy(desc(assumptions.createdAt), desc(assumptions.id));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findAssumption(db: Executor, companyId: string, id: string): Promise<AssumptionRow | null> {
  const [row] = await db.select().from(assumptions).where(and(eq(assumptions.companyId, companyId), eq(assumptions.id, id))).limit(1);
  return row ?? null;
}

export async function insertAssumption(db: Executor, row: NewAssumptionRow): Promise<AssumptionRow> {
  const [inserted] = await db.insert(assumptions).values(row).returning();
  if (!inserted) throw new Error("insert into assumptions returned no row");
  return inserted;
}

/**
 * Settle an assumption that is still open, and only one that is.
 *
 * The `status = 'open'` predicate is the race guard: two resolutions arriving together cannot both write, and the
 * second gets no row back — which is how the service tells "already settled" from "no such assumption" without
 * holding a lock across an await.
 */
export async function resolveOpenAssumption(
  db: Executor,
  companyId: string,
  id: string,
  resolution: { status: Exclude<AssumptionStatus, "open">; resolvedByFindingId: string | null },
): Promise<AssumptionRow | null> {
  const [row] = await db
    .update(assumptions)
    .set({ status: resolution.status, resolvedByFindingId: resolution.resolvedByFindingId, resolvedAt: sql`now()` })
    .where(and(eq(assumptions.companyId, companyId), eq(assumptions.id, id), eq(assumptions.status, "open")))
    .returning();
  return row ?? null;
}

/**
 * P11c D3: give an open guess the work that settles it.
 *
 * Only an open one. A settled guess needs no test, and the route already refuses one on a plan; this predicate is
 * the race guard for a guess settled between the proposal and the approval.
 */
export async function setAssumptionTestTask(db: Executor, companyId: string, id: string, taskId: string): Promise<AssumptionRow | null> {
  const [row] = await db
    .update(assumptions)
    .set({ testTaskId: taskId })
    .where(and(eq(assumptions.companyId, companyId), eq(assumptions.id, id), eq(assumptions.status, "open")))
    .returning();
  return row ?? null;
}
