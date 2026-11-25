import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, max, notInArray, or } from "drizzle-orm";
import { businessFunctions, facts, goalPaces, goals, hypotheses, measures, northStarDays, routineRuns, routines, runs, taskComments, tasks, workProducts, type Database, type Executor } from "@hindsight-os/db";
import { pacingOf, SYSTEM_ACTOR, type Goal, type GoalPace, type GoalStatus, type PacingSettings, type PlanNeeds, type Task, type TaskStatus, type WakeReason } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findFunction, findFunctionForUpdate } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { leadOfFunction } from "../repos/function-of-task";
import { dayIn } from "./business-functions";
import { findGoal, paceToday, toGoal, type GoalRow } from "./goals";
import { activeNorthStarOf, northStarValuesWithin } from "./north-stars";
import type { MemoryService } from "./memory";
import { numberWords, paceWords } from "./pace";
import { endOfDay, zoneOf } from "./schedule";
import { requireOnTeam } from "./team-lead";
import type { DecisionService } from "./decisions";
import type { LibraryMatch, LibraryService } from "./library";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";

/**
 * When the lead plans (PRD 4.6). Once a day the server checks each function. It opens "Plan the schedule" for the lead,
 * with the wake reason `plan_ahead`, when an active goal has no work in its cover window, when a result check finished
 * after the lead's last plan run, or when the goal of scheduled work became declined or dropped. The lead answers each
 * goal with `schedule_work`, or with `hold_plan` and a reason.
 */

export const PLAN_TITLE = "Plan the schedule";
/** PRD 4.3: the task a goal opens on its end day. */
export const GOAL_REVIEW_TITLE = "Review the goal";
/** PRD 4.8: the task the strategy review opens. */
export const STRATEGY_REVIEW_TITLE = "Review the strategy";
/** PRD 4.1: the task the north star opens when it reaches its done value. */
export const DONE_VALUE_TITLE = "The north star reached its done value. Report to the person.";
const NOT_YOUR_TEAM = "This function is not the work of your team.";
const DAY_MS = 86_400_000;

/** Open work that covers the window when it is in it. A scheduled task covers it only when it starts in the window. */
const COVERING: readonly TaskStatus[] = ["todo", "in_progress", "in_review", "blocked"];
const CLOSED: readonly TaskStatus[] = ["done", "cancelled"];

/** Why the lead plans. Each reason names its goal, so the task can name each goal. */
export type PlanReason =
  | { kind: "no-work"; goalId: string; windowEnd: string }
  | { kind: "result-read"; taskId: string; title: string; goalId: string | null; finishedAt: Date }
  | { kind: "goal-ended"; goalId: string; status: "declined" | "dropped"; tasks: number; inBacklog?: true }
  | { kind: "more-results"; goalId: null; count: number };

/** The key of the routine "Plan the schedule" that the server keeps for each business function (plan 2026-11-24, Part C). */
export const PLAN_ROUTINE_KEY = "plan-the-schedule";
/** The refusal of `read_plan_needs` for an agent that may not read the reasons. */
export const ONLY_THE_PLANNER = "Only the lead, or the agent of Plan the schedule, reads why the team needs a plan.";

/** The reasons to plan, and the active goals of the function. `planDescription` renders the same data. */
export type PlanReasons = { reasons: PlanReason[]; goals: Goal[] };

/** Opens "Plan the schedule" for the function within the daily limit. The goal's status functions call it. */
export type PlanHook = (tx: Executor, companyId: string, businessFunctionId: string, reasons: readonly PlanReason[], now: Date) => Promise<Task | null>;

/** The day `days` after `day`. */
const addDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The last day of the cover window: the earlier of today plus `planAheadDays` and the goal's end day. */
export function coverWindowEnd(goal: { endOn: string }, today: string, settings: Pick<PacingSettings, "planAheadDays">): string {
  const ahead = addDays(today, settings.planAheadDays);
  return goal.endOn < ahead ? goal.endOn : ahead;
}

