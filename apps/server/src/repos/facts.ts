import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { deliverableTypes, facts, kpis, measures, workProductActivity, workProducts, type Executor } from "@hindsight-os/db";
import { PUBLISHED_COUNT_KEYS, type Actor, type Fact, type Kpi, type Measure } from "@hindsight-os/shared";

export type MeasureRow = typeof measures.$inferSelect;
export type NewMeasureRow = typeof measures.$inferInsert;
export type FactRow = typeof facts.$inferSelect;
export type NewFactRow = typeof facts.$inferInsert;
export type KpiRow = typeof kpis.$inferSelect;
export type NewKpiRow = typeof kpis.$inferInsert;

/** Postgres hands a numeric back as a string, so every read through here converts once. */
const amount = (value: string): number => Number(value);

export function toMeasure(row: MeasureRow): Measure {
  return {
    id: row.id,
    companyId: row.companyId,
    businessFunctionId: row.businessFunctionId,
    key: row.key,
    name: row.name,
    unit: row.unit,
    source: row.source,
    meaning: row.meaning,
    from: row.fromName,
    origin: row.origin,
    readAtClock: row.readAtClock,
    timezone: row.timezone,
    settleDays: row.settleDays,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toFact(row: FactRow): Fact {
  const recordedBy: Actor | null = row.recordedByKind && row.recordedById ? { kind: row.recordedByKind, id: row.recordedById } : null;
  return {
    id: row.id,
    companyId: row.companyId,
    measureId: row.measureId,
    businessFunctionId: row.businessFunctionId,
    taskId: row.taskId,
    ...(row.sourceSubjectId && { sourceSubjectId: row.sourceSubjectId }),
    ...(row.observationKey && { observationKey: row.observationKey, revision: row.revision }),
    ...(row.effectiveDate && { effectiveDate: row.effectiveDate }),
    ...(row.currency && { currency: row.currency }),
    workProductId: row.workProductId,
    value: amount(row.value),
    dimensions: row.dimensions,
    sampleSize: row.sampleSize,
    source: row.source,
    readAt: row.readAt.toISOString(),
    recordedBy,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toKpi(row: KpiRow): Kpi {
  return {
    id: row.id,
    companyId: row.companyId,
    businessFunctionId: row.businessFunctionId,
    key: row.key,
    name: row.name,
    measureId: row.measureId,
    calculation: row.calculation,
    windowDays: row.windowDays,
    combine: row.combine,
    ratioDenominatorMeasureId: row.ratioDenominatorMeasureId,
    dependsOn: row.dependsOn,
    target: row.target === null ? null : amount(row.target),
    baseline: row.baseline === null ? null : amount(row.baseline),
    baselineAt: row.baselineAt,
    targetBy: row.targetBy,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function insertMeasure(db: Executor, row: NewMeasureRow): Promise<MeasureRow> {
  const [inserted] = await db.insert(measures).values(row).returning();
  if (!inserted) throw new Error("insert into measures returned no row");
  return inserted;
}

/** Always scoped by company: a measure from another company is simply not found. */
export async function findMeasure(db: Executor, companyId: string, id: string): Promise<MeasureRow | null> {
  const [row] = await db.select().from(measures).where(and(eq(measures.companyId, companyId), eq(measures.id, id))).limit(1);
  return row ?? null;
}

export async function listMeasures(db: Executor, companyId: string, functionId: string): Promise<MeasureRow[]> {
  return db
    .select()
    .from(measures)
    .where(and(eq(measures.companyId, companyId), eq(measures.businessFunctionId, functionId)))
    .orderBy(asc(measures.key));
}

/** The measures the server counts from its own rows, in every company. The boot recount reads them. */
export async function listCountMeasures(db: Executor): Promise<MeasureRow[]> {
  return db.select().from(measures).where(eq(measures.source, "count")).orderBy(asc(measures.companyId), asc(measures.key));
}

export async function measuresByIds(db: Executor, ids: string[]): Promise<MeasureRow[]> {
  if (ids.length === 0) return [];
  return db.select().from(measures).where(inArray(measures.id, ids));
}

/** The measures a KPI's `dependsOn` names, read by key inside one function. */
export async function measuresByKeys(db: Executor, functionId: string, keys: string[]): Promise<MeasureRow[]> {
  if (keys.length === 0) return [];
  return db.select().from(measures).where(and(eq(measures.businessFunctionId, functionId), inArray(measures.key, keys)));
}

/** Insert only. There is no update and no delete here: a fact is a row and a correction is a later row. */
export async function insertFact(db: Executor, row: NewFactRow): Promise<FactRow> {
  const [inserted] = await db.insert(facts).values(row).returning();
  if (!inserted) throw new Error("insert into facts returned no row");
  return inserted;
}

/** Serialize only deliveries of the same observation across workers, including its first delivery. */
export async function lockObservation(db: Executor, companyId: string, measureId: string, key: string): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([companyId, measureId, key])}, 0))`);
}

export async function observationRevision(db: Executor, companyId: string, measureId: string, key: string, revision: number): Promise<FactRow | undefined> {
  const [row] = await db.select().from(facts).where(and(eq(facts.companyId, companyId), eq(facts.measureId, measureId), eq(facts.observationKey, key), eq(facts.revision, revision)));
  return row;
}

/** The facts of one measure at or after a time, newest first. The window's lower edge is inclusive. */
export async function factsSince(db: Executor, measureId: string, since: Date): Promise<FactRow[]> {
  return db
    .select()
    .from(facts)
    .where(and(eq(facts.measureId, measureId), gte(facts.readAt, since)))
    .orderBy(desc(facts.readAt));
}

/** The newest fact of each of several measures, read one measure at a time. Used for `dependsOn`. */
export async function newestFact(db: Executor, measureId: string): Promise<FactRow | null> {
  const [row] = await db.select().from(facts).where(eq(facts.measureId, measureId)).orderBy(desc(facts.readAt)).limit(1);
  return row ?? null;
}

/** The newest reading of the whole function: no work product, no labels; a task may be set. A per-piece number is not a start value. */
export async function newestFunctionFact(db: Executor, measureId: string): Promise<FactRow | null> {
  const [row] = await db
    .select()
    .from(facts)
    .where(and(eq(facts.measureId, measureId), isNull(facts.workProductId), sql`${facts.dimensions} = '{}'::jsonb`))
    .orderBy(desc(facts.readAt))
    .limit(1);
  return row ?? null;
}

export async function listFactsOfMeasure(db: Executor, companyId: string, measureId: string): Promise<FactRow[]> {
  return db
    .select()
    .from(facts)
    .where(and(eq(facts.companyId, companyId), eq(facts.measureId, measureId)))
    .orderBy(desc(facts.readAt));
}

/**
 * The work products a count of one function reads: those of a PRODUCES type that went out.
 *
 * Spec 2026-11-03: "Published" is a work product with `sent_out_at`. Setup questions and other tasks of the
 * function are not work products, so they do not count. A function with no PRODUCES type counts nothing.
 */
function sentOutOf(companyId: string, functionId: string) {
  return and(
    eq(workProducts.companyId, companyId),
    eq(workProducts.businessFunctionId, functionId),
    isNotNull(workProducts.sentOutAt),
    sql`${workProducts.typeId} in (
      select ${deliverableTypes.id} from ${deliverableTypes}
      where ${deliverableTypes.businessFunctionId} = ${functionId} and ${deliverableTypes.isDeliverable}
    )`,
  );
}

/** The work products of one function that went out. */
export async function countDoneDeliverables(db: Executor, companyId: string, functionId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(workProducts).where(sentOutOf(companyId, functionId));
  return row?.n ?? 0;
}

/**
 * The share of one function's sent-out work products that went out with no change asked.
 *
 * A work product with a `sent_back` activity had a change asked, by a person or by a reviewer. A function that
 * sent nothing out reads zero.
 */
export async function percentApprovedWithNoChange(db: Executor, companyId: string, functionId: string): Promise<number> {
  const out = (await db.select({ id: workProducts.id }).from(workProducts).where(sentOutOf(companyId, functionId))).map((row) => row.id);
  if (out.length === 0) return 0;
  const [changed] = await db
    .select({ n: sql<number>`count(distinct ${workProductActivity.workProductId})::int` })
    .from(workProductActivity)
    .where(and(inArray(workProductActivity.workProductId, out), eq(workProductActivity.kind, "sent_back")));
  const clean = out.length - Number(changed?.n ?? 0);
  return Math.round((clean / out.length) * 100);
}

/**
 * The median days from creating one work product to sending it out.
 *
 * Both dates are our own: `created_at` is when the function started the work, and `sent_out_at` is when it went
 * out. The median, because one deal that took 180 days moves a mean too far for a reader to use. Zero when the
 * function has sent nothing out.
 */
export async function medianDaysToDone(db: Executor, companyId: string, functionId: string): Promise<number> {
  const [row] = await db
    .select({ days: sql<string | number | null>`percentile_cont(0.5) within group (order by extract(epoch from (${workProducts.sentOutAt} - ${workProducts.createdAt})) / 86400)` })
    .from(workProducts)
    .where(sentOutOf(companyId, functionId));
  const days = row?.days;
  return days === null || days === undefined ? 0 : Math.round(Number(days));
}

/**
 * Three counts over our own rows, and the measure keys each one serves.
 *
 * A solution names a number in its own words, and the measure key is the slug of that name. So one count
 * serves many keys: "Tickets resolved" and "Articles published" are both the sent-out work products of one
 * function. The key lists are here rather than in the solutions, because the count is what this server can
 * really do and the name is what a reader of that function calls it.
 *
 * Adding a solution that counts one of these three is one line in one list.
 */
/** P6.1: what one function finished, in that function's own words. The web reads the same list. */
const RESOLVED_WORK_ITEMS = PUBLISHED_COUNT_KEYS;

const APPROVED_WITH_NO_CHANGE = [
  // Task 6.2: the share a person approved with no change asked, under the name each solution gives it.
  "leads-approved-with-no-change",
  "posts-approved-with-no-change",
  "issues-approved-with-no-change",
  "tickets-approved-with-no-change",
  "invoices-approved-with-no-change",
  "steps-approved-with-no-change",
  "battlecards-approved-with-no-change",
  // The old "no human touch" names. A function picked before the rename holds a measure under one of these
  // keys, so each key stays here and reads the new count. Remove them only when no measure carries them.
  "invoices-paid-with-no-human-touch",
  "leads-worked-with-no-human-touch",
  "posts-published-with-no-human-touch",
  "issues-sent-with-no-human-touch",
  "tickets-resolved-with-no-human-touch",
  "invoices-approved-with-no-human-touch",
  "steps-done-with-no-human-touch",
  "battlecards-published-with-no-human-touch",
];

const DAYS_TO_FINISH = [
  // P4.3 named the first. Each is the median days from creating one work product to sending it out.
  "days-from-close-to-cash",
  "days-from-first-contact-to-a-meeting",
  "days-from-idea-to-published-post",
  "days-from-plan-to-sent",
  "days-to-resolve-a-ticket",
  "days-from-flag-to-published-page",
  "days-from-receipt-to-approval",
  "days-from-application-to-a-scheduled-interview",
  "days-from-accepted-offer-to-ready",
  "days-from-a-change-to-a-published-card",
  "days-from-found-to-decided",
];

export type Counter = (db: Executor, companyId: string, functionId: string) => Promise<number | null>;

/** A case reaches its terminal stage at closedAt. Deliverable send-out is a separate event. */
async function medianDaysToCaseClosure(db: Executor, companyId: string, functionId: string) {
  const [row] = await db.select({ days: sql<number | null>`percentile_cont(0.5) within group (order by extract(epoch from (${workProducts.closedAt} - ${workProducts.createdAt})) / 86400)` })
    .from(workProducts).innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.businessFunctionId, functionId),
      eq(deliverableTypes.businessFunctionId, functionId), eq(deliverableTypes.key, "deal"), isNotNull(workProducts.closedAt)));
  return row?.days == null ? null : Number(row.days);
}

/** Every key of one list, pointing at the one count that serves it. */
function countFor(keys: readonly string[], counter: Counter): Record<string, Counter> {
  return Object.fromEntries(keys.map((key) => [key, counter]));
}

/**
 * The counts this server can take from its own rows, by measure key.
 *
 * `recount` writes a fact from one of these. A measure whose key is not here is refused with a sentence,
 * because a count nobody wrote is not a zero. The YouTube solution calls none of them: its three numbers are
 * read on a page.
 *
 * Four of the numbers the catalog declares have no count, and that is deliberate. `amount-outstanding`,
 * `amount-approved-this-month` and `amount-committed` are sums over a money field an agent copied, and nothing
 * checks that figure against a bank. `open-rate` is a figure a sending tool has to report, and no sending tool
 * in `connectors/catalogue.json` carries a method. Question 6 of the storage spec's section 11 asks how a
 * REPORTS line names the facts it depends on, and it is open. So a recount of those four is refused with a
 * sentence, which is the honest answer.
 */
export const COUNTS: Record<string, Counter> = {
  "days-from-deal-creation-to-closure": medianDaysToCaseClosure,
  ...countFor(RESOLVED_WORK_ITEMS, (db, companyId, functionId) => countDoneDeliverables(db, companyId, functionId)),
  ...countFor(APPROVED_WITH_NO_CHANGE, (db, companyId, functionId) => percentApprovedWithNoChange(db, companyId, functionId)),
  ...countFor(DAYS_TO_FINISH, (db, companyId, functionId) => medianDaysToDone(db, companyId, functionId)),
};

export async function insertKpi(db: Executor, row: NewKpiRow): Promise<KpiRow> {
  const [inserted] = await db.insert(kpis).values(row).returning();
  if (!inserted) throw new Error("insert into kpis returned no row");
  return inserted;
}

export async function findKpi(db: Executor, companyId: string, id: string): Promise<KpiRow | null> {
  const [row] = await db.select().from(kpis).where(and(eq(kpis.companyId, companyId), eq(kpis.id, id))).limit(1);
  return row ?? null;
}

export async function listKpis(db: Executor, companyId: string, functionId: string): Promise<KpiRow[]> {
  return db
    .select()
    .from(kpis)
    .where(and(eq(kpis.companyId, companyId), eq(kpis.businessFunctionId, functionId)))
    .orderBy(asc(kpis.position), asc(kpis.key));
}

export async function findKpiByKey(db: Executor, companyId: string, functionId: string, key: string): Promise<KpiRow | null> {
  const [row] = await db.select().from(kpis).where(and(eq(kpis.companyId, companyId), eq(kpis.businessFunctionId, functionId), eq(kpis.key, key))).limit(1);
  return row ?? null;
}

export async function updateKpiTarget(
  db: Executor,
  id: string,
  set: { target: string; baseline: string; baselineAt: string; targetBy: string },
): Promise<KpiRow> {
  const [row] = await db.update(kpis).set({ ...set, updatedAt: new Date() }).where(eq(kpis.id, id)).returning();
  if (!row) throw new Error("update of kpis returned no row");
  return row;
}
