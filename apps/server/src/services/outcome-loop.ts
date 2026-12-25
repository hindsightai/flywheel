import { authorizeMutation } from "../auth/run-authority";
import { PLAN_ROUTINE_KEY } from "./kept-routines";
import { functionDefinition } from "../repos/function-definition";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, max, notInArray, or } from "drizzle-orm";
import { businessFunctions, deliverableTypes, facts, goals, measures, northStarDays, routineRuns, routines, runs, tasks, workProducts, type Database, type Executor } from "@hindsightai/db";
import { betterOf, pacingOf, type Goal, type GoalStatus, type PacingSettings, type PlanNeeds, type TaskStatus } from "@hindsightai/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findFunction, findFunctionForUpdate, type BusinessFunctionRow } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { leadOfFunction } from "../repos/function-of-task";
import { dayIn } from "./business-functions";
import { findGoal, goalReadings, toGoal, type GoalRow } from "./goals";
import { hoursAfterSentOut, isEarly } from "./measure-value";
import { activeNorthStarOf, northStarValuesWithin } from "./north-stars";
import { numberWords } from "./number-words";
import { endOfDay, zoneOf } from "./schedule";
import { requireOnTeam } from "./team-lead";
import type { TaskService } from "./tasks";
import { factsDescription, type Fact } from "./triggered-tasks";

/**
 * When the lead plans. The routine "Plan the schedule" that the server keeps for
 * each function opens the task. It runs once a day, and soon after a goal with scheduled work is declined or dropped.
 * The lead reads the reasons with `read_plan_needs`: an active goal with no work in its cover window, a result check
 * that finished after the lead's last plan run, or a goal that ended with work in backlog. The lead answers each goal
 * with `schedule_work`, or with `hold_plan` and a reason. The daily check writes the value of the north star and
 * opens the review of each goal that ended. The hourly check opens the review of the strategy.
 */

export const PLAN_TITLE = "Plan the schedule";
/** The task a goal opens on its end day. */
export const GOAL_REVIEW_TITLE = "Review the goal";
/** The task the strategy review opens. */
export const STRATEGY_REVIEW_TITLE = "Review the strategy";
/** The skill with the method of both reviews. */
const REVIEW_SKILL = "reviewing-the-strategy";
const NOT_YOUR_TEAM = "This function is not the work of your team.";
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** The most readings of a measure that a review gives for one goal. */
const READINGS_IN_A_REVIEW = 5;
/** The most work products that a strategy review lists. It gives the count of the others. */
const WORK_IN_A_REVIEW = 20;

/** Open work that covers the window when it is in it. A scheduled task covers it only when it starts in the window. */
const COVERING: readonly TaskStatus[] = ["todo", "in_progress", "in_review", "blocked"];
const CLOSED: readonly TaskStatus[] = ["done", "cancelled"];

/** Why the lead plans. Each reason names its goal, so the task can name each goal. */
export type PlanReason =
  | { kind: "no-work"; goalId: string; windowEnd: string }
  | { kind: "result-read"; taskId: string; title: string; goalId: string | null; finishedAt: Date }
  | { kind: "goal-ended"; goalId: string; status: "declined" | "dropped"; tasks: number; inBacklog?: true }
  | { kind: "more-results"; goalId: null; count: number };

/** The refusal of `read_plan_needs` for an agent that may not read the reasons. */
export const ONLY_THE_PLANNER = "Only the lead, or the agent of Plan the schedule, reads why the team needs a plan.";

/** The reasons to plan, and the active goals of the function. */
export type PlanReasons = { reasons: PlanReason[]; goals: Goal[] };

/**
 * The goal's status functions call it when a goal with scheduled work ends. It runs the function's routine
 * "Plan the schedule" soon, with the reasons, on the caller's transaction.
 */
export type PlanHook = (tx: Executor, companyId: string, businessFunctionId: string, reasons: readonly PlanReason[], now: Date) => Promise<void>;

