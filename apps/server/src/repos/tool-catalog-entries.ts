import { and, asc, count, eq, inArray, isNull, notInArray, type SQL } from "drizzle-orm";
import { toolApplications, toolCatalogEntries, toolConnections, type Executor } from "@hindsight-os/db";

export type ToolCatalogEntryRow = typeof toolCatalogEntries.$inferSelect;
export type NewToolCatalogEntryRow = typeof toolCatalogEntries.$inferInsert;

export async function insertEntry(tx: Executor, row: NewToolCatalogEntryRow): Promise<ToolCatalogEntryRow> {
  const [inserted] = await tx.insert(toolCatalogEntries).values(row).returning();
  if (!inserted) throw new Error("insert into tool_catalog_entries returned no row");
  return inserted;
}

/** Ordered by the name the harness sees, which is the only ordering a reader of the Apps page can predict. */
export async function listEntries(db: Executor, companyId: string, filter: { connectionId?: string | undefined; status?: string | "all" | undefined } = {}): Promise<ToolCatalogEntryRow[]> {
  const where: SQL[] = [eq(toolCatalogEntries.companyId, companyId)];
  if (filter.connectionId) where.push(eq(toolCatalogEntries.connectionId, filter.connectionId));
  if (filter.status && filter.status !== "all") where.push(eq(toolCatalogEntries.status, filter.status));
  return db
    .select()
    .from(toolCatalogEntries)
    .where(and(...where))
    .orderBy(asc(toolCatalogEntries.name));
}

export async function findEntry(db: Executor, companyId: string, id: string): Promise<ToolCatalogEntryRow | null> {
  const [row] = await db
    .select()
    .from(toolCatalogEntries)
    .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.id, id)))
    .limit(1);
  return row ?? null;
}

export async function updateEntry(tx: Executor, companyId: string, id: string, patch: Partial<NewToolCatalogEntryRow>): Promise<ToolCatalogEntryRow | null> {
  const [row] = await tx
    .update(toolCatalogEntries)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.id, id)))
    .returning();
  return row ?? null;
}

/**
 * Mark everything this connection used to offer and no longer does. Kept rather than deleted: an invocation row
 * points at it, and a trust rule that named it should still say what it named instead of dangling.
 */
export async function markRemoved(tx: Executor, companyId: string, connectionId: string, stillOffered: readonly string[]): Promise<number> {
  const where: SQL[] = [eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.connectionId, connectionId), notInArray(toolCatalogEntries.status, ["removed"])];
  if (stillOffered.length > 0) where.push(notInArray(toolCatalogEntries.toolName, [...stillOffered]));
  const rows = await tx
    .update(toolCatalogEntries)
    .set({ status: "removed", updatedAt: new Date() })
    .where(and(...where))
    .returning({ id: toolCatalogEntries.id });
  return rows.length;
}

/** How many tools this connection is offering right now, which is what a refresh reports as `total`. */
export async function countActiveEntries(db: Executor, companyId: string, connectionId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(toolCatalogEntries)
    .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.connectionId, connectionId), eq(toolCatalogEntries.status, "active")));
  return Number(row?.n ?? 0);
}

/**
 * Whether this connection offers anything that can change the world. The one question
 * `trust.assertCanBindConnection` asks, and it asks it of the derived risk level, never of an entered field.
 */
export async function countWriteEntries(db: Executor, companyId: string, connectionId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(toolCatalogEntries)
    .where(
      and(
        eq(toolCatalogEntries.companyId, companyId),
        eq(toolCatalogEntries.connectionId, connectionId),
        eq(toolCatalogEntries.status, "active"),
        inArray(toolCatalogEntries.riskLevel, ["write", "destructive"]),
      ),
    );
  return Number(row?.n ?? 0);
}

/** One catalog entry with the application key its harness-facing name is built from. */
export interface ToolCatalogEntryWithApplication {
  row: ToolCatalogEntryRow;
  applicationKey: string;
  connectionName: string;
  /** A tool on a connection that is turned off is not a tool anyone can call. */
  connectionEnabled: boolean;
}

/**
 * Every catalog entry in the company with the application key beside it, in one query. The profile layer decides
 * over `applicationKey` (`toolClassOf` and the selectors read it), so handing it rows without the key would mean a
 * second query per connection.
 */
