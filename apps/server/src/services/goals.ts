import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { goals, kpis, measures, type Database, type Executor } from "@hindsight-os/db";
import { EVIDENCE_NOTE_MAX, PACING_LABELS, pacingOf, type Goal, type RequestEffect, type GoalCreate, type GoalRead, type GoalStatus, type GoalWarning } from "@hindsight-os/shared";
import { requireTargetCurrency } from "./kpis";
import { findKpiByKey, findMeasure, measuresByKeys } from "../repos/facts";
import { metricSeries } from "./metric-series";
import { dayIn } from "./business-functions";
import { toActor } from "../db/actors";
import type { Logger } from "../log";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { findFunction, findFunctionForUpdate, type BusinessFunctionRow } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { addEvidenceWithin, dayOf, decideHypothesisWithin, findHypothesis, type HypothesisChange } from "./hypotheses";
import { isEarly, isSettled, namedMetric, namedSeries, measureValues, valueOn } from "./measure-value";
import type { PlanHook } from "./outcome-loop";
import { onGoalStatus, scheduleWarningsOf } from "./schedule";
import { requireOnTeam } from "./team-lead";

/**
 * The goals of a function (PRD 4.2). The lead writes them with `set_goal`, and ends them with `decide_goal`. Both acts
 * go through the rules in `held-acts.ts`. This file holds the reads and the writes that the acts share.
 */

export type GoalRow = typeof goals.$inferSelect;
/** The fields of a goal that `set_goal` changes on an active goal. */
export type GoalFields = { target?: number | undefined; endOn?: string | undefined; approach?: string | undefined };
export type GoalEnd = "met" | "missed" | "dropped";

const DAY_MS = 86_400_000;
const NOT_YOUR_TEAM = "This function is not the work of your team.";
const NO_START_VALUE = "The measure has no settled reading on the start day. Give the start value.";
const NOT_A_HYPOTHESIS = "Name an open hypothesis of this function: proposed or testing.";
const ENDS_BEFORE_START = "The end day must come after the start day of the goal.";
/** The statuses that count against `maxActiveGoals`. */
const COUNTED: readonly GoalStatus[] = ["proposed", "active"];

export function toGoal(row: GoalRow): Goal {
  return {
    id: row.id,
    companyId: row.companyId,
    businessFunctionId: row.businessFunctionId,
    hypothesisId: row.hypothesisId,
    measureKey: row.measureKey,
    metricKpiId: row.metricKpiId,
    startValue: row.startValue,
    target: row.target,
    startOn: row.startOn,
    endOn: row.endOn,
    shape: row.shape,
    approach: row.approach,
    status: row.status,
    decision: row.decision,
    planQuietSince: row.planQuietSince?.toISOString() ?? null,
    planQuietReason: row.planQuietReason ?? null,
    createdBy: toActor(row.createdByKind, row.createdById),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function findGoal(db: Executor, companyId: string, id: string, lock = false): Promise<GoalRow | null> {
  const query = db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.id, id))).limit(1);
  const [row] = lock ? await query.for("update") : await query;
  return row ?? null;
}

/**
 * The 409 when one more goal passes `maxActiveGoals` of the function. Active and proposed goals count. The caller holds
 * the lock on the function row, so two writes count one after the other.
 */
export async function requireRoomForGoal(tx: Executor, companyId: string, fn: BusinessFunctionRow): Promise<void> {
  const { maxActiveGoals } = pacingOf(fn.pacing, (await findCompanyById(tx, companyId))?.pacing);
  const counted = await tx
    .select({ id: goals.id })
    .from(goals)
    .where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), inArray(goals.status, [...COUNTED])));
  if (counted.length >= maxActiveGoals) {
    throw new ConflictError(
      `The function has ${counted.length} active and proposed goals. The setting "${PACING_LABELS.maxActiveGoals}" is ${maxActiveGoals}. End or drop a goal first, or ask the boss to change the setting.`,
      { code: "conflict", setting: "maxActiveGoals", limit: maxActiveGoals },
    );
  }
}

