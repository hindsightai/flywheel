import { authorizeMutation } from "../auth/run-authority";
import { newId, type Database, type Executor } from "@hindsightai/db";
import type { Kpi, KpiDefine, KpiEvaluation, KpiReading, KpiTargetSet, MeasureUnit, ProgressQuery } from "@hindsightai/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { RequestActor } from "../auth/current-actor";
import { findCompanyById } from "../repos/companies";
import * as repo from "../repos/facts";
import { classified, metricSeries } from "./metric-series";
import { dayIn } from "./business-functions";
import { requireLeadWhenAgent } from "./team-lead";

export interface KpiServiceDeps {
  db: Database;
  log: Logger;
  now?: () => Date;
}

const DAY_MS = 86_400_000;

/** The oldest reading a window admits. A fact one second before this is outside it. */
export function windowStart(now: Date, windowDays: number): Date {
  return new Date(now.getTime() - windowDays * DAY_MS);
}

/** What a KPI reads when nothing has read it. Null and not zero: zero is a number somebody could act on. */
export const NEVER_READ: KpiEvaluation = { value: null, readAt: null, source: null, verified: false, factCount: 0 };

/**
 * The facts in the window, combined.
 *
 * `latest` takes the newest. `sum` adds them. `average` divides the sum by the count. `ratio` divides this
 * measure's sum by the denominator measure's sum, and answers null when the denominator is zero, because a
 * ratio over nothing is not a number anybody can act on.
 *
 * A `ratio` whose measure is a percent answers percent points. 3 invoices of 4 reads 75. Every percent value
 * this product stores is percent points, because that is what a page reports and what a tile prints. A
 * fraction here prints "0.8%" for a number that is three quarters.
 */
export function combineValues(combine: Kpi["combine"], values: number[], denominator: number[], unit: MeasureUnit = "count"): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  if (combine === "latest") return values[0] ?? null;
  if (combine === "sum") return total;
  if (combine === "average") return total / values.length;
  const below = denominator.reduce((sum, value) => sum + value, 0);
  if (denominator.length === 0 || below === 0) return null;
  return (total / below) * (unit === "percent" ? 100 : 1);
}

/**
 * The KPI that reads one measure.
 *
 * `latest` over thirty days. A reading is the newest number somebody read, and the tile shows the time beside
 * it, so the reader judges for themselves how old it is. The window drops a reading too old to mean anything;
 * it is not a rule about how fresh a number has to be before it may appear.
 */
export function kpiOf(measure: { id: string; key: string; name: string }, position: number): KpiDefine {
  return {
    key: measure.key,
    name: measure.name,
    measureId: measure.id,
    windowDays: 30,
    combine: "latest",
    ratioDenominatorMeasureId: null,
    dependsOn: [],
    target: null,
    baseline: null,
    baselineAt: null,
    targetBy: null,
    position,
  };
}

/** A target outlives a reporting window. Its monetary unit must stay the same as new observations arrive. */
export function requireTargetCurrency(unit: MeasureUnit, currency?: string) {
  if (unit === "money_cents" && !currency) {
    throw new ValidationError("Choose a metric with a fixed reporting currency before setting a monetary goal or target.", { field: "currency" });
  }
}

