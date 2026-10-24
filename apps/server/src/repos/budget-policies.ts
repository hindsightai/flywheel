import { and, asc, eq, or } from "drizzle-orm";
import { budgetPolicies, type Executor } from "@hindsight-os/db";
import type { BudgetPolicy, BudgetScopeKind, BudgetWindowKind, UnpricedUsagePolicy } from "@hindsight-os/shared";

export type PolicyRow = typeof budgetPolicies.$inferSelect;
export type NewPolicyRow = typeof budgetPolicies.$inferInsert;

/** The stored half of a `BudgetPolicy`. The service adds the window, the observed and held amounts, the state, and the scope's name. */
export type BudgetPolicyBase = Omit<BudgetPolicy, "scopeName" | "observedCents" | "heldCents" | "unpricedEventCount" | "windowStart" | "windowEnd" | "state" | "pausedForBudget">;

export const toBudgetPolicyBase = (row: PolicyRow): BudgetPolicyBase => ({
  id: row.id,
  companyId: row.companyId,
  scopeKind: row.scopeKind as BudgetScopeKind,
  scopeId: row.scopeId,
  windowKind: row.windowKind as BudgetWindowKind,
  amountCents: row.amountCents,
  reservationCents: row.reservationCents,
  warnPercent: row.warnPercent,
  hardStopEnabled: row.hardStopEnabled,
  unpricedUsagePolicy: row.unpricedUsagePolicy as UnpricedUsagePolicy,
  isActive: row.isActive,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** One policy per (company, scope, window): a second save edits the first, and the service passes `isActive: amountCents > 0`. */
export async function upsertPolicy(db: Executor, row: NewPolicyRow & { isActive: boolean }): Promise<PolicyRow> {
  const [upserted] = await db
    .insert(budgetPolicies)
    .values(row)
    .onConflictDoUpdate({
      target: [budgetPolicies.companyId, budgetPolicies.scopeKind, budgetPolicies.scopeId, budgetPolicies.windowKind],
      set: {
        amountCents: row.amountCents,
        reservationCents: row.reservationCents,
        warnPercent: row.warnPercent,
        hardStopEnabled: row.hardStopEnabled,
        unpricedUsagePolicy: row.unpricedUsagePolicy,
        isActive: row.isActive,
        updatedAt: new Date(),
      },
    })
    .returning();
  if (!upserted) throw new Error("upsert into budget_policies returned no row");
  return upserted;
}

/** The same row, written only where (company, scope, window) has none yet: null means one was already there and it was left as it was. */
export async function insertPolicyIfAbsent(db: Executor, row: NewPolicyRow & { isActive: boolean }): Promise<PolicyRow | null> {
  const [inserted] = await db
    .insert(budgetPolicies)
    .values(row)
    .onConflictDoNothing({ target: [budgetPolicies.companyId, budgetPolicies.scopeKind, budgetPolicies.scopeId, budgetPolicies.windowKind] })
    .returning();
  return inserted ?? null;
}

export async function findPolicy(db: Executor, companyId: string, id: string): Promise<PolicyRow | null> {
  const [row] = await db
    .select()
    .from(budgetPolicies)
    .where(and(eq(budgetPolicies.companyId, companyId), eq(budgetPolicies.id, id)))
    .limit(1);
  return row ?? null;
}

/** `asc(scopeKind)` is the enum's own order — company, project, agent — so a list reads outermost first. */
export async function listPolicies(db: Executor, companyId: string, scope: { scopeKind?: BudgetScopeKind | undefined; scopeId?: string | undefined }): Promise<PolicyRow[]> {
  const conditions = [eq(budgetPolicies.companyId, companyId)];
  if (scope.scopeKind) conditions.push(eq(budgetPolicies.scopeKind, scope.scopeKind));
  if (scope.scopeId) conditions.push(eq(budgetPolicies.scopeId, scope.scopeId));
  return db
    .select()
    .from(budgetPolicies)
    .where(and(...conditions))
    .orderBy(asc(budgetPolicies.scopeKind), asc(budgetPolicies.createdAt), asc(budgetPolicies.id));
}

/**
 * The active policies whose scope covers one run: the company, the run's project when it has one, and its agent.
 * `checkAdmission` and `hold` both read exactly this, so a reservation is never held against a policy admission
 * ignored. The company row needs no `scopeId` match — `companyId` has already narrowed it to one company.
 */
export async function listCovering(db: Executor, companyId: string, scope: { agentId: string; projectId: string | null }): Promise<PolicyRow[]> {
  const agentScope = and(eq(budgetPolicies.scopeKind, "agent"), eq(budgetPolicies.scopeId, scope.agentId));
  const covers = scope.projectId
    ? or(eq(budgetPolicies.scopeKind, "company"), and(eq(budgetPolicies.scopeKind, "project"), eq(budgetPolicies.scopeId, scope.projectId)), agentScope)
    : or(eq(budgetPolicies.scopeKind, "company"), agentScope);
  return db
    .select()
    .from(budgetPolicies)
    .where(and(eq(budgetPolicies.companyId, companyId), eq(budgetPolicies.isActive, true), covers))
    .orderBy(asc(budgetPolicies.scopeKind), asc(budgetPolicies.id));
}
