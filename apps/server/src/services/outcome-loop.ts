import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, max, notInArray, or } from "drizzle-orm";
import { businessFunctions, facts, goalPaces, goals, measures, northStarDays, runs, tasks, workProducts, type Database, type Executor } from "@hindsight-os/db";
import { pacingOf, SYSTEM_ACTOR, type Goal, type GoalPace, type GoalStatus, type PacingSettings, type Task, type TaskStatus, type WakeReason } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { commitmentsOfFunctions, findFunctionForUpdate } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { leadOfFunction } from "../repos/function-of-task";
import { dayIn } from "./business-functions";
import { findGoal, paceToday, toGoal, type GoalRow } from "./goals";
import { activeNorthStarOf, northStarValuesWithin } from "./north-stars";
import { numberWords, paceWords } from "./pace";
import { endOfDay } from "./schedule";
import { requireOnTeam } from "./team-lead";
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
  | { kind: "goal-ended"; goalId: string; status: "declined" | "dropped"; tasks: number };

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
): boolean {
  if (goal.status !== "active" || goal.planQuietSince !== null || goal.endOn < today) return false;
  const end = endOfDay(coverWindowEnd(goal, today, settings));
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
      return `Goal ${reason.goalId} is ${reason.status}. Its ${reason.tasks} scheduled tasks moved to backlog. Keep, move or cancel each one.`;
  }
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

/** The description of "Review the goal" (PRD 4.3): the pace, the results of the goal's work and its work not started. */
export function goalReviewDescription(
  goal: Pick<Goal, "id" | "measureKey" | "startValue" | "target" | "startOn" | "endOn" | "approach">,
  pace: GoalPace,
  results: readonly GoalWorkResult[],
  notStarted: ReadonlyArray<{ id: string; title: string; day: string }>,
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
    "The team does not stop on its own. Keep the schedule until the person answers.",
  ].join("\n");
}

/**
 * True when `current` has reached the done value. The direction comes from `from`, the first value the north star had:
 * a north star that started below its done value reaches it from below.
 */
export function reachedDoneValue(current: number, doneValue: number, from: number): boolean {
  return from <= doneValue ? current >= doneValue : current <= doneValue;
}

export interface OutcomeLoopDeps {
  db: Database;
  log: Logger;
  tasks: Pick<TaskService, "createWithin" | "addCommentInTx">;
  wakes: Pick<WakeService, "enqueue">;
  now?: () => Date;
}

/** The day of a function: the day in its commitment's timezone, else UTC. */
export async function zoneOf(db: Executor, businessFunctionId: string): Promise<string> {
  const [commitment] = await commitmentsOfFunctions(db, [businessFunctionId]);
  return commitment?.timezone ?? "UTC";
}

