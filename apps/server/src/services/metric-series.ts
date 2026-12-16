import { and, asc, desc, eq, gte, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { deliverableTypes, facts, resultCheckMeasures, tasks, workProducts, type Executor } from "@hindsightai/db";
import { PROGRESS_MAX_DAYS } from "@hindsightai/shared";
import { ValidationError } from "../errors";
import type { MetricResult, ProgressPoint, ProgressQuery } from "@hindsightai/shared";
import type { FactRow, KpiRow, MeasureRow } from "../repos/facts";
import { dayIn } from "./business-functions";
import { checkpointSample } from "./metric-checkpoint";
import { endOfDay } from "./schedule";

const DAY = 86_400_000;
const HOUR = 3_600_000;
export function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(day + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);
}

/** Legacy definitions continue to use the original reader. Operators can switch back without rewriting facts. */
export function classified(measure: MeasureRow, kpi?: KpiRow) {
  return process.env.FLYWHEEL_METRIC_READER !== "legacy" && !!measure.meaning && !!kpi?.calculation;
}

type SeriesQuery = Pick<ProgressQuery, "workProductId" | "campaign" | "currency" | "from" | "to" | "choice"> & {
  companyId: string;
  functionId: string;
  asOf: Date;
};

export async function metricSeries(db: Executor, measure: MeasureRow, kpi: KpiRow, query: SeriesQuery) {
  const { companyId, functionId, asOf } = query;
  const meaning = measure.meaning;
  const calc = kpi.calculation;
  if (
    !meaning ||
    !calc ||
    kpi.measureId !== measure.id ||
    [measure, kpi].some((row) => row.companyId !== companyId || row.businessFunctionId !== functionId)
  )
    throw new Error("Metric definition does not belong to this function.");
  const asOfDay = dayIn(calc.timezone, asOf);
  const to = query.to ?? asOfDay;
  const from = query.from ?? shiftDay(to, 1 - kpi.windowDays);
  if (from > to || (query.from && to > shiftDay(from, PROGRESS_MAX_DAYS - 1)))
    throw new ValidationError("Choose an ordered reporting period of up to one year.", { field: "from" });
  const rolling = calc.kind === "period_sum" || calc.kind === "checkpoint_median";
  const readFrom = rolling ? shiftDay(from, 1 - kpi.windowDays) : from;
  const start = new Date(endOfDay(shiftDay(readFrom, -1), calc.timezone));
  const end = new Date(endOfDay(to, calc.timezone));
  const readEnd = calc.kind === "checkpoint_median" ? new Date(end.getTime() + calc.toleranceHours! * HOUR) : end;
  const money = calc.unit === "money_cents";
  const needsAuthenticatedReceipt = money && measure.source === "connector";
  // Generic tool evidence carries the reporting actor. Only the bound source adapter writes an unattributed receipt.
  const authoritativeRevision = needsAuthenticatedReceipt ? sql`and newer.source = 'connector' and newer.recorded_by_kind is null` : sql``;
  const scope = and(
    needsAuthenticatedReceipt ? and(eq(facts.source, "connector"), isNull(facts.recordedByKind)) : undefined,
    eq(facts.companyId, companyId),
    eq(facts.businessFunctionId, functionId),
    eq(facts.measureId, measure.id),
    lte(facts.createdAt, asOf),
    lte(facts.readAt, asOf),
    or(isNull(facts.effectiveDate), lte(facts.effectiveDate, asOfDay)),
    query.workProductId ? eq(facts.workProductId, query.workProductId) : undefined,
    sql`(${facts.observationKey} is null or not exists (
      select 1 from ${facts} newer where newer.company_id = ${facts.companyId} and newer.business_function_id = ${facts.businessFunctionId}
      and newer.measure_id = ${facts.measureId} and newer.observation_key = ${facts.observationKey}
      ${authoritativeRevision} and newer.revision > ${facts.revision} and newer.created_at <= ${asOf.toISOString()} and newer.read_at <= ${asOf.toISOString()}))`,
  );
  const range = or(
    and(gte(facts.effectiveDate, readFrom), lte(facts.effectiveDate, to)),
    and(isNull(facts.effectiveDate), gte(facts.readAt, start), lt(facts.readAt, readEnd)),
  );
  const selectSubject = meaning.subject === "work_product" && calc.kind === "latest" && !query.workProductId;
  const raw =
    selectSubject && !query.choice
      ? []
      : await db.select().from(facts).where(and(scope, range)).orderBy(asc(facts.readAt), asc(facts.createdAt), asc(facts.id));
  const subjects =
    calc.kind === "checkpoint_median"
      ? await db
          .select({ id: workProducts.id, sent: workProducts.sentOutAt })
          .from(workProducts)
          .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
          .where(
            and(
              eq(workProducts.companyId, companyId),
              eq(workProducts.businessFunctionId, functionId),
              lte(workProducts.sentOutAt, asOf),
              gte(workProducts.sentOutAt, new Date(start.getTime() - ((calc.checkpointHours ?? 0) + (calc.toleranceHours ?? 0)) * HOUR)),
              meaning.workProductTypeKey ? eq(deliverableTypes.key, meaning.workProductTypeKey) : undefined,
              query.workProductId ? eq(workProducts.id, query.workProductId) : undefined,
            ),
          )
      : [];
  const sentAt = new Map(subjects.flatMap((row) => (row.sent ? [[row.id, row.sent.getTime()] as const] : [])));
  const dayOf = (row: FactRow) => row.effectiveDate ?? dayIn(calc.timezone, row.readAt);
  const subject = (row: FactRow) => row.workProductId ?? row.sourceSubjectId;
  const coverage = { due: 0, observed: 0, missed: 0, unattributed: 0 };
  const requestedCurrency = calc.currency ?? query.currency;
  const incompatibleCurrency = Boolean(calc.currency && query.currency && calc.currency !== query.currency);
  const campaigns = new Set<string>();
  const scoped = raw.filter((row) => {
    if (meaning.subject === "work_product" && !subject(row)) return false;
    if (row.dimensions.checkpointHours !== undefined && calc.kind !== "checkpoint_median") return false;
    if (meaning.subject === "function" && row.workProductId) return false;
    if ((meaning.reading === "period_total" || meaning.reading === "event") && !row.effectiveDate) return false;
    if (money && (!row.effectiveDate || !row.currency || (calc.currency && row.currency !== calc.currency))) return false;
    if (meaning.reading === "event" && !row.observationKey) return false;
    if (calc.attributionDimension) {
      const campaign = row.dimensions[calc.attributionDimension];
      if (!campaign) {
        coverage.unattributed++;
        return false;
      }
      campaigns.add(campaign);
      if (query.campaign && query.campaign !== campaign) return false;
    }
    return true;
  });
  const availableCurrencies = [...new Set(scoped.flatMap((row) => (row.currency ? [row.currency] : [])))].sort();
  const rows = selectSubject || incompatibleCurrency ? [] : scoped.filter((row) => !requestedCurrency || row.currency === requestedCurrency);
  const currencies = new Set(rows.map((r) => r.currency));
  const mixed = money && currencies.size > 1;
  let currency = requestedCurrency ?? (money && currencies.size === 1 ? rows[0]?.currency : null) ?? null;
  const samples = new Map<string, FactRow>();
  const exactSubjects = new Set<string>();
  if (calc.kind === "checkpoint_median") {
    for (const row of rows) {
      const id = row.workProductId;
      const sent = id ? sentAt.get(id) : undefined;
      if (!id || sent === undefined) continue;
      const eligible = checkpointSample(row, new Date(sent), calc);
      if (!eligible) continue;
      if (!samples.has(id) || (eligible === "exact" && !exactSubjects.has(id))) {
        samples.set(id, row);
        if (eligible === "exact") exactSubjects.add(id);
      }
    }
    const cutoff = Math.min(asOf.getTime(), end.getTime() - 1);
    for (const [id, sent] of sentAt) {
      const due = sent + calc.checkpointHours! * HOUR;
      if (due < start.getTime() || due > cutoff) continue;
      coverage.due++;
      if (samples.has(id)) coverage.observed++;
      else if (cutoff > due + calc.toleranceHours! * HOUR) coverage.missed++;
    }
  }
  const daily = new Map<string, FactRow[]>();
  for (const row of calc.kind === "checkpoint_median" ? samples.values() : rows) {
    const day =
      calc.kind === "checkpoint_median"
        ? dayIn(calc.timezone, new Date(sentAt.get(row.workProductId!)! + calc.checkpointHours! * HOUR))
        : dayOf(row);
    const list = daily.get(day) ?? [];
    list.push(row);
    daily.set(day, list);
  }
  const points: ProgressPoint[] = [];
  const observedPoints: Array<{ day: string; value: number; readAt: string }> = [];
  let headline: MetricResult["headline"] = null;
  let evidence: FactRow[] = [];
  let missingDenominator = false;
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const today = daily.get(day) ?? [];
    let included: FactRow[] = [];
    let value: number | null = null;
    if (today.length && !mixed) {
      if (rolling) {
        const oldest = shiftDay(day, 1 - kpi.windowDays);
        included = [...daily].filter(([key]) => key >= oldest && key <= day).flatMap(([, list]) => list);
      } else if (calc.kind === "latest") included = today.slice(-1);
      else included = [...new Map(today.map((row) => [subject(row) ?? row.observationKey ?? row.id, row])).values()];
      const numbers = included.map((row) => Number(row.value));
      const sum = numbers.reduce((a, b) => a + b, 0);
      if (calc.kind === "median" || calc.kind === "checkpoint_median") {
        numbers.sort((a, b) => a - b);
        value = (numbers[Math.floor((numbers.length - 1) / 2)]! + numbers[Math.floor(numbers.length / 2)]!) / 2;
      } else if (calc.kind === "weighted_percentage") {
        missingDenominator = included.some((row) => !row.sampleSize);
        if (!missingDenominator)
          value =
            included.reduce((acc, row) => acc + Number(row.value) * row.sampleSize!, 0) /
            included.reduce((acc, row) => acc + row.sampleSize!, 0);
      } else value = calc.kind === "average" ? sum / numbers.length : sum;
    }
    points.push({ day, value, readings: included.length });
    if (value !== null) {
      observedPoints.push({
        day,
        value,
        readAt: included.reduce((at, row) => (row.readAt > at ? row.readAt : at), included[0]!.readAt).toISOString(),
      });
      headline = { day, value };
      evidence = included;
    }
  }

  // A balance or lifetime snapshot may predate the display window. Preserve its
  // observed day and keep every day without a reading as a gap in the chart.
  if (
    !headline &&
    !selectSubject &&
    !incompatibleCurrency &&
    calc.kind === "latest" &&
    ["cumulative_snapshot", "dated_balance"].includes(meaning.reading) &&
    (!money || requestedCurrency)
  ) {
    const eligible = and(
      scope,
      meaning.subject === "function" ? isNull(facts.workProductId) : undefined,
      money ? and(eq(facts.currency, requestedCurrency!), isNotNull(facts.effectiveDate)) : undefined,
      sql`not (${facts.dimensions} ? 'checkpointHours')`,
    );
    const [dated, observed] = await Promise.all([
      db
        .select()
        .from(facts)
        .where(and(eligible, lt(facts.effectiveDate, from)))
        .orderBy(desc(facts.effectiveDate), desc(facts.readAt), desc(facts.createdAt), desc(facts.id))
        .limit(1),
      money
        ? []
        : db
            .select()
            .from(facts)
            .where(and(eligible, isNull(facts.effectiveDate), lt(facts.readAt, start)))
            .orderBy(desc(facts.readAt), desc(facts.createdAt), desc(facts.id))
            .limit(1),
    ]);
    const prior = [...dated, ...observed].sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || b.readAt.getTime() - a.readAt.getTime())[0];
    if (prior) {
      headline = { day: dayOf(prior), value: Number(prior.value) };
      currency = prior.currency ?? currency;
      evidence = [prior];
      observedPoints.push({ ...headline, readAt: prior.readAt.toISOString() });
    }
  }
  if (calc.kind !== "checkpoint_median") coverage.observed = evidence.length;
  let status: MetricResult["status"] = headline ? "observed" : "no_reading";
  let reason: string | null = null;
  if (incompatibleCurrency) reason = "The selected currency differs from the currency of this metric.";
  else if (mixed) reason = "Select a currency to compare monetary readings.";
  else if (selectSubject) reason = "Select a work product to see its observations.";
  else if (missingDenominator) {
    status = "no_reading";
    reason = "A reading is missing its sample size.";
  } else if (!headline && meaning.sourceStatus === "unconfigured") {
    status = "source_not_configured";
    reason = meaning.missingReason ?? "The authoritative source is not configured.";
  } else if (!headline && calc.kind === "checkpoint_median" && sentAt.size) {
    status = coverage.missed ? "missed_read" : "next_check_due";
    reason = coverage.missed
      ? "The collection window closed without a qualifying observation."
      : "Waiting for a qualifying checkpoint observation.";
  }
  if (!selectSubject && !mixed && meaning.subject === "work_product") {
    const cutoff = new Date(Math.min(asOf.getTime(), end.getTime() - 1));
    const checks = await db
      .select({
        outcome: resultCheckMeasures.status,
        reason: resultCheckMeasures.reason,
        outcomeAt: resultCheckMeasures.updatedAt,
        due: tasks.startsAt,
        taskStatus: tasks.status,
        taskUpdatedAt: tasks.updatedAt,
      })
      .from(resultCheckMeasures)
      .innerJoin(tasks, eq(tasks.id, resultCheckMeasures.taskId))
      .where(
        and(
          eq(resultCheckMeasures.companyId, companyId),
          eq(resultCheckMeasures.businessFunctionId, functionId),
          eq(resultCheckMeasures.measureId, measure.id),
          lte(tasks.createdAt, asOf),
          gte(tasks.startsAt, start),
          lt(tasks.startsAt, end),
          query.workProductId ? eq(tasks.resultOfWorkProductId, query.workProductId) : undefined,
          calc.kind === "checkpoint_median" ? eq(tasks.resultOffsetHours, calc.checkpointHours!) : undefined,
        ),
      )
      .orderBy(desc(tasks.startsAt), desc(tasks.id));
    const selected = checks.find((c) => c.due && c.due <= cutoff) ?? checks.at(-1);
    const check = selected
      ? {
          ...selected,
          outcome: selected.outcomeAt <= asOf ? selected.outcome : null,
          reason: selected.outcomeAt <= asOf ? selected.reason : null,
          taskStatus: selected.taskUpdatedAt <= asOf ? selected.taskStatus : null,
        }
      : null;
    if (check && check.outcome !== "recorded" && (!headline || (check.due && dayIn(calc.timezone, check.due) >= headline.day))) {
      if (check.outcome === "source_unavailable") status = "source_unavailable";
      else if (
        check.outcome === "missed" ||
        check.taskStatus === "done" ||
        check.taskStatus === "cancelled" ||
        (check.due && check.due < cutoff)
      )
        status = "missed_read";
      else status = "next_check_due";
      reason = check.reason ?? (status === "missed_read" ? "The scheduled check is overdue." : "The next scheduled check is pending.");
    }
  }
  const metric: MetricResult = {
    kpiId: kpi.id,
    question: kpi.key === measure.key ? meaning.question : kpi.name,
    subject: meaning.subject,
    calculation: calc.kind,
    timezone: calc.timezone,
    currency,
    availableCurrencies,
    ...(calc.attributionDimension ? { availableCampaigns: [...campaigns].sort() } : {}),
    windowDays: kpi.windowDays,
    period: { from, to },
    headline,
    coverage,
    status,
    reason,
  };
  const choices = query.choice && !incompatibleCurrency
    ? choiceGroups(
        query.choice,
        calc.kind === "checkpoint_median"
          ? [...samples.values()]
          : scoped.filter((row) => (!requestedCurrency || row.currency === requestedCurrency) && dayOf(row) >= from),
      )
    : null;
  const last = evidence.reduce<FactRow | null>((acc, row) => (!acc || acc.readAt < row.readAt ? row : acc), null);
  return {
    metric,
    points,
    observedPoints,
    choices,
    lastReadAt: last?.readAt.toISOString() ?? null,
    source: last?.source ?? null,
    verified: evidence.length > 0 && evidence.every((row) => row.source === "count" || (needsAuthenticatedReceipt && row.source === "connector")),
    factCount: evidence.length,
  };
}

function choiceGroups(choice: string, rows: FactRow[]) {
  const newest = new Map<string, FactRow>();
  for (const row of rows) newest.set(row.workProductId ?? row.sourceSubjectId ?? row.observationKey ?? row.id, row);
  const grouped = new Map<string, number[]>();
  for (const row of newest.values()) {
    if (!Object.hasOwn(row.dimensions, choice)) continue;
    const name = row.dimensions[choice];
    if (!name) continue;
    const list = grouped.get(name) ?? [];
    list.push(Number(row.value));
    grouped.set(name, list);
  }
  return [...grouped]
    .map(([value, list]) => {
      list.sort((a, b) => a - b);
      return {
        value,
        median: (list[Math.floor((list.length - 1) / 2)]! + list[Math.floor(list.length / 2)]!) / 2,
        sampleSize: list.length,
      };
    })
    .sort((a, b) => b.sampleSize - a.sampleSize || a.value.localeCompare(b.value));
}
