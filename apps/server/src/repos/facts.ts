import { and, asc, count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { approvals, cases, deliverableTypes, facts, kpis, measures, type Executor } from "@hindsight-os/db";
import type { Actor, Fact, Kpi, Measure } from "@hindsight-os/shared";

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
