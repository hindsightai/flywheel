import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { keyResultProgress, keyResults, type Executor } from "@hindsight-os/db";
import type { ActorKind, BasisKind, KeyResult, KeyResultDirection, KeyResultKind, KeyResultSummary, KeyResultUnit, MeasurementCadence, MeasurementKind } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type KeyResultRow = typeof keyResults.$inferSelect;
export type NewKeyResultRow = typeof keyResults.$inferInsert;
export type KeyResultProgressRow = typeof keyResultProgress.$inferSelect;
export type NewKeyResultProgressRow = typeof keyResultProgress.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. Numerics travel as strings, as Postgres hands them back. */
export interface KeyResultChanges {
  metric?: string;
  unit?: KeyResultUnit;
  current?: string;
  target?: string;
  dueDate?: string;
  ownerKind?: ActorKind | null;
  ownerId?: string | null;
  /** P10b: what the number is for, what it rests on, and how it is read. A basis and a measurement are written whole, never half. */
  kind?: KeyResultKind;
  direction?: KeyResultDirection;
  basisKind?: BasisKind;
  basisId?: string | null;
  basisNote?: string;
  measurementKind?: MeasurementKind;
  measurementCadence?: MeasurementCadence;
  connectionId?: string | null;
}

/** The newest `key_result_progress` row of a key result, as the join selects it: a numeric string and the moment it was read. */
export interface LatestProgress {
  value: string;
  source: MeasurementKind;
  recordedAt: Date;
}

/** A key result with the newest reading of it beside the row, which is what `listKeyResults` and `findKeyResult` hand back. */
export type KeyResultWithProgress = KeyResultRow & { latest: LatestProgress | null; previousValue?: string | null };

/**
 * `numeric` columns come back as strings; the API speaks numbers. `unit` and `measurement_cadence` are `text` in
 * the table and enums on the wire.
 *
 * D8: *unmeasured* is derived from the row and nothing else — a `platform` reading with no connection cannot be
 * taken. *Stale* is the evidence's answer, not the row's (D9), so the caller passes it: the key-results service
 * asks `evidence.staleKeyResultIds` once per list and marks the ids. The latest reading rides along on the row
 * when it was read through the join, and is null on a row that has only just been written.
 */