export function createOutcomeLoop(deps: OutcomeLoopDeps) {
  const { db, log } = deps;
  const clock = deps.now ?? (() => new Date());

  /**
   * Opens "Plan the schedule" for the lead of the function, with the reasons and their goals. It opens none when the
   * function opened `maxPlanTasksPerDay` of them today, or has no lead. The task wakes nobody on create. The server
   * enqueues the wake `plan_ahead` (Decision 4). It locks the function, so two calls count the same day in turn.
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
    const zone = await zoneOf(tx, fn.id);
    const today = dayIn(zone, now);
    // A day in any zone is inside the two days before now.
    const recent = await tx
      .select({ createdAt: tasks.createdAt })
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), eq(tasks.openedWith, "plan_ahead"), gt(tasks.createdAt, new Date(now.getTime() - 2 * DAY_MS))));
    if (recent.filter((row) => dayIn(zone, row.createdAt) === today).length >= settings.maxPlanTasksPerDay) {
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
   * and the north star's value on the day before, for the done-value check.
   */
  async function writeValues(tx: Executor, companyId: string, fn: Parameters<typeof paceToday>[2], active: readonly GoalRow[], today: string, now: Date) {
    const paces = new Map<string, GoalPace>();
    for (const goal of active) {
      const pace = { ...(await paceToday(tx, companyId, fn, goal, now)), day: today };
      paces.set(goal.id, pace);
      const row = { current: pace.current, expectedNow: pace.expectedNow, neededRate: pace.neededRate?.rate ?? null, neededRateKind: pace.neededRate?.kind ?? null, actualRate: pace.actualRate?.rate ?? null, actualRateKind: pace.actualRate?.kind ?? null, projected: pace.projected, status: pace.status };
      await tx.insert(goalPaces).values({ goalId: goal.id, day: today, ...row }).onConflictDoUpdate({ target: [goalPaces.goalId, goalPaces.day], set: row });
    }
    const northStar = await activeNorthStarOf(tx, companyId, fn.id);
    if (!northStar) return { paces, northStar: null, values: null, before: null, first: null };
    const values = await northStarValuesWithin(tx, companyId, fn, northStar, now);
    const [before] = await tx.select().from(northStarDays).where(and(eq(northStarDays.northStarId, northStar.id), lt(northStarDays.day, today))).orderBy(desc(northStarDays.day)).limit(1);
    const [first] = await tx.select().from(northStarDays).where(and(eq(northStarDays.northStarId, northStar.id), lt(northStarDays.day, today), isNotNull(northStarDays.current))).orderBy(asc(northStarDays.day)).limit(1);
    const row = { current: values.current, trend: values.trend, projectedDoneOn: values.projectedDoneOn };
    await tx.insert(northStarDays).values({ northStarId: northStar.id, day: today, ...row }).onConflictDoUpdate({ target: [northStarDays.northStarId, northStarDays.day], set: row });
    return { paces, northStar, values, before: before ?? null, first: first ?? null };
  }

  /** PRD 4.3: on its end day, an active goal opens one "Review the goal" for the lead, with the wake `goal_ended`. */
  async function reviewEndedGoals(tx: Executor, companyId: string, businessFunctionId: string, active: readonly GoalRow[], paces: ReadonlyMap<string, GoalPace>, today: string, zone: string) {
    for (const goal of active) {
      if (goal.endOn > today) continue;
      const [open] = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goal.id), eq(tasks.openedWith, "goal_ended"))).limit(1);
      if (open) continue;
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
      const description = goalReviewDescription(toGoal(goal), pace, results, notStarted.map((task) => ({ id: task.id, title: task.title, day: task.startsAt ? dayIn(zone, task.startsAt) : "no day" })));
      const made = await openForLead(tx, companyId, businessFunctionId, { title: GOAL_REVIEW_TITLE, description, goalId: goal.id }, "goal_ended");
      if (made) log.info("goal review opened", { companyId, businessFunctionId, goalId: goal.id, taskId: made.id });
    }
  }

  /** The end of the last run on a plan task of the function. Null when the lead never ran one. */
  async function lastPlanRunEnd(tx: Executor, companyId: string, businessFunctionId: string): Promise<Date | null> {
    const [row] = await tx
      .select({ at: max(runs.finishedAt) })
      .from(runs)
      .innerJoin(tasks, eq(tasks.id, runs.taskId))
      .where(and(eq(runs.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), eq(tasks.openedWith, "plan_ahead"), isNotNull(runs.finishedAt)));
    return row?.at ?? null;
  }

  /**
   * The daily check of one function, on the transaction that claimed its day. It clears `planQuietSince` of a goal on
   * its end day and of a goal with a result check that finished since. Then it collects the reasons and opens the task.
   */
  async function checkFunction(tx: Executor, companyId: string, businessFunctionId: string, today: string, now: Date): Promise<Task | null> {
    const fn = await findFunctionForUpdate(tx, companyId, businessFunctionId);
    if (!fn) return null;
    const settings = pacingOf(fn.pacing, (await findCompanyById(tx, companyId))?.pacing);
    const active = await tx.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), eq(goals.status, "active"))).orderBy(goals.createdAt, goals.id);
    const goalIds = active.map((goal) => goal.id);
    const finishedChecks = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), isNotNull(tasks.resultOfWorkProductId), eq(tasks.status, "done"), isNotNull(tasks.completedAt)))
      .orderBy(desc(tasks.completedAt));
    for (const goal of active) {
      if (!goal.planQuietSince) continue;
      const quietSince = goal.planQuietSince.getTime();
      const read = finishedChecks.some((check) => check.goalId === goal.id && check.completedAt!.getTime() > quietSince);
      if (goal.endOn <= today || read) {
        await tx.update(goals).set({ planQuietSince: null }).where(eq(goals.id, goal.id));
        goal.planQuietSince = null;
      }
    }
    // PRD 5.3, in order: the values, the goal ends, the done value, the plan needs.
    const zone = await zoneOf(tx, fn.id);
    const written = await writeValues(tx, companyId, fn, active, today, now);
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
    const work = goalIds.length > 0 ? await tx.select({ goalId: tasks.goalId, status: tasks.status, startsAt: tasks.startsAt }).from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.goalId, goalIds), notInArray(tasks.status, [...CLOSED]), isNull(tasks.resultOfWorkProductId))) : [];
    const reasons: PlanReason[] = [];
    for (const goal of active) {
      if (needsPlan(goal, work.filter((task) => task.goalId === goal.id), today, settings)) reasons.push({ kind: "no-work", goalId: goal.id, windowEnd: coverWindowEnd(goal, today, settings) });
    }
    const since = await lastPlanRunEnd(tx, companyId, fn.id);
    for (const check of finishedChecks) {
      if (since && check.completedAt!.getTime() <= since.getTime()) break;
      reasons.push({ kind: "result-read", taskId: check.id, title: check.title, goalId: check.goalId, finishedAt: check.completedAt! });
    }
    return planNeeded(tx, companyId, fn.id, reasons, now);
  }

  return {
    planNeeded,

    /**
     * The daily job (PRD 5.3). It checks each function once a day. It claims the day with `outcome_daily_on`, so an
     * hourly phase and a second server do not repeat it. "Today" is the day in the function's commitment timezone,
     * else UTC. A function that fails is logged, and the others go on. Answers how many plan tasks opened.
     */
    async daily(now: Date): Promise<number> {
      const candidates = await db.select({ id: businessFunctions.id, companyId: businessFunctions.companyId }).from(businessFunctions).where(or(isNull(businessFunctions.outcomeDailyOn), lte(businessFunctions.outcomeDailyOn, dayIn("UTC", now))));
      let opened = 0;
      for (const candidate of candidates) {
        try {
          const today = dayIn(await zoneOf(db, candidate.id), now);
          const made = await db.transaction(async (tx) => {
            const [claimed] = await tx
              .update(businessFunctions)
              .set({ outcomeDailyOn: today })
              .where(and(eq(businessFunctions.id, candidate.id), or(isNull(businessFunctions.outcomeDailyOn), lt(businessFunctions.outcomeDailyOn, today))))
              .returning({ id: businessFunctions.id });
            if (!claimed) return null;
            return checkFunction(tx, candidate.companyId, candidate.id, today, now);
          });
          if (made) opened += 1;
        } catch (err) {
          log.warn("the daily check of a function failed", { companyId: candidate.companyId, businessFunctionId: candidate.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return opened;
    },

    /**
     * `hold_plan`: an agent of the team adds no work for a goal now, with the reason (PRD 4.6). The goal gets
     * `planQuietSince`, and the reason goes on the open plan task of the function as the agent's comment. The comment
     * wakes nobody. A goal that is not active gets 409.
     */
    async holdPlan(companyId: string, agentId: string, goalId: string, reason: string): Promise<Goal> {
      const now = clock();
      return db.transaction(async (tx) => {
        const found = await findGoal(tx, companyId, goalId);
        if (!found) throw new NotFoundError("Goal not found", { goalId });
        await requireOnTeam(tx, companyId, found.businessFunctionId, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.businessFunctionId, agentId }));
        await findFunctionForUpdate(tx, companyId, found.businessFunctionId);
        const row = (await findGoal(tx, companyId, goalId, true))!;
        if (row.status !== "active") throw new ConflictError(`The goal is ${row.status}. Only an active goal has a plan to hold.`, { code: "conflict", goalId, status: row.status });
        const [updated] = await tx.update(goals).set({ planQuietSince: now }).where(eq(goals.id, row.id)).returning();
        const [plan] = await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, row.businessFunctionId), eq(tasks.openedWith, "plan_ahead"), notInArray(tasks.status, [...CLOSED])))
          .orderBy(desc(tasks.createdAt))
          .limit(1);
        if (plan) await deps.tasks.addCommentInTx(tx, companyId, plan.id, { body: `Hold the plan for goal ${row.id}. ${reason}` }, { kind: "agent", id: agentId }, { silent: true });
        return toGoal(updated!);
      });
    },
  };
}

export type OutcomeLoop = ReturnType<typeof createOutcomeLoop>;