/** A 400 when the hypothesis is not an open hypothesis of the function. */
export async function requireOpenHypothesis(db: Executor, companyId: string, businessFunctionId: string, hypothesisId: string): Promise<void> {
  const hypothesis = await findHypothesis(db, companyId, hypothesisId);
  if (!hypothesis || hypothesis.businessFunctionId !== businessFunctionId || (hypothesis.status !== "proposed" && hypothesis.status !== "testing")) {
    throw new ValidationError(NOT_A_HYPOTHESIS, { field: "hypothesisId", hypothesisId });
  }
}

/** A 400 when a change puts the end day on or before the start day of the goal. */
export function requireEndAfterStart(row: Pick<GoalRow, "startOn">, fields: GoalFields): void {
  if (fields.endOn !== undefined && fields.endOn <= row.startOn) throw new ValidationError(ENDS_BEFORE_START, { field: "endOn", startOn: row.startOn });
}

/**
 * The start value of a new goal: the value of the measure on `startOn`, from settled readings (PRD 4.2). The value
 * is read at the end of the start day, or now when the day has not ended. With no value, the body must give one.
 * `measured` is true when the value came from the readings, and false when the body gave it (Task G3).
 */
export async function startValueOf(db: Executor, companyId: string, input: Pick<GoalCreate, "businessFunctionId" | "measureKey" | "startOn" | "startValue">, now: Date): Promise<{ value: number; measured: boolean }> {
  const kpi = await findKpiByKey(db, companyId, input.businessFunctionId, input.measureKey);
  const measure = kpi ? await findMeasure(db, companyId, kpi.measureId) : (await measuresByKeys(db, input.businessFunctionId, [input.measureKey]))[0];
  if (measure?.companyId === companyId) requireTargetCurrency(measure.unit, kpi?.calculation?.currency);
  const value = await measuredStartOf(db, companyId, input, now);
  if (value !== null) return { value, measured: true };
  if (input.startValue !== undefined) return { value: input.startValue, measured: false };
  throw new ValidationError(NO_START_VALUE, { field: "startValue" });
}

/** The value of the measure at the end of the start day, or now when the day has not ended. Null with no settled reading. */
async function measuredStartOf(db: Executor, companyId: string, input: Pick<GoalCreate, "businessFunctionId" | "measureKey" | "startOn">, now: Date): Promise<number | null> {
  const pin = "metricKpiId" in input ? (input.metricKpiId as string | null) : undefined;
  const def = await namedMetric(db, companyId, input.businessFunctionId, input.measureKey, pin);
  if (def) {
    const lastDay = dayIn(def.kpi.calculation!.timezone, now);
    const series = await metricSeries(db, def.measure, def.kpi, { companyId, functionId: input.businessFunctionId, asOf: now, to: input.startOn < lastDay ? input.startOn : lastDay });
    return series.metric.headline?.value ?? null;
  }
  const loaded = await measureValues(db, companyId, input.businessFunctionId, input.measureKey);
  const endOfDay = new Date(Date.parse(`${input.startOn}T00:00:00Z`) + DAY_MS - 1);
  const at = endOfDay.getTime() < now.getTime() ? endOfDay : now;
  return loaded ? valueOn(loaded.readings, loaded.combine, at, (reading, settleDays) => isSettled(reading, settleDays, now)) : null;
}

/** A goal whose start a late reading measured: the goal after the change, and the start before it. */
export interface StartMeasured {
  goal: GoalRow;
  from: number;
}

/**
 * Task G3: a reading of a measure arrived. Each proposed or active goal of that measure whose start was not measured
 * reads its start again. A goal that now finds a value takes it, and its start is measured from then on. A measured
 * start never changes. Only a goal an agent created is read again. `created_by_kind` records the creator, so a goal
 * from before the column, with a null flag, is read again only when an agent created it. A start a person gave stays.
 * Returns the goals that changed, so the caller can record each change.
 */
