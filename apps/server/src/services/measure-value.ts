import { eq } from "drizzle-orm";
import { deliverableTypes, facts, workProducts, type Executor } from "@hindsightai/db";
import { PACING_DEFAULTS, pacingOf, type KpiCombine, type MeasureUnit } from "@hindsightai/shared";
import { findFunction } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import * as repo from "../repos/facts";
import { classified, metricSeries } from "./metric-series";
import { dayIn } from "./business-functions";
import { combineValues, windowStart } from "./kpis";

/**
 * The value of a measure on a day, from settled readings only (PRD 4.1 and 4.5). The server computes it each time.
 * No row stores whether a reading is settled.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The work product a reading is on: when it went out, and how long its kind of work waits for a result. */
export interface ReadingWorkProduct {
  sentOutAt: Date | null;
  resultAfterHours: number | null;
}

export interface Reading {
  currency?: string | null;
  value: number;
  readAt: Date;
  workProduct: ReadingWorkProduct | null;
}

/**
 * How the readings of a measure combine. `windowDays` comes from the KPI row. A sum, an average or a ratio with no
 * window uses `measureWindowDays`. `latest` has no window. `settleDays` is the wait of a reading on no work product.
 */
export interface MeasureCombine {
  combine: KpiCombine;
  windowDays: number | null;
  measureWindowDays?: number;
  settleDays?: number;
  unit?: MeasureUnit;
  /** The measure a ratio divides by, with its own readings and settle days. */
  denominator?: { readings: Reading[]; settleDays: number };
}

/** Whether a reading counts for a value. The settle days are those of the measure the reading is of. */
export type SettledCheck = (reading: Reading, settleDays: number) => boolean;

/**
 * True for an early reading: a reading on a work product that went out, read before the result wait of its kind of
 * work ended. An early reading shows on the work product. It counts for no value of a measure.
 */
export function isEarly(workProduct: ReadingWorkProduct | null, readAt: Date): boolean {
  if (!workProduct?.sentOutAt || workProduct.resultAfterHours === null) return false;
  return readAt.getTime() < workProduct.sentOutAt.getTime() + workProduct.resultAfterHours * HOUR_MS;
}

/** The whole hours from the time a work product went out to a reading of it. Null when it did not go out, or the reading is older. */
export function hoursAfterSentOut(sentOutAt: Date | null, readAt: Date): number | null {
  if (!sentOutAt || readAt.getTime() < sentOutAt.getTime()) return null;
  return Math.floor((readAt.getTime() - sentOutAt.getTime()) / HOUR_MS);
}

/**
 * A reading on a work product that went out is settled when it is not early. Any other reading is settled when it is
 * `settleDays` old. A kind of work with no result wait uses `settleDays`.
 */
export function isSettled(reading: Pick<Reading, "readAt" | "workProduct">, settleDays: number, now: Date): boolean {
  if (reading.workProduct?.sentOutAt && reading.workProduct.resultAfterHours !== null) return !isEarly(reading.workProduct, reading.readAt);
  return reading.readAt.getTime() <= now.getTime() - settleDays * DAY_MS;
}

/** The settled readings that count on `at`, newest first. A window keeps those at or after its start. */
function countedOn(readings: readonly Reading[], at: Date, since: Date | null, settleDays: number, settled: SettledCheck): number[] {
  return readings
    .filter((reading) => reading.readAt.getTime() <= at.getTime() && (!since || reading.readAt.getTime() >= since.getTime()) && settled(reading, settleDays))
    .sort((a, b) => b.readAt.getTime() - a.readAt.getTime())
    .map((reading) => reading.value);
}

/** The value of the measure at `at`. Null when no settled reading counts. */
export function valueOn(readings: readonly Reading[], combine: MeasureCombine, at: Date, settled: SettledCheck): number | null {
  const since = combine.combine === "latest" ? null : windowStart(at, combine.windowDays ?? combine.measureWindowDays ?? PACING_DEFAULTS.measureWindowDays);
  const values = countedOn(readings, at, since, combine.settleDays ?? 0, settled);
  const denominator = combine.denominator ? countedOn(combine.denominator.readings, at, since, combine.denominator.settleDays, settled) : [];
  return combineValues(combine.combine, values, denominator, combine.unit);
}

/**
 * One point for each day from `from` to `to` that has a value. Each point is read at the same time of day as `from`.
 * A reading counts when it is settled at `now`.
 */
export function seriesOf(readings: readonly Reading[], combine: MeasureCombine, from: Date, to: Date, now: Date, timezone = "UTC"): Array<{ day: string; value: number }> {
  const settled: SettledCheck = (reading, settleDays) => isSettled(reading, settleDays, now);
  const points: Array<{ day: string; value: number }> = [];
  for (let at = from.getTime(); at <= to.getTime(); at += DAY_MS) {
    const value = valueOn(readings, combine, new Date(at), settled);
    if (value !== null) points.push({ day: dayIn(timezone, new Date(at)), value });
  }
  return points;
}

