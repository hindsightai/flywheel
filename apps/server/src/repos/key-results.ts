import { and, asc, eq, sql } from "drizzle-orm";
import { keyResults, type Executor } from "@hindsight-os/db";
import type { ActorKind, KeyResult, KeyResultUnit, MeasurementCadence } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type KeyResultRow = typeof keyResults.$inferSelect;
export type NewKeyResultRow = typeof keyResults.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. Numerics travel as strings, as Postgres hands them back. */
export interface KeyResultChanges {
  metric?: string;
  unit?: KeyResultUnit;
  current?: string;
  target?: string;
  dueDate?: string;
  ownerKind?: ActorKind | null;
  ownerId?: string | null;
}

/**
 * `numeric` columns come back as strings; the API speaks numbers. `unit` and `measurement_cadence` are `text` in
 * the table and enums on the wire.
 *
 * D8: *unmeasured* is derived from the row and nothing else — a `platform` reading with no connection cannot be
 * taken. *Stale* and the latest reading need rows this function does not have (the basis finding, the progress
 * history), so they read false and null here; P10b Task 5 joins them on in the service that owns the brief.
 */
export function toKeyResult(row: KeyResultRow): KeyResult {
  return {
    id: row.id,
    goalId: row.goalId,
    position: row.position,
    metric: row.metric,
    unit: row.unit as KeyResultUnit,
    current: Number(row.current),
    target: Number(row.target),
    dueDate: row.dueDate,
    kind: row.kind,
    basis: { kind: row.basisKind, id: row.basisId, note: row.basisNote },
    measurement: { kind: row.measurementKind, cadence: row.measurementCadence as MeasurementCadence, connectionId: row.connectionId },
    owner: toActor(row.ownerKind, row.ownerId),
    unmeasured: row.measurementKind === "platform" && row.connectionId === null,
    stale: false,
    latestProgress: null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listKeyResults(db: Executor, companyId: string, goalId: string): Promise<KeyResultRow[]> {
  return db
    .select()
    .from(keyResults)
    .where(and(eq(keyResults.companyId, companyId), eq(keyResults.goalId, goalId)))
    .orderBy(asc(keyResults.position), asc(keyResults.createdAt));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findKeyResult(db: Executor, companyId: string, id: string): Promise<KeyResultRow | null> {
  const [row] = await db.select().from(keyResults).where(and(eq(keyResults.companyId, companyId), eq(keyResults.id, id))).limit(1);
  return row ?? null;
}

export async function insertKeyResult(db: Executor, row: NewKeyResultRow): Promise<KeyResultRow> {
  const [inserted] = await db.insert(keyResults).values(row).returning();
  if (!inserted) throw new Error("insert into key_results returned no row");
  return inserted;
}

export async function updateKeyResult(db: Executor, companyId: string, id: string, changes: KeyResultChanges): Promise<KeyResultRow | null> {
  const [row] = await db
    .update(keyResults)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(keyResults.companyId, companyId), eq(keyResults.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteKeyResult(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(keyResults)
    .where(and(eq(keyResults.companyId, companyId), eq(keyResults.id, id)))
    .returning({ id: keyResults.id });
  return rows.length > 0;
}

/** Every key result of one goal; the count removed. The draft board is rewritten whole, so this runs before the inserts. */
export async function deleteKeyResultsForGoal(db: Executor, companyId: string, goalId: string): Promise<number> {
  const rows = await db
    .delete(keyResults)
    .where(and(eq(keyResults.companyId, companyId), eq(keyResults.goalId, goalId)))
    .returning({ id: keyResults.id });
  return rows.length;
}