export async function listEntriesWithApplication(
  db: Executor,
  companyId: string,
  filter: { status?: string | "all" | undefined; connectionId?: string | undefined } = {},
): Promise<ToolCatalogEntryWithApplication[]> {
  const where: SQL[] = [eq(toolCatalogEntries.companyId, companyId)];
  if (filter.connectionId) where.push(eq(toolCatalogEntries.connectionId, filter.connectionId));
  if (filter.status && filter.status !== "all") where.push(eq(toolCatalogEntries.status, filter.status));
  const rows = await db
    .select({ row: toolCatalogEntries, applicationKey: toolApplications.key, connectionName: toolConnections.name, connectionEnabled: toolConnections.enabled })
    .from(toolCatalogEntries)
    .innerJoin(toolConnections, eq(toolConnections.id, toolCatalogEntries.connectionId))
    .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(...where))
    .orderBy(asc(toolCatalogEntries.name));
  return rows.map((r) => ({ row: r.row, applicationKey: r.applicationKey, connectionName: r.connectionName, connectionEnabled: r.connectionEnabled }));
}

/**
 * One entry with its application key and its connection, by id. The same three joins `listEntriesWithApplication`
 * does, for the one row a decision is about: the policy layer asks this per call, so it never reads the whole
 * catalog to answer a question about a single tool.
 */
export async function findEntryWithApplication(db: Executor, companyId: string, id: string): Promise<ToolCatalogEntryWithApplication | null> {
  const [r] = await db
    .select({ row: toolCatalogEntries, applicationKey: toolApplications.key, connectionName: toolConnections.name, connectionEnabled: toolConnections.enabled })
    .from(toolCatalogEntries)
    .innerJoin(toolConnections, eq(toolConnections.id, toolCatalogEntries.connectionId))
    .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.id, id)))
    .limit(1);
  return r ? { row: r.row, applicationKey: r.applicationKey, connectionName: r.connectionName, connectionEnabled: r.connectionEnabled } : null;
}

/**
 * One entry by the name the harness sees (`notion__search_pages`), which is unique per company — that index is
 * what lets the agent door take a name rather than an id, and what makes "no such tool" a single lookup.
 */
export async function findEntryByNameWithApplication(db: Executor, companyId: string, name: string): Promise<ToolCatalogEntryWithApplication | null> {
  const [r] = await db
    .select({ row: toolCatalogEntries, applicationKey: toolApplications.key, connectionName: toolConnections.name, connectionEnabled: toolConnections.enabled })
    .from(toolCatalogEntries)
    .innerJoin(toolConnections, eq(toolConnections.id, toolCatalogEntries.connectionId))
    .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.name, name)))
    .limit(1);
  return r ? { row: r.row, applicationKey: r.applicationKey, connectionName: r.connectionName, connectionEnabled: r.connectionEnabled } : null;
}

/**
 * A refresh that found a tool unchanged moves `lastSeenAt` and nothing else — deliberately not `updatedAt`, which
 * is how the new-tools review tells "this row is new or changed" from "this row was seen again". Bumping
 * `updatedAt` on every refresh would put every tool back in the review every time the catalog was read.
 */
export async function touchLastSeen(tx: Executor, companyId: string, ids: readonly string[], seenAt: Date): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(toolCatalogEntries)
    .set({ lastSeenAt: seenAt })
    .where(and(eq(toolCatalogEntries.companyId, companyId), inArray(toolCatalogEntries.id, [...ids])));
}

/**
 * A refresh found a tool with the same version hash, but its derived label or its annotations differ from the row.
 * It writes both and leaves `updatedAt` as it is, as `touchLastSeen` does, so the tool does not go back to the review.
 */
export async function rederiveEffect(tx: Executor, companyId: string, id: string, effect: Required<Pick<NewToolCatalogEntryRow, "riskLevel" | "annotations">>): Promise<void> {
  await tx
    .update(toolCatalogEntries)
    .set({ riskLevel: effect.riskLevel, annotations: effect.annotations })
    .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.id, id)));
}

/**
 * The connections that a start phase refreshes: each enabled connection with a tool row that has no annotations.
 * A removed tool is left out, because a refresh never writes its row, so it would open the connection on every start.
 */
export async function listConnectionsWithoutAnnotations(db: Executor): Promise<Array<{ id: string; companyId: string; name: string; config: Record<string, unknown> }>> {
  return db
    .selectDistinct({ id: toolConnections.id, companyId: toolConnections.companyId, name: toolConnections.name, config: toolConnections.config })
    .from(toolConnections)
    .innerJoin(toolCatalogEntries, eq(toolCatalogEntries.connectionId, toolConnections.id))
    .where(and(eq(toolConnections.enabled, true), isNull(toolCatalogEntries.annotations), notInArray(toolCatalogEntries.status, ["removed"])))
    .orderBy(asc(toolConnections.id));
}