/** One KPI, from one measure. A ratio needs the measure it divides by, and both must be in this company. */
export async function defineKpiWithin(tx: Executor, companyId: string, functionId: string, input: KpiDefine): Promise<Kpi> {
  const measure = await repo.findMeasure(tx, companyId, input.measureId);
  if (!measure) throw new NotFoundError("Measure not found in this organization", { field: "measureId", measureId: input.measureId });
  if (measure.businessFunctionId !== functionId) throw new ValidationError("The measure belongs to another function.", { field: "measureId" });
  const calculation = input.calculation;
  if (input.target !== null || input.baseline !== null) requireTargetCurrency(measure.unit, calculation?.currency);
  if (calculation) {
    const meaning = measure.meaning;
    if (!meaning || calculation.unit !== measure.unit) throw new ValidationError("Give the meaning and unit of the measure this calculation reads.", { field: "calculation" });
    if (calculation.kind === "period_sum" && !["event", "period_total"].includes(meaning.reading)) {
      throw new ValidationError("A period sum requires distinct events or period totals.", { field: "calculation" });
    }
    if (calculation.kind === "checkpoint_median" && (meaning.subject !== "work_product" || meaning.reading !== "cumulative_snapshot")) {
      throw new ValidationError("A checkpoint compares cumulative readings of individual work products.", { field: "calculation" });
    }
    if (calculation.kind === "weighted_percentage" && calculation.unit !== "percent") {
      throw new ValidationError("A weighted percentage requires percent values with a sample size.", { field: "calculation" });
    }
  }
  if (input.combine === "ratio" && !input.ratioDenominatorMeasureId) {
    throw new ValidationError("A ratio names the measure it divides by", { field: "ratioDenominatorMeasureId" });
  }
  if (input.ratioDenominatorMeasureId && (await repo.findMeasure(tx, companyId, input.ratioDenominatorMeasureId))?.businessFunctionId !== functionId) {
    throw new NotFoundError("Measure not found in this organization", { field: "ratioDenominatorMeasureId", measureId: input.ratioDenominatorMeasureId });
  }
  try {
    const row = await repo.insertKpi(tx, {
      id: newId(),
      companyId,
      businessFunctionId: functionId,
      key: input.key,
      name: input.name,
      measureId: measure.id,
      windowDays: input.windowDays,
      calculation: input.calculation ?? null,
      combine: input.combine,
      ratioDenominatorMeasureId: input.ratioDenominatorMeasureId,
      dependsOn: input.dependsOn,
      target: input.target === null ? null : String(input.target),
      baseline: input.baseline === null ? null : String(input.baseline),
      baselineAt: input.baselineAt,
      targetBy: input.targetBy,
      position: input.position,
    });
    return repo.toKpi(row);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError(`This function already has a number called ${input.key}`, { field: "key" });
    throw err;
  }
}

/**
 * Reading a KPI.
 *
 * Every tile says when the number was read, so the evaluation carries the newest fact's time beside its value.
 * A tile with no fact says it has never been read and names what would fill it.
 *
 * `verified` is false while an agent's word is behind the number. It covers two cases: a fact inside the
 * window with source `agent`, and the newest fact of any measure the KPI depends on. The second is what makes
 * a count honest: percent of invoices paid with no human touch is counted from our own rows, and it means
 * nothing until the bank confirmed the money arrived.
 */
