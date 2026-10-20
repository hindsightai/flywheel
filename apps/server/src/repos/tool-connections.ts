import { and, asc, count, eq, inArray, type SQL } from "drizzle-orm";
import { connectionGrantDelegations, connectionGrants, toolApplications, toolCatalogEntries, toolConnections, type Executor } from "@hindsight-os/db";

export type ToolConnectionRow = typeof toolConnections.$inferSelect;
export type NewToolConnectionRow = typeof toolConnections.$inferInsert;
export type ConnectionGrantRow = typeof connectionGrants.$inferSelect;
export type NewConnectionGrantRow = typeof connectionGrants.$inferInsert;
export type ConnectionGrantDelegationRow = typeof connectionGrantDelegations.$inferSelect;

/** A connection as every read of it answers: the row, its application's key, and how many tools it is offering. */
export interface ToolConnectionView {
  row: ToolConnectionRow;
  applicationKey: string;
  toolCount: number;
}

const columns = {
  row: toolConnections,
  applicationKey: toolApplications.key,
};

export async function insertConnection(tx: Executor, row: NewToolConnectionRow): Promise<ToolConnectionRow> {
  const [inserted] = await tx.insert(toolConnections).values(row).returning();
  if (!inserted) throw new Error("insert into tool_connections returned no row");
  return inserted;
}

/** Active tools per connection, in one query, so a list of connections is two round trips and not one per row. */
async function toolCounts(db: Executor, companyId: string, connectionIds: readonly string[]): Promise<Map<string, number>> {
  if (connectionIds.length === 0) return new Map();
  const rows = await db
    .select({ connectionId: toolCatalogEntries.connectionId, n: count() })
    .from(toolCatalogEntries)
    .where(and(eq(toolCatalogEntries.companyId, companyId), inArray(toolCatalogEntries.connectionId, [...connectionIds]), eq(toolCatalogEntries.status, "active")))
    .groupBy(toolCatalogEntries.connectionId);
  return new Map(rows.map((r) => [r.connectionId, Number(r.n)]));
}

export async function listConnections(db: Executor, companyId: string, filter: { applicationId?: string | undefined; enabled?: boolean | undefined } = {}): Promise<ToolConnectionView[]> {
  const where: SQL[] = [eq(toolConnections.companyId, companyId)];
  if (filter.applicationId) where.push(eq(toolConnections.applicationId, filter.applicationId));
  if (filter.enabled !== undefined) where.push(eq(toolConnections.enabled, filter.enabled));
  const rows = await db
    .select(columns)
    .from(toolConnections)
    .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(...where))
    .orderBy(asc(toolConnections.name));
  const counts = await toolCounts(
    db,
    companyId,
    rows.map((r) => r.row.id),
  );
  return rows.map((r) => ({ row: r.row, applicationKey: r.applicationKey, toolCount: counts.get(r.row.id) ?? 0 }));
}

export async function findConnection(db: Executor, companyId: string, id: string): Promise<ToolConnectionView | null> {
  const [row] = await db
    .select(columns)
    .from(toolConnections)
    .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, id)))
    .limit(1);
  if (!row) return null;
  const counts = await toolCounts(db, companyId, [row.row.id]);
  return { row: row.row, applicationKey: row.applicationKey, toolCount: counts.get(row.row.id) ?? 0 };
}

export async function findConnectionByName(db: Executor, companyId: string, name: string): Promise<ToolConnectionRow | null> {
  const [row] = await db
    .select()
    .from(toolConnections)
    .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.name, name)))
    .limit(1);
  return row ?? null;
}

export async function countConnectionsForApplication(db: Executor, companyId: string, applicationId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(toolConnections)
    .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.applicationId, applicationId)));
  return Number(row?.n ?? 0);
}

export async function updateConnection(tx: Executor, companyId: string, id: string, patch: Partial<NewToolConnectionRow>): Promise<ToolConnectionRow | null> {
  const [row] = await tx
    .update(toolConnections)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteConnection(tx: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await tx
    .delete(toolConnections)
    .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, id)))
    .returning({ id: toolConnections.id });
  return rows.length > 0;
}

// ---- Grants and their one delegation ----

export async function insertGrant(tx: Executor, row: NewConnectionGrantRow): Promise<ConnectionGrantRow> {
  const [inserted] = await tx.insert(connectionGrants).values(row).returning();
  if (!inserted) throw new Error("insert into connection_grants returned no row");
  return inserted;
}

export async function listGrants(db: Executor, companyId: string, connectionId: string): Promise<ConnectionGrantRow[]> {
  return db
    .select()
    .from(connectionGrants)
    .where(and(eq(connectionGrants.companyId, companyId), eq(connectionGrants.connectionId, connectionId), eq(connectionGrants.status, "active")))
    .orderBy(asc(connectionGrants.createdAt));
}

export async function findGrant(db: Executor, companyId: string, connectionId: string, id: string): Promise<ConnectionGrantRow | null> {
  const [row] = await db
    .select()
    .from(connectionGrants)
    .where(and(eq(connectionGrants.companyId, companyId), eq(connectionGrants.connectionId, connectionId), eq(connectionGrants.id, id)))
    .limit(1);
  return row ?? null;
}

/** The 409 guard: one grant per agent per connection, and one organization grant per connection. */
export async function findGrantFor(db: Executor, companyId: string, connectionId: string, agentId: string | null): Promise<ConnectionGrantRow | null> {
  const rows = await db
    .select()
    .from(connectionGrants)
    .where(and(eq(connectionGrants.companyId, companyId), eq(connectionGrants.connectionId, connectionId)));
  return rows.find((r) => r.agentId === agentId) ?? null;
}

/**
 * A revoke is a delete, not a status flip. `connection_grants_connection_agent_uq` is not partial, so a revoked
 * row would stand in the way of granting the same agent again; the trail lives in `tool_access_audit_events`,
 * where the rest of the story already is. The delegations go with it through the foreign key's cascade.
 */
export async function deleteGrant(tx: Executor, companyId: string, connectionId: string, id: string): Promise<boolean> {
  const rows = await tx
    .delete(connectionGrants)
    .where(and(eq(connectionGrants.companyId, companyId), eq(connectionGrants.connectionId, connectionId), eq(connectionGrants.id, id)))
    .returning({ id: connectionGrants.id });
  return rows.length > 0;
}

export async function insertDelegation(tx: Executor, row: typeof connectionGrantDelegations.$inferInsert): Promise<ConnectionGrantDelegationRow> {
  const [inserted] = await tx.insert(connectionGrantDelegations).values(row).returning();
  if (!inserted) throw new Error("insert into connection_grant_delegations returned no row");
  return inserted;
}

export async function findDelegation(db: Executor, companyId: string, grantId: string, agentId: string): Promise<ConnectionGrantDelegationRow | null> {
  const [row] = await db
    .select()
    .from(connectionGrantDelegations)
    .where(and(eq(connectionGrantDelegations.companyId, companyId), eq(connectionGrantDelegations.grantId, grantId), eq(connectionGrantDelegations.agentId, agentId)))
    .limit(1);
  return row ?? null;
}

export async function deleteDelegation(tx: Executor, companyId: string, grantId: string, id: string): Promise<boolean> {
  const rows = await tx
    .delete(connectionGrantDelegations)
    .where(and(eq(connectionGrantDelegations.companyId, companyId), eq(connectionGrantDelegations.grantId, grantId), eq(connectionGrantDelegations.id, id)))
    .returning({ id: connectionGrantDelegations.id });
  return rows.length > 0;
}
