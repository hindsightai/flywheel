import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { toolPolicies, type Executor } from "@hindsight-os/db";
import type { ToolPolicyInput, ToolPolicyType, ToolSelector } from "@hindsight-os/shared";

export type ToolPolicyRow = typeof toolPolicies.$inferSelect;
export type NewToolPolicyRow = typeof toolPolicies.$inferInsert;

export async function insertPolicy(tx: Executor, row: NewToolPolicyRow): Promise<ToolPolicyRow> {
  const [inserted] = await tx.insert(toolPolicies).values(row).returning();
  if (!inserted) throw new Error("insert into tool_policies returned no row");
  return inserted;
}

/**
 * The rulebook in the order it is read. `priority` is unique per company (the service places every new policy at a
 * free rank and `setPriorities` renumbers from zero), so the extra keys are a tiebreak that should never fire —
 * they are here so that if one ever did, the list a person reads and the order the decision walks still agree.
 */
export async function listPolicies(db: Executor, companyId: string, filter: { policyType?: ToolPolicyType | undefined } = {}): Promise<ToolPolicyRow[]> {
  const where = [eq(toolPolicies.companyId, companyId)];
  if (filter.policyType) where.push(eq(toolPolicies.policyType, filter.policyType));
  return db
    .select()
    .from(toolPolicies)
    .where(and(...where))
    .orderBy(asc(toolPolicies.priority), asc(toolPolicies.createdAt), asc(toolPolicies.id));
}

export async function findPolicy(db: Executor, companyId: string, id: string): Promise<ToolPolicyRow | null> {
  const [row] = await db
    .select()
    .from(toolPolicies)
    .where(and(eq(toolPolicies.companyId, companyId), eq(toolPolicies.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findPolicyByName(db: Executor, companyId: string, name: string): Promise<ToolPolicyRow | null> {
  const [row] = await db
    .select()
    .from(toolPolicies)
    .where(and(eq(toolPolicies.companyId, companyId), eq(toolPolicies.name, name)))
    .limit(1);
  return row ?? null;
}

/** Every name and every rank already in use, so the service can place a new policy without a query per candidate. */
export async function takenNamesAndPriorities(db: Executor, companyId: string): Promise<{ names: string[]; priorities: number[] }> {
  const rows = await db.select({ name: toolPolicies.name, priority: toolPolicies.priority }).from(toolPolicies).where(eq(toolPolicies.companyId, companyId));
  return { names: rows.map((r) => r.name), priorities: rows.map((r) => r.priority) };
}

export async function updatePolicy(tx: Executor, companyId: string, id: string, patch: Partial<NewToolPolicyRow>): Promise<ToolPolicyRow | null> {
  const [row] = await tx
    .update(toolPolicies)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(toolPolicies.companyId, companyId), eq(toolPolicies.id, id)))
    .returning();
  return row ?? null;
}

export async function deletePolicy(tx: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await tx
    .delete(toolPolicies)
    .where(and(eq(toolPolicies.companyId, companyId), eq(toolPolicies.id, id)))
    .returning({ id: toolPolicies.id });
  return rows.length > 0;
}

/**
 * The whole order, written at once: `priority = index` for the list given, in one statement, so there is no moment
 * at which two policies share a rank and no way for half an order to land. The service has already checked that
 * `ids` is a permutation of every policy in the company.
 */
export async function setPriorities(tx: Executor, companyId: string, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const ranks = sql.join(
    ids.map((id, index) => sql`when ${toolPolicies.id} = ${id}::uuid then ${index}`),
    sql` `,
  );
  const rows = await tx
    .update(toolPolicies)
    .set({ priority: sql`case ${ranks} else ${toolPolicies.priority} end`, updatedAt: new Date() })
    .where(and(eq(toolPolicies.companyId, companyId), inArray(toolPolicies.id, [...ids])))
    .returning({ id: toolPolicies.id });
  return rows.length;
}

/**
 * The one read of the enabled rulebook. `decideToolAccess` takes exactly this shape, and both callers — the
 * policy layer's own decision and the profile layer's `effectiveTools` — come through here, so the list of tools an
 * agent is shown cannot be computed from a different set of rules than the call is decided on.
 */
export async function listEnabledPolicyInputs(db: Executor, companyId: string): Promise<ToolPolicyInput[]> {
  const rows = await db
    .select()
    .from(toolPolicies)
    .where(and(eq(toolPolicies.companyId, companyId), eq(toolPolicies.enabled, true)))
    .orderBy(asc(toolPolicies.priority), asc(toolPolicies.createdAt), asc(toolPolicies.id));
  return rows.map(asPolicyInput);
}

export function asPolicyInput(row: ToolPolicyRow): ToolPolicyInput {
  return {
    id: row.id,
    type: row.policyType as ToolPolicyType,
    priority: row.priority,
    enabled: row.enabled,
    selector: row.selector as ToolSelector,
    config: row.config,
  };
}
