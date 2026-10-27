import { and, asc, eq } from "drizzle-orm";
import { budgetIncidents, type Executor } from "@hindsight-os/db";
import type { BudgetIncident, BudgetScopeKind, BudgetWindowKind } from "@hindsight-os/shared";

export type IncidentRow = typeof budgetIncidents.$inferSelect;
export type NewIncidentRow = typeof budgetIncidents.$inferInsert;

/** The stored half of a `BudgetIncident`; the service adds the scope's name and the amount it proposes. */
export type BudgetIncidentBase = Omit<BudgetIncident, "scopeName" | "suggestedAmountCents">;

export const toBudgetIncidentBase = (row: IncidentRow): BudgetIncidentBase => ({
  id: row.id,
  companyId: row.companyId,
  policyId: row.policyId,
  scopeKind: row.scopeKind as BudgetScopeKind,
  scopeId: row.scopeId,
  windowKind: row.windowKind as BudgetWindowKind,
  windowStart: row.windowStart.toISOString(),
  windowEnd: row.windowEnd.toISOString(),
  thresholdKind: row.thresholdKind as "warn" | "hard",
  amountLimitCents: row.amountLimitCents,
  /** `numeric(20, 6)` reads back as a string (Library facts). */
  amountObservedCents: Number(row.amountObservedCents),
  status: row.status as BudgetIncident["status"],
  resolution: row.resolution as BudgetIncident["resolution"],
  resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  createdAt: row.createdAt.toISOString(),
});

/** `onConflictDoNothing` against `budget_incidents_open_unique`: one open incident per policy, window, and threshold, however often a run finishes. */
export async function openIncident(db: Executor, row: NewIncidentRow): Promise<IncidentRow | null> {
  const [inserted] = await db.insert(budgetIncidents).values(row).onConflictDoNothing().returning();
  return inserted ?? null;
}

export async function findIncident(db: Executor, companyId: string, id: string): Promise<IncidentRow | null> {
  const [row] = await db
    .select()
    .from(budgetIncidents)
    .where(and(eq(budgetIncidents.companyId, companyId), eq(budgetIncidents.id, id)))
    .limit(1);
  return row ?? null;
}

/**
 * Oldest first, so the inbox's age order and this list agree. The scope narrows it the same way `listPolicies` is
 * narrowed: a caller asking about one agent is asking about that agent's incidents, and handing it another agent's
 * hard stop would put a question about someone else under this one's budget.
 */
export async function listOpenIncidents(db: Executor, companyId: string, scope: { scopeKind?: BudgetScopeKind | undefined; scopeId?: string | undefined } = {}): Promise<IncidentRow[]> {
  const conditions = [eq(budgetIncidents.companyId, companyId), eq(budgetIncidents.status, "open")];
  if (scope.scopeKind) conditions.push(eq(budgetIncidents.scopeKind, scope.scopeKind));
  if (scope.scopeId) conditions.push(eq(budgetIncidents.scopeId, scope.scopeId));
  return db
    .select()
    .from(budgetIncidents)
    .where(and(...conditions))
    .orderBy(asc(budgetIncidents.createdAt), asc(budgetIncidents.id));
}

/**
 * One policy's open hard incidents, closed because the limit now allows the work.
 *
 * The incident is the question the inbox asks, and `provider` reads it to tell a task why it stopped. An
 * incident left open after a resume restates `budget_hard_stop` on every covering task at the next recompute.
 * Returns the rows it closed, so the caller can say how many.
 */
export async function resolveOpenHardIncidentsForPolicy(db: Executor, policyId: string): Promise<IncidentRow[]> {
  return db
    .update(budgetIncidents)
    .set({ status: "resolved", resolution: "raise_budget_and_resume", resolvedAt: new Date() })
    .where(and(eq(budgetIncidents.policyId, policyId), eq(budgetIncidents.status, "open"), eq(budgetIncidents.thresholdKind, "hard")))
    .returning();
}

/**
 * One policy's open warn incidents, withdrawn because the spend no longer passes the warn percent.
 *
 * A warning is a question nobody has to answer, so `resolution` stays null and the status is `dismissed`: the
 * record says the question ended without an answer. `resolved` is the operator's own word, and the two
 * `resolution` values both name a choice the operator made. The spend fell on its own here.
 *
 * Narrowed by policy and not by window: a warning from an earlier window counts the same, and the current
 * window's number is the one the policy now reads.
 */
export async function withdrawOpenWarnIncidentsForPolicy(db: Executor, policyId: string): Promise<IncidentRow[]> {
  return db
    .update(budgetIncidents)
    .set({ status: "dismissed", resolution: null, resolvedAt: new Date() })
    .where(and(eq(budgetIncidents.policyId, policyId), eq(budgetIncidents.status, "open"), eq(budgetIncidents.thresholdKind, "warn")))
    .returning();
}

/**
 * The operator answered the one question; the row is the record of which answer.
 *
 * A dismissed warning carries no resolution. The operator decided nothing about the budget, and the two
 * `resolution` values name decisions: keep the pause, or raise the limit.
 */
export async function resolveIncident(db: Executor, id: string, action: "keep_paused" | "dismiss_warning" | "raise_budget_and_resume"): Promise<IncidentRow> {
  const answer = action === "dismiss_warning" ? { status: "dismissed" as const, resolution: null } : { status: "resolved" as const, resolution: action };
  const [row] = await db
    .update(budgetIncidents)
    .set({ ...answer, resolvedAt: new Date() })
    .where(eq(budgetIncidents.id, id))
    .returning();
  if (!row) throw new Error("update of budget_incidents returned no row");
  return row;
}
