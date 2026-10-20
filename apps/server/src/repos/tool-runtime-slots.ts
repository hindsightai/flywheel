import { and, asc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { toolConnections, toolRuntimeSlots, type Executor } from "@hindsight-os/db";

export type ToolRuntimeSlotRow = typeof toolRuntimeSlots.$inferSelect;
export type NewToolRuntimeSlotRow = typeof toolRuntimeSlots.$inferInsert;

/** The row plus the one thing an operator reads it by: which connection it is a child of. */
export interface ToolRuntimeSlotView {
  row: ToolRuntimeSlotRow;
  connectionName: string;
}

const withConnection = {
  row: toolRuntimeSlots,
  connectionName: toolConnections.name,
};

export async function insertSlot(tx: Executor, row: NewToolRuntimeSlotRow): Promise<ToolRuntimeSlotRow> {
  const [inserted] = await tx.insert(toolRuntimeSlots).values(row).returning();
  if (!inserted) throw new Error("insert into tool_runtime_slots returned no row");
  return inserted;
}

export async function listSlots(db: Executor, companyId: string): Promise<ToolRuntimeSlotView[]> {
  return db
    .select(withConnection)
    .from(toolRuntimeSlots)
    .innerJoin(toolConnections, eq(toolConnections.id, toolRuntimeSlots.connectionId))
    .where(eq(toolRuntimeSlots.companyId, companyId))
    .orderBy(asc(toolRuntimeSlots.createdAt));
}

export async function findSlot(db: Executor, companyId: string, id: string): Promise<ToolRuntimeSlotView | null> {
  const [row] = await db
    .select(withConnection)
    .from(toolRuntimeSlots)
    .innerJoin(toolConnections, eq(toolConnections.id, toolRuntimeSlots.connectionId))
    .where(and(eq(toolRuntimeSlots.companyId, companyId), eq(toolRuntimeSlots.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findSlotByKey(db: Executor, companyId: string, slotKey: string): Promise<ToolRuntimeSlotRow | null> {
  const [row] = await db
    .select()
    .from(toolRuntimeSlots)
    .where(and(eq(toolRuntimeSlots.companyId, companyId), eq(toolRuntimeSlots.slotKey, slotKey)))
    .limit(1);
  return row ?? null;
}

export async function updateSlot(tx: Executor, companyId: string, id: string, patch: Partial<NewToolRuntimeSlotRow>): Promise<ToolRuntimeSlotRow | null> {
  const [row] = await tx
    .update(toolRuntimeSlots)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(toolRuntimeSlots.companyId, companyId), eq(toolRuntimeSlots.id, id)))
    .returning();
  return row ?? null;
}

/** Every live slot across every company whose idle deadline has passed — the reaper's one query. */
export async function listExpiredSlots(db: Executor, now: Date): Promise<ToolRuntimeSlotRow[]> {
  return db
    .select()
    .from(toolRuntimeSlots)
    .where(and(inArray(toolRuntimeSlots.status, ["starting", "running", "idle"]), isNotNull(toolRuntimeSlots.idleExpiresAt), lte(toolRuntimeSlots.idleExpiresAt, now)));
}

/** Every slot this company still believes is alive, for the operator's stop-all and for shutdown. */
export async function listLiveSlots(db: Executor, companyId: string | null): Promise<ToolRuntimeSlotRow[]> {
  const where = [inArray(toolRuntimeSlots.status, ["starting", "running", "idle"])];
  if (companyId) where.push(eq(toolRuntimeSlots.companyId, companyId));
  return db
    .select()
    .from(toolRuntimeSlots)
    .where(and(...where));
}
