import { and, desc, eq, gte, isNotNull, type SQL } from "drizzle-orm";
import { agents, toolConnections, toolInvocations, type Executor } from "@hindsight-os/db";

export type ToolInvocationRow = typeof toolInvocations.$inferSelect;
export type NewToolInvocationRow = typeof toolInvocations.$inferInsert;

/** The connection's name beside the row, so the operator's list reads "Notion (team)" and not a uuid. */
export interface ToolInvocationView {
  row: ToolInvocationRow;
  connectionName: string | null;
  agentName: string | null;
}

/**
 * One row per attempted call, written before anything is decided and updated as the call moves. Every call gets
 * one, including a refused one: "the agent asked and was told no" is the part of the trail an operator needs most.
 */
export async function insertInvocation(tx: Executor, row: NewToolInvocationRow): Promise<ToolInvocationRow> {
  const [inserted] = await tx.insert(toolInvocations).values(row).returning();
  if (!inserted) throw new Error("insert into tool_invocations returned no row");
  return inserted;
}

export async function updateInvocation(tx: Executor, companyId: string, id: string, patch: Partial<NewToolInvocationRow>): Promise<ToolInvocationRow | null> {
  const [row] = await tx
    .update(toolInvocations)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(toolInvocations.companyId, companyId), eq(toolInvocations.id, id)))
    .returning();
  return row ?? null;
}

export interface InvocationFilter {
  connectionId?: string | undefined;
  agentId?: string | undefined;
  runId?: string | undefined;
  status?: string | undefined;
  limit?: number | undefined;
}

/** Newest first: the question a reader has about a call log is always "what just happened". */
export async function listInvocations(db: Executor, companyId: string, filter: InvocationFilter = {}): Promise<ToolInvocationView[]> {
  const where: SQL[] = [eq(toolInvocations.companyId, companyId)];
  if (filter.connectionId) where.push(eq(toolInvocations.connectionId, filter.connectionId));
  if (filter.agentId) where.push(eq(toolInvocations.agentId, filter.agentId));
  if (filter.runId) where.push(eq(toolInvocations.runId, filter.runId));
  if (filter.status) where.push(eq(toolInvocations.status, filter.status as ToolInvocationRow["status"]));
  const rows = await db
    .select({ row: toolInvocations, connectionName: toolConnections.name, agentName: agents.name })
    .from(toolInvocations)
    .leftJoin(toolConnections, eq(toolConnections.id, toolInvocations.connectionId))
    .leftJoin(agents, eq(agents.id, toolInvocations.agentId))
    .where(and(...where))
    .orderBy(desc(toolInvocations.createdAt))
    .limit(filter.limit ?? 100);
  return rows.map((r) => ({ row: r.row, connectionName: r.connectionName, agentName: r.agentName }));
}

export async function findInvocation(db: Executor, companyId: string, id: string): Promise<ToolInvocationView | null> {
  const [r] = await db
    .select({ row: toolInvocations, connectionName: toolConnections.name, agentName: agents.name })
    .from(toolInvocations)
    .leftJoin(toolConnections, eq(toolConnections.id, toolInvocations.connectionId))
    .leftJoin(agents, eq(agents.id, toolInvocations.agentId))
    .where(and(eq(toolInvocations.companyId, companyId), eq(toolInvocations.id, id)))
    .limit(1);
  return r ? { row: r.row, connectionName: r.connectionName, agentName: r.agentName } : null;
}

/** The evidence of this agent's succeeded calls since a time, newest first. The fact store reads it. */
export async function readingEvidenceSince(db: Executor, companyId: string, agentId: string, since: Date): Promise<Array<NonNullable<ToolInvocationRow["readingEvidence"]>>> {
  const rows = await db
    .select({ evidence: toolInvocations.readingEvidence })
    .from(toolInvocations)
    .where(and(eq(toolInvocations.companyId, companyId), eq(toolInvocations.agentId, agentId), eq(toolInvocations.status, "succeeded"), gte(toolInvocations.createdAt, since), isNotNull(toolInvocations.readingEvidence)))
    .orderBy(desc(toolInvocations.createdAt))
    .limit(50);
  return rows.flatMap((row) => (row.evidence ? [row.evidence] : []));
}