/**
 * True when an active goal has no work in its cover window (PRD 4.6). Work in the window is a task for the goal that is
 * todo, in progress, in review or blocked, or scheduled with a start on or before the last day of the window. A goal
 * with `planQuietSince` set needs no plan. A goal past its end day needs none: its review plans it (PRD 4.3).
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

/** One reason in words. */
function reasonWords(reason: PlanReason): string {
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

/** The words that name a reason on any day. A no-work reason names a later window end each day, so its key leaves the day out. */
function reasonKey(reason: PlanReason): string {
  return reason.kind === "no-work" ? `Goal ${reason.goalId} has no work on the schedule` : reasonWords(reason);
}

/** The description of "Plan the schedule": what to do, each reason, and each goal. */
export function planDescription(reasons: readonly PlanReason[], named: ReadonlyArray<Pick<Goal, "id" | "measureKey" | "target" | "endOn" | "approach">>): string {
  return [
    "Plan the schedule of your team. Follow the planning-the-schedule skill.",
    "For each goal below, give one answer. Put the work the goal needs on the schedule with schedule_work. Or call hold_plan with the goal id and the reason to add no work.",
    "",
    "Why you plan now:",
    ...reasons.map((reason) => `- ${reasonWords(reason)}`),
    "",
    "The goals:",
    ...(named.length > 0 ? named.map((goal) => `- ${goalWords(goal)}`) : ["- No goal. Read the results and change the schedule where they say."]),
  ].join("\n");
}

/** What the goal review lists for one work product of the goal: its title and its newest reading of each measure. */
export type GoalWorkResult = { workProductId: string; title: string; readings: ReadonlyArray<{ measureKey: string; value: number; readAt: Date }> };

/**
 * Plan Task E3: an open hypothesis of a goal, and the library documents that share words with it. Plan Part W1: the
 * documents come from the library of the whole organization, and each names its team.
 */
export type HypothesisReports = { title: string; slug: string; reports: ReadonlyArray<Pick<LibraryMatch, "kind" | "title" | "createdAt" | "teamSlug">> };

/** The most past reports a goal review lists for one hypothesis. */
export const PAST_REPORTS_MAX = 5;

const LIBRARY_KIND_WORDS: Record<LibraryMatch["kind"], string> = { research: "research", lookback: "look-back", source: "attached file" };

/** The past reports of each hypothesis that has one, each dated in the function's time zone. A hypothesis with no report adds no line. */
function pastReportLines(past: readonly HypothesisReports[], zone: string): string[] {
  return past
    .filter((entry) => entry.reports.length > 0)
    .flatMap((entry) => [
      "",
      `Past reports in the organization's library that share words with the hypothesis ${JSON.stringify(entry.title)} (${entry.slug}):`,
      ...entry.reports.map((doc) => `- ${dayIn(zone, new Date(doc.createdAt))}: ${JSON.stringify(doc.title)} (${LIBRARY_KIND_WORDS[doc.kind]}, team ${doc.teamSlug})`),
    ]);
}

/** The description of "Review the goal" (PRD 4.3): the pace, the results of the goal's work and its work not started. */
export function goalReviewDescription(
  goal: Pick<Goal, "id" | "measureKey" | "startValue" | "target" | "startOn" | "endOn" | "approach">,
  pace: GoalPace,
  results: readonly GoalWorkResult[],
  notStarted: ReadonlyArray<{ id: string; title: string; day: string }>,
  past: readonly HypothesisReports[] = [],
  zone = "UTC",
): string {
  return [
    `Goal ${goal.id} reached its end day, ${goal.endOn}. Review it.`,
    `The goal: ${goal.measureKey} from ${numberWords(goal.startValue)} to ${numberWords(goal.target)}, ${goal.startOn} to ${goal.endOn}. Approach: ${JSON.stringify(goal.approach)}`,
    "",
    "The pace today:",
    `- ${paceWords(pace)}`,
    "",
    "The work products of the goal and their results:",
    ...(results.length > 0
      ? results.map((wp) => `- ${JSON.stringify(wp.title)} (workProductId ${wp.workProductId}): ${wp.readings.length > 0 ? wp.readings.map((r) => `${r.measureKey} ${numberWords(r.value)} on ${r.readAt.toISOString().slice(0, 10)}`).join("; ") : "no reading yet"}`)
      : ["- No work product of this goal."]),
    "",
    "The scheduled work of the goal that has not started:",
    ...(notStarted.length > 0 ? notStarted.map((task) => `- ${task.day}: ${JSON.stringify(task.title)} (taskId ${task.id})`) : ["- None."]),
    ...pastReportLines(past, zone),
    "",
    "What to do:",
    "- Mark the goal met or missed with decide_goal. Give the reason with the numbers.",
    "- Decide the goal's hypothesis with decide_hypothesis.",
    "- Move or cancel each task that has not started with change_scheduled_work.",
  ].join("\n");
}

/** The description of the done-value task (PRD 4.1). */
export function doneValueDescription(northStar: { statement: string; measureKey: string; doneValue: number }, current: number, today: string): string {
  return [
    `The north star ${JSON.stringify(northStar.statement)} reached its done value on ${today}.`,
    `${northStar.measureKey} is ${numberWords(current)}. The done value is ${numberWords(northStar.doneValue)}.`,
    "Report to the person with the numbers. The person keeps the north star, raises the done value, sets a new north star, or ends the work of the function.",
  ].join("\n");
}

/**
 * True when `current` has reached the done value. The direction comes from `from`, the first value the north star had:
 * a north star that started below its done value reaches it from below.
 */
export function reachedDoneValue(current: number, doneValue: number, from: number): boolean {
  return from <= doneValue ? current >= doneValue : current <= doneValue;
}

/** Why the strategy review opens (PRD 4.8). */
export type StrategyTrigger =
  | { kind: "behind"; goalId: string; days: number }
  | { kind: "far-behind"; goalId: string }
  | { kind: "missed"; goalId: string }
  | { kind: "met-no-move"; goalIds: string[]; trend: number }
  | { kind: "every"; since: string };

const daysFrom = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * The triggers of the strategy review on `today` (PRD 4.8). The function is pure.
 *
 * `paces` holds the pace rows of each active goal, oldest first. `goals` holds the goals that ended, with the day each
 * ended. `northStarDays` holds the north star's rows, oldest first: the first row and the row of today are enough.
 * `lastReviewOn` is the day the last strategy review opened, or null. Within `reviewGapDays` of the last review only a
 * change to `far-behind` counts.
 */
export function strategyTriggers(
  northStar: { doneValue: number | null },
  paces: ReadonlyMap<string, ReadonlyArray<{ day: string; status: string }>>,
  goals: ReadonlyArray<{ id: string; status: GoalStatus; endedOn: string | null }>,
  northStarDays: ReadonlyArray<{ day: string; current: number | null; trend: number | null }>,
  lastReviewOn: string | null,
  today: string,
  settings: Pick<PacingSettings, "behindDays" | "reviewEveryDays" | "reviewGapDays">,
): StrategyTrigger[] {
  const found: StrategyTrigger[] = [];
  for (const [goalId, rows] of paces) {
    // The days in a row that end today with the status behind.
    let streak = 0;
    let next = today;
    for (let n = rows.length - 1; n >= 0; n -= 1) {
      const row = rows[n]!;
      if (row.day !== next || row.status !== "behind") break;
      streak += 1;
      next = addDays(row.day, -1);
    }
    if (streak >= settings.behindDays) found.push({ kind: "behind", goalId, days: streak });
  }
  for (const [goalId, rows] of paces) {
    const last = rows.at(-1);
    const before = rows.at(-2);
    if (last?.day === today && last.status === "far-behind" && before?.status !== "far-behind") found.push({ kind: "far-behind", goalId });
  }
  const sinceReview = (day: string | null) => day !== null && (lastReviewOn === null || day > lastReviewOn);
  for (const goal of goals) if (goal.status === "missed" && sinceReview(goal.endedOn)) found.push({ kind: "missed", goalId: goal.id });
  const windowStart = addDays(today, -settings.reviewEveryDays);
  const ended = goals.filter((goal) => (goal.status === "met" || goal.status === "missed") && goal.endedOn !== null && goal.endedOn > windowStart);
  const latest = northStarDays.at(-1);
  if (ended.length > 0 && ended.every((goal) => goal.status === "met") && ended.some((goal) => sinceReview(goal.endedOn)) && latest?.trend != null) {
    // The right sign points from the first day toward the done value, or up when no done value is set. A north star
    // at or past its done value opens no review for this trigger: the done value task asks what comes next.
    const done = northStar.doneValue;
    const from = northStarDays[0]?.current ?? latest.current;
    const reached = done !== null && latest.current !== null && from !== null && reachedDoneValue(latest.current, done, from);
    const right = done !== null && from !== null ? Math.sign(done - from) || 1 : 1;
    if (!reached && (latest.trend === 0 || Math.sign(latest.trend) !== right)) found.push({ kind: "met-no-move", goalIds: ended.map((goal) => goal.id), trend: latest.trend });
  }
  const since = lastReviewOn ?? northStarDays[0]?.day ?? null;
  if (since !== null && daysFrom(since, today) >= settings.reviewEveryDays) found.push({ kind: "every", since });
  if (lastReviewOn !== null && daysFrom(lastReviewOn, today) < settings.reviewGapDays) return found.filter((trigger) => trigger.kind === "far-behind");
  return found;
}

/** One trigger in words. */
function triggerWords(trigger: StrategyTrigger): string {
  switch (trigger.kind) {
    case "behind":
      return `Goal ${trigger.goalId} is behind for ${trigger.days} days in a row.`;
    case "far-behind":
      return `Goal ${trigger.goalId} became far behind.`;
    case "missed":
      return `Goal ${trigger.goalId} ended missed.`;
    case "met-no-move":
      return `The goals ${trigger.goalIds.join(", ")} were met, and the trend of the north star is ${numberWords(trigger.trend)} a day. It does not move toward the done value.`;
    case "every":
      return `No strategy review since ${trigger.since}.`;
  }
}

/** The description of "Review the strategy": the triggers, the north star and the active goals with their pace. */
export function strategyReviewDescription(
  triggers: readonly StrategyTrigger[],
  northStar: { statement: string; measureKey: string; doneValue: number | null; current: number | null; trend: number | null },
  active: ReadonlyArray<{ goal: Pick<Goal, "id" | "measureKey" | "target" | "endOn" | "approach">; pace: GoalPace | null }>,
): string {
  return [
    "Review the strategy of your team. Follow the reviewing-the-strategy skill.",
    "",
    "Why you review now:",
    ...triggers.map((trigger) => `- ${triggerWords(trigger)}`),
    "",
    `The north star: ${JSON.stringify(northStar.statement)}. ${northStar.measureKey} is ${northStar.current === null ? "not read yet" : numberWords(northStar.current)}. Trend: ${northStar.trend === null ? "not known" : `${numberWords(northStar.trend)} a day`}. Done value: ${northStar.doneValue === null ? "none" : numberWords(northStar.doneValue)}.`,
    "",
    "The active goals:",
    ...(active.length > 0 ? active.map(({ goal, pace }) => `- ${goalWords(goal)}${pace ? ` ${paceWords(pace)}` : ""}`) : ["- No active goal."]),
    "",
    "Tell the person in this task what you changed and why, with the numbers.",
  ].join("\n");
}

export interface OutcomeLoopDeps {
  db: Database;
  log: Logger;
  tasks: Pick<TaskService, "createWithin" | "addCommentInTx">;
  wakes: Pick<WakeService, "enqueue">;
  now?: () => Date;
  /** PRD 4.15.1: a change of pace and a held plan go to the team's memory after the commit. */
  memory?: Pick<MemoryService, "retainPace" | "retainPlan" | "freezePages" | "syncLabels"> | undefined;
  /** PRD AC 28: the daily job retains the measured effect of each settled decision. */
  decisions?: Pick<DecisionService, "retainSettled"> | undefined;
  /** Plan Task E3: a goal review lists the organization's past reports on the goal's open hypothesis. */
  library?: Pick<LibraryService, "search"> | undefined;
}

/** The day of a function lives in `schedule.ts`. Other modules import it from here. */
export { zoneOf };

export function createOutcomeLoop(deps: OutcomeLoopDeps) {
  const { db, log } = deps;
  const clock = deps.now ?? (() => new Date());

  /**
   * Opens "Plan the schedule" for the lead of the function, with the reasons and their goals. While a plan task is
   * open, the reasons go on the newest open one as a comment that wakes nobody, and no task opens. It opens none when
   * the function opened `maxPlanTasksPerDay` of them today, or has no lead. The next daily check finds those reasons
   * again. The task wakes nobody on create. The server enqueues the wake `plan_ahead` (Decision 4). It locks the
   * function, so two calls count the same day in turn.
   */
  const planNeeded: PlanHook = async (tx, companyId, businessFunctionId, reasons, now) => {
    if (reasons.length === 0) return null;
    const fn = await findFunctionForUpdate(tx, companyId, businessFunctionId);
    if (!fn) return null;
    const lead = await leadOfFunction(tx, companyId, fn.id);
    if (!lead) {
      log.warn("no plan task: the function has no lead", { companyId, businessFunctionId });
      return null;
    }
    const settings = pacingOf(fn.pacing, (await findCompanyById(tx, companyId))?.pacing);
    const ofFunction = and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), eq(tasks.openedWith, "plan_ahead"));
    const [open] = await tx.select({ id: tasks.id }).from(tasks).where(and(ofFunction, notInArray(tasks.status, [...CLOSED]))).orderBy(desc(tasks.createdAt), desc(tasks.id)).limit(1);
    if (open) {
      // Only a reason the task does not name yet goes on it, so a plan task that waits does not get the same reasons each day.
      const [task] = await tx.select({ description: tasks.description }).from(tasks).where(eq(tasks.id, open.id));
      const comments = await tx.select({ body: taskComments.body }).from(taskComments).where(eq(taskComments.taskId, open.id));
      const named = [task?.description ?? "", ...comments.map((comment) => comment.body)].join("\n");
      const added = reasons.filter((reason) => !named.includes(reasonKey(reason)));
      if (added.length === 0) return null;
      await deps.tasks.addCommentInTx(tx, companyId, open.id, { body: ["More reasons to plan:", ...added.map((reason) => `- ${reasonWords(reason)}`)].join("\n") }, null, { silent: true });
      log.info("plan reasons added to the open plan task", { companyId, businessFunctionId, taskId: open.id, reasons: added.map((reason) => reason.kind) });
      return null;
    }
    const zone = await zoneOf(tx, fn.id);
    const today = dayIn(zone, now);
    // The newest plan tasks, as many as the limit. The limit is reached when each of them opened today.
    const recent = await tx.select({ createdAt: tasks.createdAt }).from(tasks).where(ofFunction).orderBy(desc(tasks.createdAt)).limit(settings.maxPlanTasksPerDay);
    if (recent.length >= settings.maxPlanTasksPerDay && recent.every((row) => dayIn(zone, row.createdAt) === today)) {
      log.info("no plan task: the function opened its plan tasks for today", { companyId, businessFunctionId, maxPlanTasksPerDay: settings.maxPlanTasksPerDay });
      return null;
    }
    const goalIds = [...new Set(reasons.map((reason) => reason.goalId).filter((id): id is string => id !== null))];
    const named = goalIds.length > 0 ? (await tx.select().from(goals).where(and(eq(goals.companyId, companyId), inArray(goals.id, goalIds))).orderBy(goals.createdAt, goals.id)).map(toGoal) : [];
    const task = await deps.tasks.createWithin(
      tx,
      companyId,
      { title: PLAN_TITLE, description: planDescription(reasons, named), status: "todo", priority: 0, assignee: { kind: "agent", id: lead }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: fn.id },
      null,
      { silentAssign: true, createdBy: SYSTEM_ACTOR, openedWith: "plan_ahead" },
    );
    await deps.wakes.enqueue(tx, { companyId, agentId: lead, taskId: task.id, reason: "plan_ahead", detail: task.id, requestedBy: SYSTEM_ACTOR, payload: { mutation: "plan_ahead" } });
    log.info("plan task opened", { companyId, businessFunctionId, taskId: task.id, reasons: reasons.map((reason) => reason.kind) });
    return task;
  };

  /** Opens a task of the loop for the lead with its own wake (Decision 4). Null when the function has no lead. */
  async function openForLead(tx: Executor, companyId: string, businessFunctionId: string, task: { title: string; description: string; goalId?: string | null }, reason: WakeReason | null): Promise<Task | null> {
    const lead = await leadOfFunction(tx, companyId, businessFunctionId);
    if (!lead) {
      log.warn("no task of the loop: the function has no lead", { companyId, businessFunctionId, title: task.title });
      return null;
    }
    const args = { title: task.title, description: task.description, status: "todo" as const, priority: 0, assignee: { kind: "agent" as const, id: lead }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId };
    // A task with no wake reason of its own wakes the lead with `assigned`.
    if (!reason) return deps.tasks.createWithin(tx, companyId, args, null, { createdBy: SYSTEM_ACTOR, goalId: task.goalId ?? null });
    const made = await deps.tasks.createWithin(tx, companyId, args, null, { silentAssign: true, createdBy: SYSTEM_ACTOR, openedWith: reason, goalId: task.goalId ?? null });
    await deps.wakes.enqueue(tx, { companyId, agentId: lead, taskId: made.id, reason, detail: made.id, requestedBy: SYSTEM_ACTOR, payload: { mutation: reason } });
    return made;
  }

  /**
   * PRD 4.1 and 4.3: the values of the day. One `north_star_days` row for the active north star, one `goal_paces` row
   * for each active goal. A second run on the same day writes the same rows again. Answers the north star's values,
   * and the north star's last value before today that has a reading, for the done-value check.
   */
  async function writeValues(tx: Executor, companyId: string, fn: Parameters<typeof paceToday>[2], active: readonly GoalRow[], today: string, now: Date) {
    const paces = new Map<string, GoalPace>();
    /** The goals whose status differs from the last day before today, with that status. */
    const changed: Array<{ goalId: string; from: string; pace: GoalPace }> = [];
    for (const goal of active) {
      const pace = { ...(await paceToday(tx, companyId, fn, goal, now)), day: today };
      paces.set(goal.id, pace);
      const [last] = await tx.select({ status: goalPaces.status }).from(goalPaces).where(and(eq(goalPaces.goalId, goal.id), lt(goalPaces.day, today))).orderBy(desc(goalPaces.day)).limit(1);
      if (last && last.status !== pace.status) changed.push({ goalId: goal.id, from: last.status, pace });
      const row = { current: pace.current, expectedNow: pace.expectedNow, neededRate: pace.neededRate?.rate ?? null, neededRateKind: pace.neededRate?.kind ?? null, actualRate: pace.actualRate?.rate ?? null, actualRateKind: pace.actualRate?.kind ?? null, projected: pace.projected, status: pace.status };
      await tx.insert(goalPaces).values({ goalId: goal.id, day: today, ...row }).onConflictDoUpdate({ target: [goalPaces.goalId, goalPaces.day], set: row });
    }
    const northStar = await activeNorthStarOf(tx, companyId, fn.id);
    if (!northStar) return { paces, changed, northStar: null, values: null, before: null, first: null };
    const values = await northStarValuesWithin(tx, companyId, fn, northStar, now);
    const [before] = await tx.select().from(northStarDays).where(and(eq(northStarDays.northStarId, northStar.id), lt(northStarDays.day, today), isNotNull(northStarDays.current))).orderBy(desc(northStarDays.day)).limit(1);
    const [first] = await tx.select().from(northStarDays).where(and(eq(northStarDays.northStarId, northStar.id), lt(northStarDays.day, today), isNotNull(northStarDays.current))).orderBy(asc(northStarDays.day)).limit(1);
    const row = { current: values.current, trend: values.trend, projectedDoneOn: values.projectedDoneOn };
    await tx.insert(northStarDays).values({ northStarId: northStar.id, day: today, ...row }).onConflictDoUpdate({ target: [northStarDays.northStarId, northStarDays.day], set: row });
    return { paces, changed, northStar, values, before: before ?? null, first: first ?? null };
  }

  /**
   * Spec §8.4 and plan Task E3: before a goal review opens, the server searches the library for the goal's
   * hypothesis while it is open. Plan Part W1: the search reads the documents of every team of the organization. A match shares a word with the hypothesis's title or statement. A failed search is
   * logged, and the review opens with no past report.
   */
  async function pastReportsOf(tx: Executor, companyId: string, hypothesisId: string): Promise<HypothesisReports[]> {
    if (!deps.library) return [];
    const [hypothesis] = await tx.select().from(hypotheses).where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.id, hypothesisId))).limit(1);
    if (!hypothesis || (hypothesis.status !== "proposed" && hypothesis.status !== "testing")) return [];
    try {
      const reports = await deps.library.search(companyId, `${hypothesis.title} ${hypothesis.statement}`, PAST_REPORTS_MAX, { anyWords: true });
      return [{ title: hypothesis.title, slug: hypothesis.slug, reports }];
    } catch (err) {
      log.warn("a goal review opens with no past report: the library search failed", { companyId, hypothesisId, error: err instanceof Error ? err.message : String(err) });
      return [];
    }
  }

  /** PRD 4.3: on its end day, an active goal opens one "Review the goal" for the lead, with the wake `goal_ended`. */
  async function reviewEndedGoals(tx: Executor, companyId: string, businessFunctionId: string, active: readonly GoalRow[], paces: ReadonlyMap<string, GoalPace>, today: string, zone: string) {
    for (const goal of active) {
      if (goal.endOn > today) continue;
      // A review opened on or after the current endOn covers this end. A goal whose endOn moved later gets a new one.
      const [last] = await tx.select({ createdAt: tasks.createdAt }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goal.id), eq(tasks.openedWith, "goal_ended"))).orderBy(desc(tasks.createdAt)).limit(1);
      if (last && dayIn(zone, last.createdAt) >= goal.endOn) continue;
      const products = await tx
        .selectDistinct({ id: workProducts.id, title: workProducts.title })
        .from(tasks)
        .innerJoin(workProducts, eq(workProducts.id, tasks.workProductId))
        .where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goal.id)));
      const ids = products.map((wp) => wp.id);
      const read = ids.length > 0 ? await tx.select({ workProductId: facts.workProductId, measureKey: measures.key, value: facts.value, readAt: facts.readAt }).from(facts).innerJoin(measures, eq(measures.id, facts.measureId)).where(inArray(facts.workProductId, ids)).orderBy(desc(facts.readAt)) : [];
      const results: GoalWorkResult[] = products.map((wp) => {
        const newest = new Map<string, { measureKey: string; value: number; readAt: Date }>();
        for (const r of read) if (r.workProductId === wp.id && !newest.has(r.measureKey)) newest.set(r.measureKey, { measureKey: r.measureKey, value: Number(r.value), readAt: r.readAt });
        return { workProductId: wp.id, title: wp.title, readings: [...newest.values()] };
      });
      const notStarted = await tx.select({ id: tasks.id, title: tasks.title, startsAt: tasks.startsAt }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goal.id), eq(tasks.status, "scheduled"))).orderBy(asc(tasks.startsAt), asc(tasks.id));
      const pace = paces.get(goal.id)!;
      const past = await pastReportsOf(tx, companyId, goal.hypothesisId);
      const description = goalReviewDescription(toGoal(goal), pace, results, notStarted.map((task) => ({ id: task.id, title: task.title, day: task.startsAt ? dayIn(zone, task.startsAt) : "no day" })), past, zone);
      const made = await openForLead(tx, companyId, businessFunctionId, { title: GOAL_REVIEW_TITLE, description, goalId: goal.id }, "goal_ended");
      if (made) log.info("goal review opened", { companyId, businessFunctionId, goalId: goal.id, taskId: made.id });
    }
  }

  /**
   * PRD 4.8: opens one "Review the strategy" for the lead, with the wake `strategy_review`, when a trigger holds. A
   * function with no north star has no strategy to review.
   */
  async function reviewStrategy(tx: Executor, companyId: string, fn: { id: string }, northStar: { id: string; statement: string; measureKey: string; doneValue: number | null } | null, settings: PacingSettings, active: readonly GoalRow[], paces: ReadonlyMap<string, GoalPace>, today: string, zone: string, now: Date) {
    if (!northStar) return;
    const from = addDays(today, -(settings.behindDays + 1));
    const ids = active.map((goal) => goal.id);
    const rows = ids.length > 0 ? await tx.select({ goalId: goalPaces.goalId, day: goalPaces.day, status: goalPaces.status }).from(goalPaces).where(and(inArray(goalPaces.goalId, ids), gt(goalPaces.day, from))).orderBy(asc(goalPaces.day)) : [];
    const byGoal = new Map(ids.map((id) => [id, rows.filter((row) => row.goalId === id)]));
    // One more day than the window, so a goal that ended late on a day in any zone is read.
    const ended = await tx
      .select({ id: goals.id, status: goals.status, updatedAt: goals.updatedAt })
      .from(goals)
      .where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), inArray(goals.status, ["met", "missed"]), gt(goals.updatedAt, new Date(now.getTime() - (settings.reviewEveryDays + 1) * DAY_MS))));
    const [first] = await tx.select().from(northStarDays).where(eq(northStarDays.northStarId, northStar.id)).orderBy(asc(northStarDays.day)).limit(1);
    const [latest] = await tx.select().from(northStarDays).where(eq(northStarDays.northStarId, northStar.id)).orderBy(desc(northStarDays.day)).limit(1);
    const [last] = await tx.select({ createdAt: tasks.createdAt }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), eq(tasks.openedWith, "strategy_review"))).orderBy(desc(tasks.createdAt)).limit(1);
    const days = [first, latest].filter((row): row is NonNullable<typeof row> => row !== undefined);
    const triggers = strategyTriggers(northStar, byGoal, ended.map((goal) => ({ id: goal.id, status: goal.status, endedOn: dayIn(zone, goal.updatedAt) })), first && latest && first.day === latest.day ? [latest] : days, last ? dayIn(zone, last.createdAt) : null, today, settings);
    if (triggers.length === 0) return;
    const description = strategyReviewDescription(triggers, { ...northStar, current: latest?.current ?? null, trend: latest?.trend ?? null }, active.map((goal) => ({ goal: toGoal(goal), pace: paces.get(goal.id) ?? null })));
    const made = await openForLead(tx, companyId, fn.id, { title: STRATEGY_REVIEW_TITLE, description }, "strategy_review");
    if (made) log.info("strategy review opened", { companyId, businessFunctionId: fn.id, taskId: made.id, triggers: triggers.map((trigger) => trigger.kind) });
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
   * The reasons to plan of one function (PRD 4.6). An active goal with no work in its cover window. A result check that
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
   * Task C2: the reasons to plan of the function now, and its active goals. It changes nothing. A quiet goal whose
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
   * its end day and of a goal with a result check that finished since. Then it collects the reasons and opens the task.
   */
  async function checkFunction(tx: Executor, companyId: string, businessFunctionId: string, today: string, now: Date, after: Array<() => Promise<void>>): Promise<Task | null> {
    const fn = await findFunctionForUpdate(tx, companyId, businessFunctionId);
    if (!fn) return null;
    const settings = pacingOf(fn.pacing, (await findCompanyById(tx, companyId))?.pacing);
    const active = await activeGoals(tx, companyId, fn.id);
    for (const goal of active) {
      if (await quietEnds(tx, companyId, fn.id, goal, today)) {
        await tx.update(goals).set({ planQuietSince: null, planQuietReason: null }).where(eq(goals.id, goal.id));
        goal.planQuietSince = null;
        goal.planQuietReason = null;
      }
    }
    // PRD 5.3, in order: the values, the goal ends, the done value, the plan needs.
    const zone = await zoneOf(tx, fn.id);
    const written = await writeValues(tx, companyId, fn, active, today, now);
    const memory = deps.memory;
    if (memory) for (const change of written.changed) after.push(() => memory.retainPace({ companyId, goalId: change.goalId, from: change.from, pace: change.pace }));
    await reviewEndedGoals(tx, companyId, fn.id, active, written.paces, today, zone);
    if (written.northStar && written.northStar.doneValue !== null && written.values?.current != null) {
      const done = written.northStar.doneValue;
      const from = written.first?.current ?? written.values.current;
      const reachedBefore = written.before?.current != null && reachedDoneValue(written.before.current, done, from);
      if (reachedDoneValue(written.values.current, done, from) && !reachedBefore) {
        await openForLead(tx, companyId, fn.id, { title: DONE_VALUE_TITLE, description: doneValueDescription({ ...written.northStar, doneValue: done }, written.values.current, today) }, null);
        log.info("the north star reached its done value", { companyId, businessFunctionId: fn.id, northStarId: written.northStar.id });
      }
    }
    const reasons = await reasonsWithin(tx, companyId, fn.id, active, settings, today, zone);
    const plan = await planNeeded(tx, companyId, fn.id, reasons, now);
    await reviewStrategy(tx, companyId, fn, written.northStar, settings, active, written.paces, today, zone, now);
    return plan;
  }

  return {
    planNeeded,
    planReasonsOf,

    /**
     * `read_plan_needs` (Task C2): the reasons to plan of the function, for the agent that plans. The lead of the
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
     * The daily job (PRD 5.3). It checks each function once a day. It claims the day with `outcome_daily_on`, so an
     * hourly phase and a second server do not repeat it. "Today" is the day in the function's commitment timezone,
     * else UTC. A function that fails is logged, and the others go on. Answers how many plan tasks opened.
     */
    async daily(now: Date): Promise<number> {
      const candidates = await db.select({ id: businessFunctions.id, companyId: businessFunctions.companyId, teamId: businessFunctions.teamId }).from(businessFunctions).where(or(isNull(businessFunctions.outcomeDailyOn), lte(businessFunctions.outcomeDailyOn, dayIn("UTC", now))));
      let opened = 0;
      // PRD 4.15.2: the label groups of each team with a function checked today, written once per team. A decision
      // leaves the list when its window ends, also on a day with no other change.
      const teamsToSync = new Map<string, { companyId: string; teamId: string }>();
      for (const candidate of candidates) {
        try {
          const today = dayIn(await zoneOf(db, candidate.id), now);
          const after: Array<() => Promise<void>> = [];
          let checked = false;
          const made = await db.transaction(async (tx) => {
            const [claimed] = await tx
              .update(businessFunctions)
              .set({ outcomeDailyOn: today })
              .where(and(eq(businessFunctions.id, candidate.id), or(isNull(businessFunctions.outcomeDailyOn), lt(businessFunctions.outcomeDailyOn, today))))
              .returning({ id: businessFunctions.id });
            if (!claimed) return null;
            checked = true;
            // PRD 4.15.3: after the commit, the pages of a decided hypothesis or an ended goal review stop refreshing.
            const memory = deps.memory;
            if (memory) after.push(async () => void (await memory.freezePages(candidate.companyId, candidate.id, now)));
            const decisions = deps.decisions;
            if (decisions) after.push(async () => void (await decisions.retainSettled(candidate.companyId, candidate.id, now)));
            return checkFunction(tx, candidate.companyId, candidate.id, today, now, after);
          });
          for (const retain of after) await retain();
          if (checked && candidate.teamId) teamsToSync.set(candidate.teamId, { companyId: candidate.companyId, teamId: candidate.teamId });
          if (made) opened += 1;
        } catch (err) {
          log.warn("the daily check of a function failed", { companyId: candidate.companyId, businessFunctionId: candidate.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      for (const team of teamsToSync.values()) await deps.memory?.syncLabels(team.companyId, team.teamId);
      return opened;
    },

    /**
     * `hold_plan`: an agent of the team adds no work for a goal now, with the reason (PRD 4.6). The goal gets
     * `planQuietSince` and keeps the reason in `planQuietReason`, also when no plan task is open. The reason also goes
     * on the open plan task of the function as the agent's comment. The comment wakes nobody. A goal that is not
     * active gets 409.
     */
    async holdPlan(companyId: string, agentId: string, goalId: string, reason: string): Promise<Goal> {
      const now = clock();
      const held = await db.transaction(async (tx) => {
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
          .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, row.businessFunctionId), eq(tasks.openedWith, "plan_ahead"), notInArray(tasks.status, [...CLOSED])))
          .orderBy(desc(tasks.createdAt))
          .limit(1);
        if (plan) await deps.tasks.addCommentInTx(tx, companyId, plan.id, { body: `Hold the plan for goal ${row.id}. ${reason}` }, { kind: "agent", id: agentId }, { silent: true });
        return toGoal(updated!);
      });
      void deps.memory?.retainPlan({ companyId, agentId, businessFunctionId: held.businessFunctionId, at: now, hold: { goalId: held.id, reason } });
      return held;
    },
  };
}

export type OutcomeLoop = ReturnType<typeof createOutcomeLoop>;