export async function measureGoalStartsWithin(tx: Executor, companyId: string, businessFunctionId: string, measureKey: string, now: Date): Promise<StartMeasured[]> {
  const open = await tx
    .select()
    .from(goals)
    .where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, businessFunctionId), or(eq(goals.measureKey, measureKey), inArray(goals.metricKpiId, tx.select({ id: kpis.id }).from(kpis).innerJoin(measures, eq(measures.id, kpis.measureId)).where(and(eq(kpis.companyId, companyId), eq(kpis.businessFunctionId, businessFunctionId), eq(measures.key, measureKey))))), inArray(goals.status, ["proposed", "active"]), eq(goals.createdByKind, "agent"), or(isNull(goals.startMeasured), eq(goals.startMeasured, false))));
  const changed: StartMeasured[] = [];
  for (const goal of open) {
    const value = await measuredStartOf(tx, companyId, goal, now);
    if (value === null) continue;
    const [updated] = await tx
      .update(goals)
      .set({ startValue: value, startMeasured: true, updatedAt: now })
      .where(and(eq(goals.id, goal.id), or(isNull(goals.startMeasured), eq(goals.startMeasured, false))))
      .returning();
    if (updated) changed.push({ goal: updated, from: goal.startValue });
  }
  return changed;
}

/**
 * The warnings of a goal. The server warns and does not refuse (PRD 4.2). `ends-before-results` says the goal ends
 * before the result of its last planned work can be read.
 */
export async function goalWarningsOf(db: Executor, companyId: string, goal: Pick<GoalRow, "id" | "endOn">): Promise<GoalWarning[]> {
  return scheduleWarningsOf(db, companyId, goal);
}

/** True when the fields write nothing new on the goal. */
export function sameFields(row: Pick<GoalRow, "target" | "endOn" | "approach">, fields: GoalFields): boolean {
  return (fields.target === undefined || fields.target === row.target) && (fields.endOn === undefined || fields.endOn === row.endOn) && (fields.approach === undefined || fields.approach === row.approach);
}

/** The fields of two asks in one. The later ask wins on each field it gives. */
export const mergeFields = (earlier: GoalFields | null, later: GoalFields | null): GoalFields | null => (earlier || later ? { ...(earlier ?? {}), ...(later ?? {}) } : null);

/** What a write of a goal did. */
export interface GoalWritten {
  goal: Goal;
  /** `status` when the status changed, `changed` when only the fields changed, null when nothing changed. */
  event: "status" | "changed" | null;
}

/**
 * The yes to `set_goal`, or the act with no rule. A proposed goal becomes active with the fields. An active goal takes
 * the fields. A goal with another status is not changed, and the throw becomes the request's error. A goal that
 * becomes active moves its hypothesis from `proposed` to `testing`. The caller holds the function lock.
 */
