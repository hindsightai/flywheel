import { and, asc, count, eq, inArray, notInArray, type SQL } from "drizzle-orm";
import { toolCatalogEntries, type Executor } from "@hindsight-os/db";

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
