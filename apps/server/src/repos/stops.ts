import { and, asc, eq, sql } from "drizzle-orm";
import { stops, type Executor } from "@hindsight-os/db";
import type { StopRecord } from "@hindsight-os/shared";

export type StopRow = typeof stops.$inferSelect;
export type NewStopRow = typeof stops.$inferInsert;

/** The row as the API shape, without the offer. The offer is a rule over the record, and `services/stops.ts` holds it. */
export function toStop(row: StopRow): StopRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    businessFunctionId: row.businessFunctionId,
    actKey: row.actKey,
    act: row.act,
    setting: row.setting,
    sampleOneIn: row.sampleOneIn,
    canLoosenTo: row.canLoosenTo,
    cleanInARow: row.cleanInARow,
    changesAsked: row.changesAsked,
    lastOfferedAt: row.lastOfferedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function insertStop(db: Executor, row: NewStopRow): Promise<StopRow> {
  const [inserted] = await db.insert(stops).values(row).returning();
  if (!inserted) throw new Error("insert into stops returned no row");
  return inserted;
}

/** One stop, by the function and the act. Always scoped by company: another company's stop is not found. */
export async function findStop(db: Executor, companyId: string, functionId: string, actKey: string): Promise<StopRow | null> {
  const [row] = await db
    .select()
    .from(stops)
    .where(and(eq(stops.companyId, companyId), eq(stops.businessFunctionId, functionId), eq(stops.actKey, actKey)))
    .limit(1);
  return row ?? null;
}

/** One stop, by its id. The approval a stop opened carries the id, so a decision reads the stop back by it. */
export async function findStopById(db: Executor, companyId: string, id: string): Promise<StopRow | null> {
  const [row] = await db
    .select()
    .from(stops)
    .where(and(eq(stops.companyId, companyId), eq(stops.id, id)))
    .limit(1);
  return row ?? null;
}

export async function listStops(db: Executor, companyId: string, functionId: string): Promise<StopRow[]> {
  return db
    .select()
    .from(stops)
    .where(and(eq(stops.companyId, companyId), eq(stops.businessFunctionId, functionId)))
    .orderBy(asc(stops.actKey));
}

export async function updateStop(db: Executor, id: string, changes: Partial<NewStopRow>): Promise<StopRow | null> {
  const [row] = await db
    .update(stops)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(stops.id, id))
    .returning();
  return row ?? null;
}

/**
 * One more approval with no change asked.
 *
 * Counted in the statement rather than read and written back: two decisions on one stop would otherwise both
 * read the same number and the second would undo the first.
 */
export async function countOneClean(db: Executor, id: string): Promise<StopRow | null> {
  const [row] = await db
    .update(stops)
    .set({ cleanInARow: sql`${stops.cleanInARow} + 1`, updatedAt: new Date() })
    .where(eq(stops.id, id))
    .returning();
  return row ?? null;
}

/** One request for a change, or one refusal. The clean count goes back to zero in the same statement. */
export async function countOneChange(db: Executor, id: string): Promise<StopRow | null> {
  const [row] = await db
    .update(stops)
    .set({ cleanInARow: 0, changesAsked: sql`${stops.changesAsked} + 1`, updatedAt: new Date() })
    .where(eq(stops.id, id))
    .returning();
  return row ?? null;
}