export async function applyGoalWithin(tx: Executor, companyId: string, goalId: string, fields: GoalFields | null, plan?: PlanHook): Promise<GoalWritten> {
  const row = await findGoal(tx, companyId, goalId, true);
  if (!row) throw new Error("That goal no longer exists, so it did not change.");
  if (row.status !== "proposed" && row.status !== "active") throw new Error(`The goal is ${row.status} now, so it did not change.`);
  if (fields) requireEndAfterStart(row, fields);
  const activates = row.status === "proposed";
  if (activates) {
    // A goal tests an open hypothesis. A hypothesis decided while the request waited declines the new goal.
    const hypothesis = await findHypothesis(tx, companyId, row.hypothesisId);
    if (hypothesis?.status !== "proposed" && hypothesis?.status !== "testing") {
      const declined = await declineGoalWithin(tx, companyId, row.id, plan);
      return { goal: declined ?? toGoal(row), event: declined ? "status" : null };
    }
  }
  if (!activates && (!fields || sameFields(row, fields))) return { goal: toGoal(row), event: null };
  const [updated] = await tx
    .update(goals)
    // PRD 4.6: a change to the goal clears planQuietSince, so the next daily check reads the goal again.
    .set({ status: "active", ...(fields?.target !== undefined ? { target: fields.target } : {}), ...(fields?.endOn !== undefined ? { endOn: fields.endOn } : {}), ...(fields?.approach !== undefined ? { approach: fields.approach } : {}), ...(activates ? {} : { planQuietSince: null, planQuietReason: null }), updatedAt: new Date() })
    .where(eq(goals.id, row.id))
    .returning();
  if (activates) {
    await onGoalStatus(tx, companyId, row.id, "proposed", "active", new Date());
    const hypothesis = await findHypothesis(tx, companyId, row.hypothesisId);
    if (hypothesis?.status === "proposed") {
      const change: HypothesisChange = { status: "testing", decision: null, evidence: [] };
      await decideHypothesisWithin(tx, companyId, hypothesis.id, change, dayOf(new Date()));
    }
  }
  return { goal: toGoal(updated!), event: activates ? "status" : "changed" };
}

/**
 * The no to a new goal: a proposed goal becomes declined. Null when the goal is not proposed, so nothing changed.
 * `plan` opens "Plan the schedule" when the goal had scheduled work.
 */
export async function declineGoalWithin(tx: Executor, companyId: string, goalId: string, plan?: PlanHook): Promise<Goal | null> {
  const row = await findGoal(tx, companyId, goalId, true);
  if (!row || row.status !== "proposed") return null;
  const [updated] = await tx.update(goals).set({ status: "declined", updatedAt: new Date() }).where(eq(goals.id, row.id)).returning();
  await onGoalStatus(tx, companyId, row.id, "proposed", "declined", new Date(), plan);
  return toGoal(updated!);
}

/**
 * PRD 4.2: a request for a new goal ended with no decision. The agent withdrew it, or its task closed. The goal is
 * declined, as a person's no declines it. Its hypothesis does not change. A request to change an active goal changes
 * nothing. The caller holds the lock on each request, so the lock on the function comes second.
 */
export async function declineUndecidedGoalsWithin(tx: Executor, companyId: string, effects: readonly (RequestEffect | null | undefined)[], plan?: PlanHook): Promise<void> {
  for (const effect of effects) {
    if (effect?.kind !== "set_goal" || effect.change !== null) continue;
    await findFunctionForUpdate(tx, companyId, effect.businessFunctionId);
    await declineGoalWithin(tx, companyId, effect.goalId, plan);
  }
}

/** A 409 unless the goal is active. Only an active goal ends. */
export function requireActive(row: Pick<GoalRow, "id" | "status">): void {
  if (row.status !== "active") throw new ConflictError(`The goal is ${row.status}. Only an active goal ends.`, { code: "conflict", goalId: row.id, status: row.status });
}

/**
 * The end of a goal: met, missed or dropped, with the reason. A met goal adds evidence for its hypothesis, a missed
 * goal adds evidence against it. A dropped goal says nothing about the hypothesis. The caller holds the function lock.
 */
export async function endGoalWithin(tx: Executor, companyId: string, goalId: string, status: GoalEnd, reason: string, plan?: PlanHook, log?: Pick<Logger, "warn">): Promise<Goal> {
  const row = await findGoal(tx, companyId, goalId, true);
  if (!row) throw new NotFoundError("Goal not found", { goalId });
  requireActive(row);
  const [updated] = await tx.update(goals).set({ status, decision: reason, updatedAt: new Date() }).where(eq(goals.id, row.id)).returning();
  await onGoalStatus(tx, companyId, row.id, row.status, status, new Date(), plan);
  if (status !== "dropped") {
    const note = `${status === "met" ? "For: the goal was met." : "Against: the goal was missed."} ${reason}`.slice(0, EVIDENCE_NOTE_MAX);
    const linked = await addEvidenceWithin(tx, companyId, row.hypothesisId, { kind: "goal", ref: row.id, note });
    if (!linked) log?.warn("the ended goal was not linked to its hypothesis", { companyId, goalId: row.id, hypothesisId: row.hypothesisId });
  }
  return toGoal(updated!);
}