/** The readings of one measure, each with its work product's send time and the result wait of its kind of work. */
async function readingsOf(db: Executor, measure: repo.MeasureRow): Promise<Reading[]> {
  const measureId = measure.id;
  if (measure.sourceBinding?.capability === "publications_confirmed") {
    const dates = await repo.publicationDates(db, measure.companyId, measure.businessFunctionId, measure.sourceBinding.typeKey);
    return [{ value: 0, readAt: new Date(Math.min(measure.createdAt.getTime(), dates[0]?.getTime() ?? Infinity) - 1), workProduct: null },
      ...dates.map((readAt, index) => ({ value: index + 1, readAt, workProduct: null }))].sort((a, b) => a.readAt.getTime() - b.readAt.getTime());
  }
  const rows = await db
    .select({ value: facts.value, currency: facts.currency, readAt: facts.readAt, workProductId: facts.workProductId, sentOutAt: workProducts.sentOutAt, resultAfterHours: deliverableTypes.resultAfterHours })
    .from(facts)
    .leftJoin(workProducts, eq(workProducts.id, facts.workProductId))
    .leftJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .where(eq(facts.measureId, measureId));
  return rows.map((row) => ({
    value: Number(row.value),
    currency: row.currency,
    readAt: row.readAt,
    workProduct: row.workProductId ? { sentOutAt: row.sentOutAt, resultAfterHours: row.resultAfterHours } : null,
  }));
}

export interface MeasureValues {
  better: repo.MeasureRow["better"];
  readings: Reading[];
  combine: MeasureCombine & { measureWindowDays: number; settleDays: number };
  timezone: string;
}

/** Old financial definitions do not fix a currency. Their trends are comparable only with explicit, consistent source units. */
export function comparableLegacyUnits(values: MeasureValues, from: Date, now: Date): boolean {
  if (values.combine.unit !== "money_cents") return true;
  const settled = values.readings.filter(reading => reading.readAt <= now && isSettled(reading, values.combine.settleDays, now));
  const latest = values.combine.combine === "latest";
  const since = latest ? from : windowStart(from, values.combine.windowDays ?? values.combine.measureWindowDays);
  const currencies = new Set(settled.filter(reading => reading.readAt >= since).map(reading => reading.currency));
  if (latest) {
    const preceding = settled.filter(reading => reading.readAt < from).sort((a, b) => b.readAt.getTime() - a.readAt.getTime())[0];
    if (preceding) currencies.add(preceding.currency);
  }
  return currencies.size === 1 && !currencies.has(null) && !currencies.has(undefined);
}

/**
 * What the value of one measure of a function needs: its readings, the combine of its KPI row, its settle days and
 * the function's `measureWindowDays`. A measure with no KPI row uses `latest`. Null when the function does not
 * declare the measure.
 */
export async function measureValues(db: Executor, companyId: string, functionId: string, measureKey: string): Promise<MeasureValues | null> {
  const fn = await findFunction(db, companyId, functionId);
  if (!fn) return null;
  const [measure] = await repo.measuresByKeys(db, functionId, [measureKey]);
  if (!measure || measure.companyId !== companyId) return null;
  const organization = await findCompanyById(db, companyId);
  const { measureWindowDays } = pacingOf(fn.pacing, organization?.pacing);
  const kpi = await repo.findKpiByKey(db, companyId, functionId, measureKey);
  const kpiOfMeasure = kpi && kpi.measureId === measure.id ? kpi : null;
  let denominator: MeasureCombine["denominator"];
  if (kpiOfMeasure?.combine === "ratio" && kpiOfMeasure.ratioDenominatorMeasureId) {
    const below = await repo.findMeasure(db, companyId, kpiOfMeasure.ratioDenominatorMeasureId);
    if (below) denominator = { readings: await readingsOf(db, below), settleDays: below.settleDays };
  }
  return {
    better: measure.better,
    readings: await readingsOf(db, measure),
    combine: {
      combine: kpiOfMeasure?.combine ?? "latest",
      windowDays: kpiOfMeasure ? kpiOfMeasure.windowDays : null,
      measureWindowDays,
      settleDays: measure.settleDays,
      unit: measure.unit,
      ...(denominator ? { denominator } : {}),
    },
    timezone: measure.timezone,
  };
}

/** A null pin names a pre-classification goal. New goals store the immutable KPI row they approved. */
export async function namedMetric(db: Executor, companyId: string, functionId: string, key: string, pin?: string | null) {
  if (pin === null) return null;
  const kpi = pin ? await repo.findKpi(db, companyId, pin) : await repo.findKpiByKey(db, companyId, functionId, key);
  if (!kpi || kpi.businessFunctionId !== functionId || kpi.key !== key) return null;
  const measure = await repo.findMeasure(db, companyId, kpi.measureId);
  return measure && measure.businessFunctionId === functionId && classified(measure, kpi) ? { measure, kpi } : null;
}

export async function namedSeries(db: Executor, companyId: string, functionId: string, key: string, at: Date, range: { from?: string; to?: string } = {}, pin?: string | null) {
  const def = await namedMetric(db, companyId, functionId, key, pin);
  if (!def) return null;
  const series = await metricSeries(db, def.measure, def.kpi, { companyId, functionId, asOf: at, ...range });
  return { ...series, better: def.measure.better };
}

/** A named KPI can have a different key from the measure behind its readings. */
export async function improvesWhenHigher(db: Executor, companyId: string, functionId: string, key: string) {
  const metric = await namedMetric(db, companyId, functionId, key);
  const measure = metric?.measure ?? (await repo.measuresByKeys(db, functionId, [key]))[0];
  return measure?.better !== "lower";
}