export function toKeyResult(row: KeyResultRow | KeyResultWithProgress, stale = false): KeyResult {
  const latest = "latest" in row ? row.latest : null;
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
    direction: row.direction,
    basis: { kind: row.basisKind, id: row.basisId, note: row.basisNote },
    measurement: { kind: row.measurementKind, cadence: row.measurementCadence as MeasurementCadence, connectionId: row.connectionId },
    owner: toActor(row.ownerKind, row.ownerId),
    unmeasured: row.measurementKind === "platform" && row.connectionId === null,
    stale,
    latestProgress: latest ? { value: Number(latest.value), at: latest.recordedAt.toISOString(), source: latest.source } : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * P10b: a key result as a tree node carries it — the numbers, what it is for, and the two marks — without the basis
 * prose and the progress reading the goal page opens for. The same `stale` the full read takes, for the same reason:
 * it is the evidence's answer, asked once for a whole tree rather than once per leaf.
 */
export function toKeyResultSummary(row: KeyResultRow | KeyResultWithProgress, stale = false): KeyResultSummary {
  const latest = "latest" in row ? row.latest : null;
  return {
    id: row.id,
    metric: row.metric,
    unit: row.unit as KeyResultUnit,
    kind: row.kind,
    direction: row.direction,
    current: Number(row.current),
    target: Number(row.target),
    dueDate: row.dueDate,
    unmeasured: row.measurementKind === "platform" && row.connectionId === null,
    stale,
    owner: toActor(row.ownerKind, row.ownerId),
    lastMeasuredAt: latest ? latest.recordedAt.toISOString() : null,
    // Null until a number has been read twice: there is no "moved" before a second reading.
    previous: "previousValue" in row && row.previousValue !== null && row.previousValue !== undefined ? Number(row.previousValue) : null,
  };
}

/**
 * The newest reading of every key result of one company, as a subquery to join against.
 *
 * `distinct on` with the key result first and the moment descending is the one-pass form of "the latest row per
 * key result": it walks `key_result_progress_key_result_idx` and keeps the head of each group, so a board of three
 * numbers and a history of three hundred readings is still one scan rather than three correlated lookups. The id
 * breaks a tie between two readings recorded in the same microsecond, so the answer is never arbitrary.
 */
function latestProgressPerKeyResult(db: Executor, companyId: string) {
  return db
    .selectDistinctOn([keyResultProgress.keyResultId], {
      keyResultId: keyResultProgress.keyResultId,
      value: keyResultProgress.value,
      source: keyResultProgress.source,
      recordedAt: keyResultProgress.recordedAt,
    })
    .from(keyResultProgress)
    .where(eq(keyResultProgress.companyId, companyId))
    .orderBy(asc(keyResultProgress.keyResultId), desc(keyResultProgress.recordedAt), desc(keyResultProgress.id))
    .as("latest_progress");
}

/**
 * The reading before the newest one, so a number can say which way it just moved.
 *
 * A number falling looks exactly like a regression and often is not. One company reported assets with
 * verified reuse rights at 100 percent, looked harder, and reported 29: twelve of seventeen files had only
 * API-level licence confirmation. The board went from five of seven to four and that was the company getting
 * more honest. Nothing on screen could tell that apart from work being undone.
 */
function previousProgressPerKeyResult(db: Executor, companyId: string) {
  const ranked = db
    .select({
      keyResultId: keyResultProgress.keyResultId,
      value: keyResultProgress.value,
      seq: sql<number>`row_number() over (partition by ${keyResultProgress.keyResultId} order by ${keyResultProgress.recordedAt} desc, ${keyResultProgress.id} desc)`.as("seq"),
    })
    .from(keyResultProgress)
    .where(eq(keyResultProgress.companyId, companyId))
    .as("ranked");
  return db.select({ keyResultId: ranked.keyResultId, value: ranked.value }).from(ranked).where(eq(ranked.seq, 2)).as("previous_progress");
}

/** The left join hands back a null group for a key result nobody has reported yet; flattened onto the row the rest of the file passes around. */
const withProgress = (joined: { keyResult: KeyResultRow; latest: LatestProgress | null }): KeyResultWithProgress => ({ ...joined.keyResult, latest: joined.latest });

export async function listKeyResults(db: Executor, companyId: string, goalId: string): Promise<KeyResultWithProgress[]> {
  const latest = latestProgressPerKeyResult(db, companyId);
  const rows = await db
    .select({ keyResult: keyResults, latest: { value: latest.value, source: latest.source, recordedAt: latest.recordedAt } })
    .from(keyResults)
    .leftJoin(latest, eq(latest.keyResultId, keyResults.id))
    .where(and(eq(keyResults.companyId, companyId), eq(keyResults.goalId, goalId)))
    .orderBy(asc(keyResults.position), asc(keyResults.createdAt));
  return rows.map(withProgress);
}

/**
 * P10b: the key results of many goals at once, for a goal tree. One query for a whole tree rather than one per
 * node, ordered by goal and then position so the caller can group them in a single pass. No progress join: a tree
 * node shows the numbers and the marks, and `current` is already the newest reading.
 */
/**
 * The tree's key results, each with the newest reading of it beside it.
 *
 * The reading is here for one word on the row: whether anybody has ever read this number. A number at zero said
 * nothing about whether the work was undone or merely unreported, and the two look the same on a board.
 */
export async function listKeyResultsForGoals(db: Executor, companyId: string, goalIds: readonly string[]): Promise<KeyResultWithProgress[]> {
  if (goalIds.length === 0) return [];
  const latest = latestProgressPerKeyResult(db, companyId);
  const previous = previousProgressPerKeyResult(db, companyId);
  const rows = await db
    .select({ keyResult: keyResults, latest: { value: latest.value, source: latest.source, recordedAt: latest.recordedAt }, previousValue: previous.value })
    .from(keyResults)
    .leftJoin(latest, eq(latest.keyResultId, keyResults.id))
    .leftJoin(previous, eq(previous.keyResultId, keyResults.id))
    .where(and(eq(keyResults.companyId, companyId), inArray(keyResults.goalId, [...goalIds])))
    .orderBy(asc(keyResults.goalId), asc(keyResults.position), asc(keyResults.createdAt));
  return rows.map((row) => ({ ...withProgress(row), previousValue: row.previousValue }));
}

/**
 * P10c R25: the same rows as `listKeyResultsForGoals`, with the newest reading of each beside it.
 *
 * The objective page draws a full `KeyResult` per node — the basis prose, the marks and the reading — so the tree
 * read's summaries are not enough, and one query per node would be one query per sub-objective on a page that
 * promises one call. Ordered by goal and then position, as the tree read is, so the caller groups in a single pass.
 */
export async function listKeyResultsWithProgressForGoals(db: Executor, companyId: string, goalIds: readonly string[]): Promise<KeyResultWithProgress[]> {
  if (goalIds.length === 0) return [];
  const latest = latestProgressPerKeyResult(db, companyId);
  const rows = await db
    .select({ keyResult: keyResults, latest: { value: latest.value, source: latest.source, recordedAt: latest.recordedAt } })
    .from(keyResults)
    .leftJoin(latest, eq(latest.keyResultId, keyResults.id))
    .where(and(eq(keyResults.companyId, companyId), inArray(keyResults.goalId, [...goalIds])))
    .orderBy(asc(keyResults.goalId), asc(keyResults.position), asc(keyResults.createdAt));
  return rows.map(withProgress);
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findKeyResult(db: Executor, companyId: string, id: string): Promise<KeyResultWithProgress | null> {
  const latest = latestProgressPerKeyResult(db, companyId);
  const [row] = await db
    .select({ keyResult: keyResults, latest: { value: latest.value, source: latest.source, recordedAt: latest.recordedAt } })
    .from(keyResults)
    .leftJoin(latest, eq(latest.keyResultId, keyResults.id))
    .where(and(eq(keyResults.companyId, companyId), eq(keyResults.id, id)))
    .limit(1);
  return row ? withProgress(row) : null;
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

/** One reading, appended. The history is never edited: a figure that was wrong is followed by the right one, not replaced by it. */
export async function insertKeyResultProgress(db: Executor, row: NewKeyResultProgressRow): Promise<KeyResultProgressRow> {
  const [inserted] = await db.insert(keyResultProgress).values(row).returning();
  if (!inserted) throw new Error("insert into key_result_progress returned no row");
  return inserted;
}

/** Every key result of one goal; the count removed. The draft board is rewritten whole, so this runs before the inserts. */
export async function deleteKeyResultsForGoal(db: Executor, companyId: string, goalId: string): Promise<number> {
  const rows = await db
    .delete(keyResults)
    .where(and(eq(keyResults.companyId, companyId), eq(keyResults.goalId, goalId)))
    .returning({ id: keyResults.id });
  return rows.length;
}

/**
 * P10b Task 11: how many of a company's numbers nobody is reading.
 *
 * The *unmeasured* predicate of `toKeyResult`, counted in the database rather than by reading the board, so the
 * supervision view can carry the number without the tree. It lives here, beside the predicate it counts, because a
 * copy of that condition in a service is the copy that drifts.
 */
export async function countUnmeasuredKeyResults(db: Executor, companyId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(keyResults)
    .where(and(eq(keyResults.companyId, companyId), eq(keyResults.measurementKind, "platform"), isNull(keyResults.connectionId)));
  return Number(row?.n ?? 0);
}