/** True when the goal expects a change of the same percent each day. A compound goal through 0 or a negative value has a linear line. */
export const hasCompoundLine = (goal: Pick<GoalRow, "startValue" | "target" | "shape">): boolean => goal.shape === "compound" && goal.startValue > 0 && goal.target > 0;

/**
 * The value of the measure of a goal now, from settled readings, and its newest readings, the newest first, at most
 * `limit`. The lead and the boss judge the goal from them. The server does not.
 */
export async function goalReadings(db: Executor, companyId: string, row: Pick<GoalRow, "businessFunctionId" | "measureKey" | "metricKpiId">, now: Date, limit: number): Promise<{ current: number | null; readings: Array<NonNullable<GoalRead["latestReading"]>> }> {
  const series = await namedSeries(db, companyId, row.businessFunctionId, row.measureKey, now, {}, row.metricKpiId);
  if (series) {
    const readings = series.observedPoints.map(p => ({ value: p.value, readAt: p.readAt, early: false })).reverse().slice(0, limit);
    return { current: series.metric.headline?.value ?? null, readings };
  }
  const loaded = await measureValues(db, companyId, row.businessFunctionId, row.measureKey);
  if (!loaded) return { current: null, readings: [] };
  const newest = loaded.readings.filter((reading) => reading.readAt.getTime() <= now.getTime()).sort((a, b) => b.readAt.getTime() - a.readAt.getTime()).slice(0, limit);
  return {
    current: valueOn(loaded.readings, loaded.combine, now, (reading, settleDays) => isSettled(reading, settleDays, now)),
    readings: newest.map((reading) => ({ value: reading.value, readAt: reading.readAt.toISOString(), early: isEarly(reading.workProduct, reading.readAt) })),
  };
}

/** The numbers of the measure of a goal now: its value from settled readings, and its newest reading. */
export async function goalNumbers(db: Executor, companyId: string, row: Pick<GoalRow, "businessFunctionId" | "measureKey" | "metricKpiId">, now: Date): Promise<Pick<GoalRead, "current" | "latestReading">> {
  const { current, readings } = await goalReadings(db, companyId, row, now, 1);
  return { current, latestReading: readings[0] ?? null };
}

/** The numbers of a goal that does not run. */
export const NO_NUMBERS: Pick<GoalRead, "current" | "latestReading"> = { current: null, latestReading: null };

export interface GoalServiceDeps {
  db: Database;
  now?: () => Date;
}

export function createGoalService(deps: GoalServiceDeps) {
  const { db } = deps;
  const clock = deps.now ?? (() => new Date());

  return {
    /** The goals of a function, the oldest first, each with the numbers of its measure now and its warnings. `status` keeps only that status. An agent of another team gets 403. */
    async listForAgent(companyId: string, agentId: string, businessFunctionId: string, status?: GoalStatus): Promise<GoalRead[]> {
      const fn = await findFunction(db, companyId, businessFunctionId);
      if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId });
      await requireOnTeam(db, companyId, fn.id, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: fn.id, agentId }));
      const rows = await db
        .select()
        .from(goals)
        .where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), ...(status ? [eq(goals.status, status)] : [])))
        .orderBy(goals.createdAt, goals.id);
      const now = clock();
      const open = (row: GoalRow) => row.status === "active" || row.status === "proposed";
      return Promise.all(rows.map(async (row) => ({ ...toGoal(row), ...(row.status === "active" ? await goalNumbers(db, companyId, row, now) : NO_NUMBERS), warnings: open(row) ? await goalWarningsOf(db, companyId, row) : [] })));
    },
  };
}

export type GoalService = ReturnType<typeof createGoalService>;
