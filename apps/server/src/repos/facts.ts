import { and, asc, count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { approvals, cases, deliverableTypes, facts, kpis, measures, type Executor } from "@hindsight-os/db";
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
    from: row.fromName,
    origin: row.origin,
    readAtClock: row.readAtClock,
    timezone: row.timezone,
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
    caseId: row.caseId,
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
    windowDays: row.windowDays,
    combine: row.combine,
    ratioDenominatorMeasureId: row.ratioDenominatorMeasureId,
    dependsOn: row.dependsOn,
    target: row.target === null ? null : amount(row.target),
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

export async function listFactsOfMeasure(db: Executor, companyId: string, measureId: string): Promise<FactRow[]> {
  return db
    .select()
    .from(facts)
    .where(and(eq(facts.companyId, companyId), eq(facts.measureId, measureId)))
    .orderBy(desc(facts.readAt));
}

/**
 * Task 6.1: the work items a count of one function reads.
 *
 * A function that declares a deliverable type counts only work items of those types. Its setup questions
 * and other work products are resolved work items too, and they are not what it publishes. A function that
 * declares no deliverable type has nothing to tell them apart by, so it counts every work item it holds.
 */
function deliverablesOf(functionId: string) {
  return sql`(
    not exists (
      select 1 from ${deliverableTypes}
      where ${deliverableTypes.businessFunctionId} = ${functionId} and ${deliverableTypes.isDeliverable}
    )
    or ${cases.deliverableTypeId} in (
      select ${deliverableTypes.id} from ${deliverableTypes}
      where ${deliverableTypes.businessFunctionId} = ${functionId} and ${deliverableTypes.isDeliverable}
    )
  )`;
}

/** The resolved deliverables of one function. The one count P3 can take from our own rows. */
export async function countResolvedCases(db: Executor, companyId: string, functionId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(cases)
    .where(and(eq(cases.companyId, companyId), eq(cases.businessFunctionId, functionId), eq(cases.status, "resolved"), deliverablesOf(functionId)));
  return row?.n ?? 0;
}

/**
 * Task 6.2: the share of one function's approved deliverables a person approved with no change asked.
 *
 * Read from the approvals that publish a work item of the function's deliverable types. Only an approval a
 * person has approved is in the share. One sent back for a change and approved later is approved, but not
 * with no change. "No human touch" was this number's old name. Beside a stop that asks a person every time,
 * it was always 0%. A function whose deliverables nobody has approved yet reads zero.
 */
export async function percentApprovedWithNoChange(db: Executor, companyId: string, functionId: string): Promise<number> {
  const rows = await db.execute<{ approved: string | number; clean: string | number }>(sql`
    select
      count(*) as approved,
      count(*) filter (where ${approvals.revisionsRequested} = 0) as clean
    from ${approvals}
    join ${cases} on ${cases.id}::text = ${approvals.effect}->>'caseId'
    where ${approvals.companyId} = ${companyId}
      and ${approvals.status} = 'approved'
      and ${approvals.effect}->>'kind' = 'publish_deliverable'
      and ${cases.companyId} = ${companyId}
      and ${cases.businessFunctionId} = ${functionId}
      and ${deliverablesOf(functionId)}`);
  const approved = Number(rows[0]?.approved ?? 0);
  const clean = Number(rows[0]?.clean ?? 0);
  return approved === 0 ? 0 : Math.round((clean / approved) * 100);
}

/**
 * P4.3: the median days from filing one work item to finishing it.
 *
 * Both dates are our own: `created_at` is when the function filed the work, and `resolved_at` is when it
 * closed. The median, because one deal that took 180 days moves a mean too far for a reader to use. Zero
 * when the function has finished nothing.
 */
export async function medianDaysToResolve(db: Executor, companyId: string, functionId: string): Promise<number> {
  const rows = await db.execute<{ days: string | number | null }>(sql`
    select percentile_cont(0.5) within group (
      order by extract(epoch from (${cases.resolvedAt} - ${cases.createdAt})) / 86400
    ) as days
    from ${cases}
    where ${cases.companyId} = ${companyId}
      and ${cases.businessFunctionId} = ${functionId}
      and ${cases.status} = 'resolved'
      and ${cases.resolvedAt} is not null
      and ${deliverablesOf(functionId)}`);
  const days = rows[0]?.days;
  return days === null || days === undefined ? 0 : Math.round(Number(days));
}

/**
 * Three counts over our own rows, and the measure keys each one serves.
 *
 * A solution names a number in its own words, and the measure key is the slug of that name. So one count
 * serves many keys: "Tickets resolved" and "Articles published" are both the resolved work items of one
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
  // P4.3 named the first. Every one is the median days from filing one work item to finishing it.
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

export type Counter = (db: Executor, companyId: string, functionId: string) => Promise<number>;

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
  ...countFor(RESOLVED_WORK_ITEMS, (db, companyId, functionId) => countResolvedCases(db, companyId, functionId)),
  ...countFor(APPROVED_WITH_NO_CHANGE, (db, companyId, functionId) => percentApprovedWithNoChange(db, companyId, functionId)),
  ...countFor(DAYS_TO_FINISH, (db, companyId, functionId) => medianDaysToResolve(db, companyId, functionId)),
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