/** The day `days` after `day`. */
const addDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The last day of the cover window: the earlier of today plus `planAheadDays` and the goal's end day. */
export function coverWindowEnd(goal: { endOn: string }, today: string, settings: Pick<PacingSettings, "planAheadDays">): string {
  const ahead = addDays(today, settings.planAheadDays);
  return goal.endOn < ahead ? goal.endOn : ahead;
}

/**
 * True when an active goal has no work in its cover window. Work in the window is a task for the goal that is
 * todo, in progress, in review or blocked, or scheduled with a start on or before the last day of the window. A goal
 * with `planQuietSince` set needs no plan. A goal past its end day needs none: its review plans it.
 */
export function needsPlan(
  goal: { status: GoalStatus; endOn: string; planQuietSince: string | Date | null },
  work: ReadonlyArray<{ status: TaskStatus; startsAt: string | Date | null }>,
  today: string,
  settings: Pick<PacingSettings, "planAheadDays">,
  timezone = "UTC",
): boolean {
  if (goal.status !== "active" || goal.planQuietSince !== null || goal.endOn < today) return false;
  const end = endOfDay(coverWindowEnd(goal, today, settings), timezone);
  const covers = work.some((task) => COVERING.includes(task.status) || (task.status === "scheduled" && task.startsAt !== null && new Date(task.startsAt).getTime() < end));
  return !covers;
}

/** A goal in words, as the plan task names it. */
const goalWords = (goal: Pick<Goal, "id" | "measureKey" | "target" | "endOn" | "approach">): string => `Goal ${goal.id}: ${goal.measureKey} to ${goal.target} by ${goal.endOn}. Approach: ${goal.approach}`;

/** One reason in words. The plan hook writes these lines on the open task of the routine. */
export function reasonWords(reason: PlanReason): string {
  switch (reason.kind) {
    case "no-work":
      return `Goal ${reason.goalId} has no work on the schedule up to ${reason.windowEnd}.`;
    case "result-read":
      return `The result check "${reason.title}" finished at ${reason.finishedAt.toISOString()}${reason.goalId ? ` for goal ${reason.goalId}` : ""}. Read its readings before you plan.`;
    case "goal-ended":
      return reason.inBacklog
        ? `Goal ${reason.goalId} is ${reason.status}. Its ${reason.tasks} tasks in backlog wait for your answer. Keep, move or cancel each one.`
        : `Goal ${reason.goalId} is ${reason.status}. Its ${reason.tasks} scheduled tasks moved to backlog. Keep, move or cancel each one.`;
    case "more-results":
      return `${reason.count} more result checks finished. Read them on the task list.`;
  }
}

/** The newest reading of one measure of a work product. `early` is the hours after the work product went out, for an early reading. */
type GoalWorkReading = { measureKey: string; value: number; readAt: Date; early: number | null };
/** What the goal review lists for one work product of the goal: its title and its newest reading of each measure. */
type GoalWorkResult = { workProductId: string; title: string; readings: readonly GoalWorkReading[] };

/** The numbers of a goal in words, as a review task gives them. The lead judges the goal from them. */
const numbersWords = (numbers: Awaited<ReturnType<typeof goalReadings>>): string =>
  `Value now: ${numbers.current === null ? "no settled reading yet" : numberWords(numbers.current)}. Latest readings: ${numbers.readings.length > 0 ? numbers.readings.map((reading) => `${numberWords(reading.value)} on ${reading.readAt.slice(0, 10)}${reading.early ? ", an early reading" : ""}`).join("; ") : "none yet"}.`;

/** True when the time between 2 strategy reviews passed since `since`: the last review, or the day the plan was accepted. */
export const reviewIsDue = (since: Date, now: Date, settings: Pick<PacingSettings, "reviewsPerWeek">): boolean => now.getTime() - since.getTime() >= WEEK_MS / settings.reviewsPerWeek;

/**
 * True when the met goals did not move the north star. `ended` holds the goals that ended met or missed since the
 * last review. Each one was met, and the trend of the north star's first measure is 0 or goes the wrong way.
 */