export function createKpiService(deps: KpiServiceDeps) {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  /**
   * What one KPI reads. The window is read from the clock at call time, so a tile is never cached.
   *
   * The measure comes in from `readingsOf`, which has already read it, and is read here for `evaluate`. The
   * unit decides how a ratio answers, so the combine cannot be done without it.
   */
  async function evaluateRow(kpi: repo.KpiRow, loaded?: repo.MeasureRow, query: ProgressQuery = {}): Promise<KpiEvaluation> {
    const measure = loaded ?? (await repo.findMeasure(db, kpi.companyId, kpi.measureId));
    if (!measure) throw new NotFoundError("Measure not found in this organization", { kpiId: kpi.id, measureId: kpi.measureId });
    if (classified(measure, kpi)) {
      const series = await metricSeries(db, measure, kpi, { ...query, companyId: kpi.companyId, functionId: kpi.businessFunctionId, asOf: now() });
      return { value: series.metric.headline?.value ?? null, readAt: series.lastReadAt, verified: series.verified, factCount: series.factCount, source: series.source, metric: series.metric };
    }
    const since = windowStart(now(), kpi.windowDays);
    const rows = await repo.factsSince(db, kpi.measureId, since);
    if (rows.length === 0) return NEVER_READ;
    const newest = rows[0]!;
    const denominator = kpi.ratioDenominatorMeasureId ? await repo.factsSince(db, kpi.ratioDenominatorMeasureId, since) : [];
    const value = combineValues(
      kpi.combine,
      rows.map((row) => Number(row.value)),
      denominator.map((row) => Number(row.value)),
      measure.unit,
    );
    let verified = !rows.some((row) => row.source === "agent") && !denominator.some((row) => row.source === "agent");
    if (verified && kpi.dependsOn.length > 0) {
      const depended = await repo.measuresByKeys(db, kpi.businessFunctionId, kpi.dependsOn);
      for (const measure of depended) {
        const latest = await repo.newestFact(db, measure.id);
        // A measure this number rests on that nothing has read is not a verified number either.
        if (!latest || latest.source === "agent") {
          verified = false;
          break;
        }
      }
      // A key naming no measure in this function leaves the number unverified rather than quietly verified.
      if (depended.length !== kpi.dependsOn.length) verified = false;
    }
    return { value, readAt: newest.readAt.toISOString(), source: newest.source, verified, factCount: rows.length };
  }

  return {
    defineWithin: defineKpiWithin,

    async define(companyId: string, functionId: string, input: KpiDefine): Promise<Kpi> {
      await requireCompany(companyId);
      const kpi = await db.transaction((tx) => defineKpiWithin(tx, companyId, functionId, input));
      log.info("kpi defined", { companyId, businessFunctionId: functionId, kpiId: kpi.id, key: kpi.key });
      return kpi;
    },

    /**
     * The lead sets the target of one number and the day to reach it.
     *
     * The start value is the newest reading of the whole function (no work product, no labels; a task may be set). Its day
     * is that reading's day in the measure's time zone. The function has no activity log, so the reason goes to
     * the server log. Two calls at the same time keep the last one.
     */
    async setTarget(companyId: string, input: KpiTargetSet, actor: RequestActor): Promise<Kpi> {
      await requireCompany(companyId);
      return db.transaction(async tx => {
        await authorizeMutation(tx, actor, { companyId, functionIds: [input.businessFunctionId], standing: true });
        await requireLeadWhenAgent(tx, companyId, input.businessFunctionId, actor, input.reason);
        const kpi = await repo.findKpiByKey(tx, companyId, input.businessFunctionId, input.measureKey);
        if (!kpi) throw new NotFoundError("This function does not report that number.", { field: "measureKey", measureKey: input.measureKey });
        const measure = await repo.findMeasure(tx, companyId, kpi.measureId);
        if (measure) requireTargetCurrency(measure.unit, kpi.calculation?.currency);
        if (measure && classified(measure, kpi)) {
          const result = await metricSeries(tx, measure, kpi, { companyId, functionId: input.businessFunctionId, asOf: now() });
          const baseline = result.metric.headline;
          if (!baseline) throw new ConflictError("Read the number before you set a target.", { field: "measureKey", measureKey: input.measureKey });
          if (input.targetBy <= baseline.day) throw new ValidationError("Choose a day after the start value was read.", { field: "targetBy" });
          return repo.toKpi(await repo.updateKpiTarget(tx, kpi.id, { target: String(input.target), baseline: String(baseline.value), baselineAt: baseline.day, targetBy: input.targetBy }));
        }
        const newest = await repo.newestFunctionFact(tx, kpi.measureId);
        if (!newest) throw new ConflictError("Read the number before you set a target.", { field: "measureKey", measureKey: input.measureKey });
        const baselineAt = dayIn(measure?.timezone ?? "UTC", newest.readAt);
        if (input.targetBy <= baselineAt) throw new ValidationError("Choose a day after the start value was read.", { field: "targetBy" });
        const row = await repo.updateKpiTarget(tx, kpi.id, { target: String(input.target), baseline: String(Number(newest.value)), baselineAt, targetBy: input.targetBy });
        log.info("kpi target set", { companyId, businessFunctionId: input.businessFunctionId, kpiId: kpi.id, key: kpi.key, target: input.target, targetBy: input.targetBy, actor: `${actor.kind}:${actor.id}`, reason: input.reason });
        return repo.toKpi(row);
      });
    },

    /** What one KPI reads: the value, when it was read, what read it, and whether anything verified it. */
    async evaluate(companyId: string, kpiId: string, query: ProgressQuery = {}): Promise<KpiEvaluation> {
      await requireCompany(companyId);
      const kpi = await repo.findKpi(db, companyId, kpiId);
      if (!kpi) throw new NotFoundError("KPI not found", { companyId, kpiId });
      return evaluateRow(kpi, undefined, query);
    },

    /** Every KPI of one function with its reading. One request fills a dashboard card. */
    async readingsOf(companyId: string, functionId: string, query: ProgressQuery = {}): Promise<KpiReading[]> {
      await requireCompany(companyId);
      const rows = (await repo.listKpis(db, companyId, functionId)).filter(row => !query.metricKey || row.key === query.metricKey);
      if (rows.length === 0) return [];
      const measures = await repo.measuresByIds(db, [...new Set(rows.map((row) => row.measureId))]);
      const byId = new Map(measures.map((measure) => [measure.id, measure]));
      const readings: KpiReading[] = [];
      for (const row of rows) {
        const measure = byId.get(row.measureId);
        if (!measure) throw new NotFoundError("Measure not found in this organization", { kpiId: row.id, measureId: row.measureId });
        readings.push({
          kpi: repo.toKpi(row),
          measureKey: measure.key,
          measureName: measure.name,
          unit: measure.unit,
          from: measure.fromName,
          // What is meant to read it. A tile nothing has read says what would fill it from this alone.
          measureSource: measure.source,
          reading: await evaluateRow(row, measure, query),
        });
      }
      return readings;
    },
  };
}

export type KpiService = ReturnType<typeof createKpiService>;