export function metDidNotMove(higherIsBetter: boolean, ended: ReadonlyArray<{ status: GoalStatus }>, trend: number | null): boolean {
  if (ended.length === 0 || trend === null || ended.some((goal) => goal.status !== "met")) return false;
  // The right sign is the direction in which the measure gets better.
  return trend === 0 || Math.sign(trend) !== (higherIsBetter ? 1 : -1);
}

export interface OutcomeLoopDeps {
  db: Database;
  log: Logger;
  tasks: Pick<TaskService, "addCommentInTx" | "openTriggered">;
  now?: () => Date;
}

/** The day of a function lives in `schedule.ts`. Other modules import it from here. */
export { zoneOf };

export function createOutcomeLoop(deps: OutcomeLoopDeps) {
  const { db, log } = deps;
  const clock = deps.now ?? (() => new Date());

  /**
   * The value of the day: one `north_star_days` row for the active north star. A second run on the same day writes the
   * same row again.
   */
  async function writeValues(tx: Executor, companyId: string, fn: Parameters<typeof northStarValuesWithin>[2], today: string, now: Date): Promise<void> {
    const northStar = await activeNorthStarOf(tx, companyId, fn.id);
    if (!northStar) return;
    // The daily row holds the first measure of the north star.
    const read = await northStarValuesWithin(tx, companyId, fn, northStar, now);
    const values = { current: read.measures[0]!.current, trend: read.measures[0]!.trend };
    await tx.insert(northStarDays).values({ northStarId: northStar.id, day: today, ...values }).onConflictDoUpdate({ target: [northStarDays.northStarId, northStarDays.day], set: values });
  }

  /** On its end day, an active goal opens one "Review the goal" for the lead, with the wake `goal_ended`. */
  async function reviewEndedGoals(tx: Executor, companyId: string, businessFunctionId: string, leadId: string, active: readonly GoalRow[], today: string, zone: string, now: Date) {
    for (const goal of active) {
      if (goal.endOn > today) continue;
      // A review opened on or after the current endOn covers this end. A goal whose endOn moved later gets a new one.
      const [last] = await tx.select({ createdAt: tasks.createdAt }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goal.id), eq(tasks.openedWith, "goal_ended"))).orderBy(desc(tasks.createdAt)).limit(1);
      if (last && dayIn(zone, last.createdAt) >= goal.endOn) continue;
      const products = await tx
        .selectDistinct({ id: workProducts.id, title: workProducts.title, sentOutAt: workProducts.sentOutAt, resultAfterHours: deliverableTypes.resultAfterHours })
        .from(tasks)
        .innerJoin(workProducts, eq(workProducts.id, tasks.workProductId))
        .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
        .where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goal.id)));
      const ids = products.map((wp) => wp.id);
      const read = ids.length > 0 ? await tx.select({ workProductId: facts.workProductId, measureKey: measures.key, value: facts.value, readAt: facts.readAt }).from(facts).innerJoin(measures, eq(measures.id, facts.measureId)).where(inArray(facts.workProductId, ids)).orderBy(desc(facts.readAt)) : [];
      const results: GoalWorkResult[] = products.map((wp) => {
        const newest = new Map<string, GoalWorkReading>();
        for (const r of read) if (r.workProductId === wp.id && !newest.has(r.measureKey)) newest.set(r.measureKey, { measureKey: r.measureKey, value: Number(r.value), readAt: r.readAt, early: isEarly(wp, r.readAt) ? hoursAfterSentOut(wp.sentOutAt, r.readAt) : null });
        return { workProductId: wp.id, title: wp.title, readings: [...newest.values()] };
      });
      const notStarted = await tx.select({ id: tasks.id, title: tasks.title, startsAt: tasks.startsAt }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goal.id), eq(tasks.status, "scheduled"))).orderBy(asc(tasks.startsAt), asc(tasks.id));
      const review = toGoal(goal);
      const made = await deps.tasks.openTriggered(tx, {
        companyId,
        businessFunctionId,
        agentId: leadId,
        title: GOAL_REVIEW_TITLE,
        start: { wake: "goal_ended" },
        links: { goalId: goal.id },
        facts: [
          ["Goal", goal.id],
          ["Measure", review.measureKey],
          ["Start value", numberWords(review.startValue)],
          ["Target", numberWords(review.target)],
          ["Start day", review.startOn],
          ["End day", review.endOn],
          ["Approach", JSON.stringify(review.approach)],
          ["Numbers of the measure", numbersWords(await goalReadings(tx, companyId, goal, now, READINGS_IN_A_REVIEW))],
          [
            "Work products of the goal",
            results.length > 0
              ? results.map((wp) => `${JSON.stringify(wp.title)} (workProductId ${wp.workProductId}): ${wp.readings.length > 0 ? wp.readings.map((r) => `${r.measureKey} ${numberWords(r.value)} on ${r.readAt.toISOString().slice(0, 10)}${r.early === null ? "" : `, an early reading ${r.early} hours after it went out`}`).join("; ") : "no reading yet"}`)
              : "none",
          ],
          ["Scheduled work that has not started", notStarted.length > 0 ? notStarted.map((task) => `${task.startsAt ? dayIn(zone, task.startsAt) : "no day"}: ${JSON.stringify(task.title)} (taskId ${task.id})`) : "none"],
        ],
        skill: REVIEW_SKILL,
      });
      log.info("goal review opened", { companyId, businessFunctionId, goalId: goal.id, taskId: made.id });
    }
  }

  /**
   * The strategy review of one function. The lead of a running function with an accepted plan and a north star gets
   * one "Review the strategy", with the wake `strategy_review`, each time the time between 2 reviews passed. The time
   * counts from the last review, or from the day the plan was accepted. A goal that ended missed, or met goals that
   * did not move the north star, open the review sooner. A function has at most 1 open review. While a review is
   * open, no other opens, and each check writes the facts of now on the open one. Answers true when a review opened.
   */
  async function reviewStrategy(tx: Executor, companyId: string, fn: BusinessFunctionRow, leadId: string, now: Date): Promise<boolean> {
    const start = fn.optionalPlanning ? fn.createdAt : fn.planAcceptedAt;
    if (fn.status !== "running" || !start) return false;
    const northStar = await activeNorthStarOf(tx, companyId, fn.id);
    if (!northStar) return false;
    const [latest, earlier] = await tx
      .select({ id: tasks.id, status: tasks.status, description: tasks.description, createdAt: tasks.createdAt })
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), eq(tasks.openedWith, "strategy_review")))
      .orderBy(desc(tasks.createdAt))
      .limit(2);
    const open = latest && !CLOSED.includes(latest.status) ? latest : null;
    // The facts of an open review start at the review before it.
    const last = open ? earlier : latest;
    const since = last?.createdAt ?? start;
    const ended = await tx
      .select({ id: goals.id, status: goals.status })
      .from(goals)
      .where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), inArray(goals.status, ["met", "missed"]), gt(goals.updatedAt, since)))
      .orderBy(goals.updatedAt, goals.id);
    const [day] = await tx.select({ trend: northStarDays.trend }).from(northStarDays).where(eq(northStarDays.northStarId, northStar.id)).orderBy(desc(northStarDays.day)).limit(1);
    const noMove = metDidNotMove(betterOf(await functionDefinition(tx, fn.id, fn.solutionKey), northStar.measureKey) === "higher", ended, day?.trend ?? null);
    const settings = pacingOf(fn.pacing, (await findCompanyById(tx, companyId))?.pacing);
    if (!open && !noMove && !ended.some((goal) => goal.status === "missed") && !reviewIsDue(since, now, settings)) return false;

    const zone = await zoneOf(tx, fn.id);
    // Whole days back from now, so the last point of the trend is the value now.
    const trendDays = Math.max(1, Math.round((now.getTime() - since.getTime()) / DAY_MS));
    const values = await northStarValuesWithin(tx, companyId, fn, northStar, now, trendDays);
    const active = await activeGoals(tx, companyId, fn.id);
    const sentOut = and(eq(workProducts.companyId, companyId), eq(workProducts.businessFunctionId, fn.id), gt(workProducts.sentOutAt, since));
    const work = await tx.select({ id: workProducts.id, title: workProducts.title, sentOutAt: workProducts.sentOutAt }).from(workProducts).where(sentOut).orderBy(desc(workProducts.sentOutAt), desc(workProducts.id)).limit(WORK_IN_A_REVIEW);
    const more = work.length === WORK_IN_A_REVIEW ? ((await tx.select({ n: count() }).from(workProducts).where(sentOut))[0]?.n ?? 0) - work.length : 0;
    const facts: Fact[] = [
      ["Last review", last ? dayIn(zone, last.createdAt) : `none yet. ${fn.optionalPlanning ? "Work began" : "The plan was accepted"} on ${dayIn(zone, start)}.`],
      ["North star", JSON.stringify(northStar.statement)],
      [
        "Numbers of the north star",
        values.measures.map((measure) => `${measure.measureKey}: value now ${measure.current === null ? "no settled reading yet" : numberWords(measure.current)}. Trend over the last ${trendDays} days: ${measure.trend === null ? "not known" : `${numberWords(measure.trend)} a day`}.`),
      ],
      [
        "Goals that ended since the last review",
        ended.length > 0
          ? [...ended.map((goal) => `Goal ${goal.id} ended ${goal.status}.`), ...(noMove ? [`The trend of ${northStar.measureKey} over the last ${settings.trendDays} days is ${numberWords(day!.trend!)} a day. It does not move the way the measure gets better.`] : [])]
          : "none",
      ],
      ["Active goals", active.length > 0 ? await Promise.all(active.map(async (goal) => `${goalWords(toGoal(goal))} ${numbersWords(await goalReadings(tx, companyId, goal, now, READINGS_IN_A_REVIEW))}`)) : "none"],
      [
        "Work that went out since the last review",
        work.length > 0 ? [...work.map((wp) => `${dayIn(zone, wp.sentOutAt!)}: ${JSON.stringify(wp.title)} (workProductId ${wp.id})`), ...(more > 0 ? [`${more} more work products went out.`] : [])] : "none",
      ],
    ];
    if (open) {
      const description = factsDescription(facts, REVIEW_SKILL);
      if (description !== open.description) await tx.update(tasks).set({ description }).where(eq(tasks.id, open.id));
      return false;
    }
    const made = await deps.tasks.openTriggered(tx, { companyId, businessFunctionId: fn.id, agentId: leadId, title: STRATEGY_REVIEW_TITLE, start: { wake: "strategy_review" }, facts, skill: REVIEW_SKILL });
    log.info("strategy review opened", { companyId, businessFunctionId: fn.id, taskId: made.id });
    return true;
  }

  /**
   * The end of the last run on a plan task of the function. Null when nobody ran one. A plan task is a `plan_ahead`
   * task, or a task that the function's kept routine "Plan the schedule" made. The first run of the routine after
   * the change reads the last run of the old kind.
   */
  async function lastPlanRunEnd(tx: Executor, companyId: string, businessFunctionId: string): Promise<Date | null> {
    const [old] = await tx
      .select({ at: max(runs.finishedAt) })
      .from(runs)
      .innerJoin(tasks, eq(tasks.id, runs.taskId))
      .where(and(eq(runs.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), eq(tasks.openedWith, "plan_ahead"), isNotNull(runs.finishedAt)));
    const [kept] = await tx
      .select({ at: max(runs.finishedAt) })
      .from(runs)
      .innerJoin(tasks, eq(tasks.id, runs.taskId))
      .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
      .innerJoin(routines, eq(routines.id, routineRuns.routineId))
      .where(and(eq(runs.companyId, companyId), eq(routines.businessFunctionId, businessFunctionId), eq(routines.keptKey, PLAN_ROUTINE_KEY), isNotNull(runs.finishedAt)));
    const ends = [old?.at, kept?.at].filter((at): at is Date => at instanceof Date);
    return ends.length > 0 ? new Date(Math.max(...ends.map((at) => at.getTime()))) : null;
  }

  /** The result checks of the function that finished. */
  const finishedChecks = (companyId: string, businessFunctionId: string) =>
    and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), isNotNull(tasks.resultOfWorkProductId), eq(tasks.status, "done"), isNotNull(tasks.completedAt));

  /** True when the quiet of the goal ends: on its end day, or when a result check of the goal finished since the quiet began. */
  async function quietEnds(tx: Executor, companyId: string, businessFunctionId: string, goal: GoalRow, today: string): Promise<boolean> {
    if (!goal.planQuietSince) return false;
    if (goal.endOn <= today) return true;
    const [read] = await tx.select({ id: tasks.id }).from(tasks).where(and(finishedChecks(companyId, businessFunctionId), eq(tasks.goalId, goal.id), gt(tasks.completedAt, goal.planQuietSince))).limit(1);
    return read !== undefined;
  }

  /**
   * The reasons to plan of one function. An active goal with no work in its cover window. A result check that
   * finished after the end of the last plan run, at most `maxPlanReasons`, and a count of the others. A goal declined
   * or dropped since the last plan run, with work still in backlog. A decline may come on a day at the limit of plan
   * tasks, so this finds it again until somebody runs a plan.
   */
  async function reasonsWithin(tx: Executor, companyId: string, businessFunctionId: string, active: readonly GoalRow[], settings: PacingSettings, today: string, zone: string): Promise<PlanReason[]> {
    const goalIds = active.map((goal) => goal.id);
    const finished = finishedChecks(companyId, businessFunctionId);
    const work = goalIds.length > 0 ? await tx.select({ goalId: tasks.goalId, status: tasks.status, startsAt: tasks.startsAt }).from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.goalId, goalIds), notInArray(tasks.status, [...CLOSED]), isNull(tasks.resultOfWorkProductId))) : [];
    const reasons: PlanReason[] = [];
    for (const goal of active) {
      if (needsPlan(goal, work.filter((task) => task.goalId === goal.id), today, settings, zone)) reasons.push({ kind: "no-work", goalId: goal.id, windowEnd: coverWindowEnd(goal, today, settings) });
    }
    const since = await lastPlanRunEnd(tx, companyId, businessFunctionId);
    const unread = since ? and(finished, gt(tasks.completedAt, since)) : finished;
    const checks = await tx.select().from(tasks).where(unread).orderBy(desc(tasks.completedAt), desc(tasks.id)).limit(settings.maxPlanReasons);
    for (const check of checks) reasons.push({ kind: "result-read", taskId: check.id, title: check.title, goalId: check.goalId, finishedAt: check.completedAt! });
    if (checks.length === settings.maxPlanReasons) {
      const [counted] = await tx.select({ n: count() }).from(tasks).where(unread);
      const more = (counted?.n ?? 0) - checks.length;
      if (more > 0) reasons.push({ kind: "more-results", goalId: null, count: more });
    }
    const backlog = await tx
      .select({ goalId: goals.id, status: goals.status, n: count(tasks.id) })
      .from(goals)
      .innerJoin(tasks, and(eq(tasks.goalId, goals.id), eq(tasks.status, "backlog")))
      .where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, businessFunctionId), inArray(goals.status, ["declined", "dropped"]), ...(since ? [gt(goals.updatedAt, since)] : [])))
      .groupBy(goals.id, goals.status)
      .orderBy(goals.id);
    for (const row of backlog) reasons.push({ kind: "goal-ended", goalId: row.goalId, status: row.status as "declined" | "dropped", tasks: row.n, inBacklog: true });
    return reasons;
  }

  /** The active goals of the function, the oldest first. */
  const activeGoals = (tx: Executor, companyId: string, businessFunctionId: string) =>
    tx.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, businessFunctionId), eq(goals.status, "active"))).orderBy(goals.createdAt, goals.id);

  /**
   * The reasons to plan of the function now, and its active goals. It changes nothing. A quiet goal whose
   * quiet ends today counts as not quiet, as the daily check reads it after it clears the quiet.
   */
  async function planReasonsOf(companyId: string, businessFunctionId: string, now: Date): Promise<PlanReasons> {
    const fn = await findFunction(db, companyId, businessFunctionId);
    if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId });
    const settings = pacingOf(fn.pacing, (await findCompanyById(db, companyId))?.pacing);
    const zone = await zoneOf(db, fn.id);
    const today = dayIn(zone, now);
    const active = await activeGoals(db, companyId, fn.id);
    for (const goal of active) if (await quietEnds(db, companyId, fn.id, goal, today)) goal.planQuietSince = null;
    return { reasons: await reasonsWithin(db, companyId, fn.id, active, settings, today, zone), goals: active.map(toGoal) };
  }

  /**
   * The daily check of one function, on the transaction that claimed its day. It clears `planQuietSince` of a goal on
   * its end day and of a goal with a result check that finished since. Then it writes the value of the north star
   * and opens the review of each goal that ended.
   * It opens no plan task. The routine "Plan the schedule" reads the reasons with `read_plan_needs`.
   */
  async function checkFunction(tx: Executor, companyId: string, businessFunctionId: string, today: string, now: Date): Promise<void> {
    const fn = await findFunctionForUpdate(tx, companyId, businessFunctionId);
    if (!fn) return;
    const active = await activeGoals(tx, companyId, fn.id);
    for (const goal of active) {
      if (await quietEnds(tx, companyId, fn.id, goal, today)) {
        await tx.update(goals).set({ planQuietSince: null, planQuietReason: null }).where(eq(goals.id, goal.id));
        goal.planQuietSince = null;
        goal.planQuietReason = null;
      }
    }
    // In order: the value of the north star, the goal ends.
    const zone = await zoneOf(tx, fn.id);
    await writeValues(tx, companyId, fn, today, now);
    const lead = await leadOfFunction(tx, companyId, fn.id);
    if (!lead) {
      log.warn("no task of the loop: the function has no lead", { companyId, businessFunctionId: fn.id });
      return;
    }
    await reviewEndedGoals(tx, companyId, fn.id, lead, active, today, zone, now);
  }

  return {
    planReasonsOf,

    /**
     * `read_plan_needs`: the reasons to plan of the function, for the agent that plans. The lead of the
     * function reads them. So does the agent that the function's kept routine "Plan the schedule" is given to, because
     * the person can give the routine to another agent. Any other agent gets 403.
     */
    async planNeedsFor(companyId: string, agentId: string, businessFunctionId: string): Promise<PlanNeeds> {
      const fn = await findFunction(db, companyId, businessFunctionId);
      if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId });
      if ((await leadOfFunction(db, companyId, fn.id)) !== agentId) {
        const [given] = await db
          .select({ id: routines.id })
          .from(routines)
          .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, fn.id), eq(routines.keptKey, PLAN_ROUTINE_KEY), eq(routines.agentId, agentId)))
          .limit(1);
        if (!given) throw new ForbiddenError(ONLY_THE_PLANNER, { code: "forbidden", businessFunctionId: fn.id, agentId });
      }
      const { reasons, goals: active } = await planReasonsOf(companyId, fn.id, clock());
      return {
        reasons: reasons.map((reason) => (reason.kind === "result-read" ? { ...reason, finishedAt: reason.finishedAt.toISOString() } : reason)),
        goals: active.map((goal) => ({ id: goal.id, measureKey: goal.measureKey, target: goal.target, endOn: goal.endOn, approach: goal.approach })),
      };
    },

    /**
     * The daily job. It checks each function once a day. It claims the day with `outcome_daily_on`, so an
     * hourly phase and a second server do not repeat it. "Today" is the day in the function's commitment timezone,
     * else UTC. A function that fails is logged, and the others go on. Answers how many functions it checked.
     */
    async daily(now: Date): Promise<number> {
      const candidates = await db.select({ id: businessFunctions.id, companyId: businessFunctions.companyId }).from(businessFunctions).where(or(isNull(businessFunctions.outcomeDailyOn), lte(businessFunctions.outcomeDailyOn, dayIn("UTC", now))));
      let checkedCount = 0;
      for (const candidate of candidates) {
        try {
          const today = dayIn(await zoneOf(db, candidate.id), now);
          let checked = false;
          await db.transaction(async (tx) => {
            const [claimed] = await tx
              .update(businessFunctions)
              .set({ outcomeDailyOn: today })
              .where(and(eq(businessFunctions.id, candidate.id), or(isNull(businessFunctions.outcomeDailyOn), lt(businessFunctions.outcomeDailyOn, today))))
              .returning({ id: businessFunctions.id });
            if (!claimed) return;
            checked = true;
            await checkFunction(tx, candidate.companyId, candidate.id, today, now);
          });
          if (checked) checkedCount += 1;
        } catch (err) {
          log.warn("the daily check of a function failed", { companyId: candidate.companyId, businessFunctionId: candidate.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return checkedCount;
    },

    /**
     * The hourly job of the strategy reviews. It checks each running function with an accepted plan, under the lock
     * of the function, so a second server opens no second review. A function that fails is logged, and the others
     * go on. Answers how many reviews it opened.
     */
    async reviewStrategies(now: Date): Promise<number> {
      const candidates = await db.select({ id: businessFunctions.id, companyId: businessFunctions.companyId }).from(businessFunctions).where(and(eq(businessFunctions.status, "running"), or(eq(businessFunctions.optionalPlanning, true), isNotNull(businessFunctions.planAcceptedAt))));
      let opened = 0;
      for (const candidate of candidates) {
        try {
          await db.transaction(async (tx) => {
            const fn = await findFunctionForUpdate(tx, candidate.companyId, candidate.id);
            const lead = fn ? await leadOfFunction(tx, candidate.companyId, fn.id) : null;
            if (fn && lead && (await reviewStrategy(tx, candidate.companyId, fn, lead, now))) opened += 1;
          });
        } catch (err) {
          log.warn("the strategy review of a function failed", { companyId: candidate.companyId, businessFunctionId: candidate.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return opened;
    },

    /**
     * `hold_plan`: an agent of the team adds no work for a goal now, with the reason. The goal gets
     * `planQuietSince` and keeps the reason in `planQuietReason`, also when no plan task is open. The reason also goes
     * on the open plan task of the function as the agent's comment. A plan task is a task of the kept routine "Plan the
     * schedule", or a `plan_ahead` task of the old kind. The comment wakes nobody. A goal that is not active gets 409.
     */
    async holdPlan(companyId: string, agentId: string, goalId: string, reason: string): Promise<Goal> {
      const now = clock();
      const held = await db.transaction(async (tx) => {
        await authorizeMutation(tx, { kind: "agent", id: agentId }, { companyId, standing: true });
        const found = await findGoal(tx, companyId, goalId);
        if (!found) throw new NotFoundError("Goal not found", { goalId });
        await requireOnTeam(tx, companyId, found.businessFunctionId, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.businessFunctionId, agentId }));
        await findFunctionForUpdate(tx, companyId, found.businessFunctionId);
        const row = (await findGoal(tx, companyId, goalId, true))!;
        if (row.status !== "active") throw new ConflictError(`The goal is ${row.status}. Only an active goal has a plan to hold.`, { code: "conflict", goalId, status: row.status });
        const [updated] = await tx.update(goals).set({ planQuietSince: now, planQuietReason: reason }).where(eq(goals.id, row.id)).returning();
        const [plan] = await tx
          .select({ id: tasks.id })
          .from(tasks)
          .leftJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
          .leftJoin(routines, eq(routines.id, routineRuns.routineId))
          .where(
            and(
              eq(tasks.companyId, companyId),
              eq(tasks.businessFunctionId, row.businessFunctionId),
              notInArray(tasks.status, [...CLOSED]),
              or(eq(tasks.openedWith, "plan_ahead"), and(eq(routines.businessFunctionId, row.businessFunctionId), eq(routines.keptKey, PLAN_ROUTINE_KEY))),
            ),
          )
          .orderBy(desc(tasks.createdAt))
          .limit(1);
        if (plan) await deps.tasks.addCommentInTx(tx, companyId, plan.id, { body: `Hold the plan for goal ${row.id}. ${reason}` }, { kind: "agent", id: agentId }, { silent: true });
        return toGoal(updated!);
      });
      return held;
    },
  };
}

export type OutcomeLoop = ReturnType<typeof createOutcomeLoop>;
