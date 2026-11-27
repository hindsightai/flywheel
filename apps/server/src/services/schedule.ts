import { and, eq, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import { deliverableTypes, goals, newId, tasks, type Database, type Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR, type Actor, type GoalStatus, type GoalWarning, type ScheduleItem, type Task } from "@hindsight-os/shared";
import { ConflictError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import type { Logger } from "../log";
import { commitmentsOfFunctions, findFunction, type BusinessFunctionRow, type DeliverableTypeRow } from "../repos/business-functions";
import { leadOfFunction } from "../repos/function-of-task";
import { insertActivity } from "../repos/task-activity";
import { lockTask, type TaskRow } from "../repos/tasks";
import { identityFieldOf } from "./deliverable-fields";
import type { PlanHook } from "./outcome-loop";
import type { TaskService } from "./tasks";
import { instantOf } from "./routine-schedule";
import { offsetWords, readOffsetsOf } from "./result-maths";
import { isOnTeam } from "./team-lead";
import type { WorkProductService } from "./work-products";

/**
 * The schedule of a function (PRD 4.4). The lead puts dated work on it with `schedule_work`. A scheduled task is open
 * and not started: it is not closed, not in an inbox, not stalled and not admitted. The server compares instants, so a
 * start has no day rule. Each day in words, and the end of a goal's `endOn`, is read in UTC, as `dayOf` reads a day.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const CLOSED = ["done", "cancelled"] as const;

const PASSED = "This start time has passed. Give a time after now.";
const NOT_A_TYPE = "The function has no deliverable type with this key. Read the types with list_deliverable_types.";
const NOT_A_GOAL = "Name a proposed or active goal of this function.";
const NOT_AN_AGENT = "The assignee is not an agent of this organization.";
const NO_TYPE_NO_FIELDS = "An item with no deliverable type takes no fields.";
const OPEN_ALREADY = (label: string, identity: string, value: string, workProductId: string) => `${label} ${JSON.stringify(value)} is open already: work product ${workProductId}. An item creates no second work product with that ${identity}.`;
const SAME_IDENTITY = (first: number, second: number, identity: string, value: string) => `Items ${first} and ${second} have the same ${identity}: ${JSON.stringify(value)}.`;
const NOT_SCHEDULED = (status: string) => `The task is ${status}. Only a scheduled task moves on the schedule.`;

/** One item of planned work, as the warning reads it. */
export interface PlannedResult {
  goalId: string | null;
  startsAt: Date;
  typeId: string | null;
}

/** The end of a day in a timezone: the first instant of the next day there. A goal ends at the end of its `endOn` day. */
export function endOfDay(day: string, timezone = "UTC"): number {
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS);
  return instantOf({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour: 0, minute: 0 }, timezone).getTime();
}

/** The day of a function: the day in its commitment's timezone, else UTC. */
export async function zoneOf(db: Executor, businessFunctionId: string): Promise<string> {
  const [commitment] = await commitmentsOfFunctions(db, [businessFunctionId]);
  return commitment?.timezone ?? "UTC";
}

/**
 * True when the goal ends before the result of its last item can be read (PRD 4.2 and 4.5). The result of an item
 * shows `resultAfterHours` of its deliverable type after it starts. An item with no type, or a type with no wait, shows
 * its result at its start. Items of other goals do not count. The end day is a day of the function's timezone.
 */
export function endsBeforeResults(goal: { id: string; endOn: string }, items: readonly PlannedResult[], typesById: ReadonlyMap<string, { resultAfterHours: number | null }>, timezone = "UTC"): boolean {
  const end = endOfDay(goal.endOn, timezone);
  return items.some((item) => item.goalId === goal.id && item.startsAt.getTime() + (item.typeId ? (typesById.get(item.typeId)?.resultAfterHours ?? 0) : 0) * HOUR_MS > end);
}

/** A time in words, such as "2026-11-21 09:00 UTC". */
export const startWords = (at: Date): string => `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** The open work of a goal that has a start time, the earliest first. */
export async function plannedOfGoal(db: Executor, companyId: string, goalId: string): Promise<TaskRow[]> {
  return db
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goalId), isNotNull(tasks.startsAt), notInArray(tasks.status, [...CLOSED])))
    .orderBy(tasks.startsAt, tasks.id);
}

/** The warnings of a goal from its planned work. The server warns and does not refuse (PRD 4.2). */
export async function scheduleWarningsOf(db: Executor, companyId: string, goal: { id: string; endOn: string }): Promise<GoalWarning[]> {
  const planned = await plannedOfGoal(db, companyId, goal.id);
  const typeIds = [...new Set(planned.map((row) => row.plannedTypeId).filter((id): id is string => id !== null))];
  const types = typeIds.length > 0 ? await db.select({ id: deliverableTypes.id, resultAfterHours: deliverableTypes.resultAfterHours }).from(deliverableTypes).where(inArray(deliverableTypes.id, typeIds)) : [];
  const items = planned.map((row) => ({ goalId: row.goalId, startsAt: row.startsAt!, typeId: row.plannedTypeId }));
  const functionId = planned[0]?.businessFunctionId ?? null;
  const zone = functionId ? await zoneOf(db, functionId) : "UTC";
  return endsBeforeResults(goal, items, new Map(types.map((type) => [type.id, type])), zone) ? ["ends-before-results"] : [];
}

/** The scheduled work of a goal in words, for the request of the goal. */
export async function goalScheduleInWords(db: Executor, companyId: string, goalId: string): Promise<string> {
  const planned = (await plannedOfGoal(db, companyId, goalId)).filter((row) => row.status === "scheduled");
  if (planned.length === 0) return "No work is on the schedule for this goal yet.";
  return [`Work on the schedule for this goal:`, ...planned.map((row) => `- ${row.title}, starts ${startWords(row.startsAt!)}`)].join("\n");
}

/** A 400 when a start time is not after now. */
export function requireFuture(startsAt: string, now: Date, field: string): void {
  if (Date.parse(startsAt) <= now.getTime()) throw new ValidationError(PASSED, { field, startsAt });
}

/** An item checked against the function: its start is after now, its type and its goal are of the function. */
export interface CheckedItem {
  title: string;
  description: string;
  assignee: Actor;
  deliverableType: string | null;
  fields: Record<string, unknown>;
  startsAt: string;
  goalId: string | null;
}

/** The work product checks that the schedule asks: the checks of a new work product, and the open one with an identity. */
export type ScheduleWorkProducts = Pick<WorkProductService, "openWithIdentity" | "checkNewWithin">;

/**
 * The 400s of the work product that an item with a type creates. The fields are those of the type. No open work
 * product of the type has the identity of the item, and no earlier item of the list has it.
 */
async function checkWorkProductOfItem(db: Executor, companyId: string, workProducts: ScheduleWorkProducts, type: DeliverableTypeRow, items: readonly ScheduleItem[], n: number): Promise<void> {
  const item = items[n]!;
  const field = `items.${n}.fields`;
  try {
    await workProducts.checkNewWithin(db, type, type.businessFunctionId, item.fields);
  } catch (error) {
    if (error instanceof ValidationError) throw new ValidationError(error.message, { ...error.details, field });
    throw error;
  }
  const identity = await identityFieldOf(db, companyId, type);
  const value = identity ? item.fields[identity] : undefined;
  if (!identity || value === undefined || value === null || value === "") return;
  const open = await workProducts.openWithIdentity(db, companyId, type, item.fields);
  if (open) throw new ValidationError(OPEN_ALREADY(type.label, identity, String(value), open), { field, workProductId: open });
  const earlier = items.findIndex((other, m) => m < n && other.deliverableType === item.deliverableType && String(other.fields[identity] ?? "") === String(value));
  if (earlier >= 0) throw new ValidationError(SAME_IDENTITY(earlier + 1, n + 1, identity, String(value)), { field });
}

/**
 * The 400s of a list of items. Each refusal names the field of its item, such as `items.1.startsAt`. A goal must be
 * proposed or active. Work for a proposed goal waits until the goal is active (PRD 4.4).
 */
export async function checkItems(db: Executor, companyId: string, fn: Pick<BusinessFunctionRow, "id">, items: readonly ScheduleItem[], now: Date, workProducts: ScheduleWorkProducts): Promise<CheckedItem[]> {
  const typeKeys = [...new Set(items.map((item) => item.deliverableType).filter((key): key is string => key !== null))];
  const goalIds = [...new Set(items.map((item) => item.goalId).filter((id): id is string => id !== null))];
  const types = typeKeys.length > 0 ? await db.select().from(deliverableTypes).where(and(eq(deliverableTypes.businessFunctionId, fn.id), inArray(deliverableTypes.key, typeKeys))) : [];
  const open = goalIds.length > 0 ? await db.select({ id: goals.id }).from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), inArray(goals.id, goalIds), inArray(goals.status, ["proposed", "active"]))) : [];
  const known = new Map(types.map((type) => [type.key, type]));
  const openGoals = new Set(open.map((goal) => goal.id));
  const checked: CheckedItem[] = [];
  for (const [n, item] of items.entries()) {
    requireFuture(item.startsAt, now, `items.${n}.startsAt`);
    if (item.deliverableType !== null && !known.has(item.deliverableType)) throw new ValidationError(NOT_A_TYPE, { field: `items.${n}.deliverableType`, deliverableType: item.deliverableType });
    if (item.goalId !== null && !openGoals.has(item.goalId)) throw new ValidationError(NOT_A_GOAL, { field: `items.${n}.goalId`, goalId: item.goalId });
    if (item.assignee.kind === "agent") {
      const agent = await findAgent(db, companyId, item.assignee.id);
      if (!agent || agent.status === "retired") throw new ValidationError(NOT_AN_AGENT, { field: `items.${n}.assignee` });
    }
    const type = item.deliverableType === null ? null : known.get(item.deliverableType)!;
    if (!type && Object.keys(item.fields).length > 0) throw new ValidationError(NO_TYPE_NO_FIELDS, { field: `items.${n}.fields` });
    if (type) await checkWorkProductOfItem(db, companyId, workProducts, type, items, n);
    checked.push({ title: item.title, description: item.description, assignee: item.assignee, deliverableType: item.deliverableType, fields: item.fields, startsAt: item.startsAt, goalId: item.goalId });
  }
  return checked;
}

/**
 * Puts each item on the schedule as a task with status `scheduled`. The task wakes nobody: the start wakes its
 * assignee. `by` is who did the act. The asking agent is the creator of each task, also on a person's yes.
 */
export async function scheduleWithin(tx: Executor, taskService: Pick<TaskService, "createWithin">, companyId: string, fn: Pick<BusinessFunctionRow, "id">, items: readonly CheckedItem[], agentId: string, by: Actor): Promise<Task[]> {
  const typeKeys = [...new Set(items.map((item) => item.deliverableType).filter((key): key is string => key !== null))];
  const types = typeKeys.length > 0 ? await tx.select({ id: deliverableTypes.id, key: deliverableTypes.key }).from(deliverableTypes).where(and(eq(deliverableTypes.businessFunctionId, fn.id), inArray(deliverableTypes.key, typeKeys))) : [];
  const typeIdOf = new Map(types.map((type) => [type.key, type.id]));
  const made: Task[] = [];
  for (const item of items) {
    const args = { title: item.title, description: item.description, status: "scheduled" as const, priority: 0, assignee: item.assignee, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: fn.id };
    const plannedTypeId = item.deliverableType ? (typeIdOf.get(item.deliverableType) ?? null) : null;
    made.push(await taskService.createWithin(tx, companyId, args, by, { silentAssign: true, createdBy: { kind: "agent", id: agentId }, startsAt: new Date(item.startsAt), goalId: item.goalId, plannedTypeId }));
  }
  return made;
}

/** The scheduled task an act moves, locked. A 409 when it is not scheduled. */
export async function requireScheduled(tx: Executor, companyId: string, taskId: string): Promise<TaskRow> {
  const task = await lockTask(tx, companyId, taskId);
  if (!task) throw new ConflictError("That task no longer exists.", { code: "conflict", taskId });
  if (task.status !== "scheduled") throw new ConflictError(NOT_SCHEDULED(task.status), { code: "conflict", taskId, status: task.status });
  return task;
}

/**
 * A goal changed status (PRD 4.4). The goal's status functions call this on their transaction.
 *
 * A goal that becomes active from proposed moves its scheduled work later by the time the work waited: the time since
 * the earliest start that passed. Each item moves by the same time, so the items keep their spacing and do not all
 * start at once. When the earliest start has not passed, no item moves.
 *
 * A goal that becomes declined or dropped moves its scheduled work to backlog. Then `plan` runs the function's routine
 * "Plan the schedule" soon with that reason (PRD 4.6), so the lead keeps, moves or cancels the work.
 */
export async function onGoalStatus(tx: Executor, companyId: string, goalId: string, from: GoalStatus, to: GoalStatus, now: Date, plan?: PlanHook): Promise<void> {
  if (from === to) return;
  const scheduled = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goalId), eq(tasks.status, "scheduled")))
    .orderBy(tasks.startsAt, tasks.id)
    .for("update");
  if (scheduled.length === 0) return;
  if (from === "proposed" && to === "active") {
    const earliest = scheduled[0]!.startsAt;
    const waited = earliest ? now.getTime() - earliest.getTime() : 0;
    if (waited <= 0) return;
    for (const row of scheduled) if (row.startsAt) await tx.update(tasks).set({ startsAt: new Date(row.startsAt.getTime() + waited), updatedAt: now }).where(eq(tasks.id, row.id));
    return;
  }
  if (to === "declined" || to === "dropped") await toBacklogWithin(tx, companyId, goalId, scheduled, to, now, plan);
}

/** The scheduled work of a declined or dropped goal goes to backlog, and `plan` runs "Plan the schedule" soon (PRD 4.6). */
async function toBacklogWithin(tx: Executor, companyId: string, goalId: string, scheduled: readonly TaskRow[], to: "declined" | "dropped", now: Date, plan?: PlanHook): Promise<void> {
  for (const row of scheduled) {
    await tx.update(tasks).set({ status: "backlog", updatedAt: now }).where(eq(tasks.id, row.id));
    await insertActivity(tx, { id: newId(), companyId, taskId: row.id, actorKind: SYSTEM_ACTOR.kind, actorId: SYSTEM_ACTOR.id, kind: "status_changed", data: { before: "scheduled", after: "backlog", goalStatus: to } });
  }
  const [goal] = await tx.select({ businessFunctionId: goals.businessFunctionId }).from(goals).where(eq(goals.id, goalId));
  if (plan && goal) await plan(tx, companyId, goal.businessFunctionId, [{ kind: "goal-ended", goalId, status: to, tasks: scheduled.length }], now);
}

/**
 * A person's yes can come after a goal of the asked items was declined or dropped. The items of such a goal go to
 * backlog, as the decline moves the goal's work. Call this after the items are on the schedule.
 */
export async function backlogWorkOfClosedGoalsWithin(tx: Executor, companyId: string, goalIds: readonly string[], now: Date, plan?: PlanHook): Promise<void> {
  const ids = [...new Set(goalIds)];
  if (ids.length === 0) return;
  const closed = await tx.select({ id: goals.id, status: goals.status }).from(goals).where(and(eq(goals.companyId, companyId), inArray(goals.id, ids), inArray(goals.status, ["declined", "dropped"])));
  for (const goal of closed) {
    const scheduled = await tx.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goal.id), eq(tasks.status, "scheduled"))).orderBy(tasks.startsAt, tasks.id).for("update");
    if (scheduled.length > 0) await toBacklogWithin(tx, companyId, goal.id, scheduled, goal.status as "declined" | "dropped", now, plan);
  }
}

/** The title of the result check of a work product (PRD 4.5). A type that reads at more than one offset names the offset. */
export const resultCheckTitle = (workProductTitle: string, offsetHours: number | null = null): string =>
  (offsetHours === null ? `Read the result of ${workProductTitle}` : `Read the result of ${workProductTitle} at ${offsetWords(offsetHours)}`).slice(0, 500);

/**
 * PRD 4.5 and Task G1: the work product went out, so its result checks go on the schedule. Each offset of the type gets
 * one check, which starts at `sentOutAt` plus the offset. Its reader is the function's `resultReaderAgentId` while that
 * agent is on the team and not retired, else the lead. Its goal is the goal of the task that made the work product,
 * else the goal of the task that moved it out. A type with no offset and no wait gets no check. A work product gets
 * one check for each offset only: a second send-out adds none. A check made before offsets existed has no offset, and
 * it counts for every offset. A function with no reader and no lead gets none, and the log says so. Returns the
 * checks it made.
 */
export async function putResultCheckWithin(
  tx: Executor,
  taskService: Pick<TaskService, "openTriggered">,
  log: Logger,
  workProduct: { id: string; companyId: string; businessFunctionId: string; title: string; sentOutAt: Date | null; createdByTaskId: string | null },
  type: { resultAfterHours: number | null; resultReadsAtHours?: readonly number[] | null },
  movedByTaskId: string | null,
): Promise<Task[]> {
  const offsets = readOffsetsOf(type);
  if (offsets.length === 0 || !workProduct.sentOutAt) return [];
  const existing = await tx.select({ offset: tasks.resultOffsetHours }).from(tasks).where(and(eq(tasks.companyId, workProduct.companyId), eq(tasks.resultOfWorkProductId, workProduct.id)));
  if (existing.some((row) => row.offset === null)) return [];
  const missing = offsets.filter((offset) => !existing.some((row) => row.offset === offset));
  if (missing.length === 0) return [];
  const fn = await findFunction(tx, workProduct.companyId, workProduct.businessFunctionId);
  const reader = (await usableReader(tx, workProduct.companyId, workProduct.businessFunctionId, fn?.resultReaderAgentId ?? null)) ?? (await leadOfFunction(tx, workProduct.companyId, workProduct.businessFunctionId));
  if (!reader) {
    log.warn("no result check: the function has no reader and no lead", { companyId: workProduct.companyId, workProductId: workProduct.id });
    return [];
  }
  const goalId = await goalOfTasks(tx, workProduct.companyId, [workProduct.createdByTaskId, movedByTaskId]);
  const made: Task[] = [];
  for (const offset of missing) {
    const named = offsets.length > 1 ? offset : null;
    made.push(
      await taskService.openTriggered(tx, {
        companyId: workProduct.companyId,
        businessFunctionId: workProduct.businessFunctionId,
        agentId: reader,
        title: resultCheckTitle(workProduct.title, named),
        start: { at: new Date(workProduct.sentOutAt.getTime() + offset * HOUR_MS) },
        facts: [
          ["Work product", JSON.stringify(workProduct.title)],
          ["workProductId", workProduct.id],
          ["Offset", `${offset} hours after it went out (${offsetWords(offset)})`],
        ],
        skill: "learning-from-results",
        links: { goalId, resultOfWorkProductId: workProduct.id, resultOffsetHours: offset },
      }),
    );
  }
  return made;
}

/** The function's result reader, when the agent is on the function's team and is not retired. Else null. */
async function usableReader(db: Executor, companyId: string, businessFunctionId: string, readerId: string | null): Promise<string | null> {
  if (!readerId) return null;
  const agent = await findAgent(db, companyId, readerId);
  if (!agent || agent.status === "retired") return null;
  return (await isOnTeam(db, companyId, businessFunctionId, readerId)) ? readerId : null;
}

/** The goal of the first of these tasks that names one. */
async function goalOfTasks(db: Executor, companyId: string, taskIds: ReadonlyArray<string | null>): Promise<string | null> {
  for (const id of taskIds) {
    if (!id) continue;
    const [row] = await db.select({ goalId: tasks.goalId }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)));
    if (row?.goalId) return row.goalId;
  }
  return null;
}

/**
 * The most scheduled tasks that one tick of the scheduled-starts phase starts. The phase reads the tasks of every
 * organization, so a function's pacing does not apply. The next tick starts the rest.
 */
export const SCHEDULED_STARTS_PER_TICK = 100;
/** The most failed tasks whose order `startDue` keeps. A task past it is tried as a task that did not fail. */
const FAILED_STARTS_KEPT = 10 * SCHEDULED_STARTS_PER_TICK;

export interface ScheduleServiceDeps {
  db: Database;
  log: Logger;
  tasks: Pick<TaskService, "startScheduledWithin">;
  /** The most tasks one call of `startDue` starts. A test sets a small number. */
  startsPerTick?: number;
}

/** The start of planned work (PRD 4.4 and 5.3). A phase calls `startDue` on each tick. */
export function createScheduleService(deps: ScheduleServiceDeps) {
  const { db, log } = deps;
  const startsPerTick = deps.startsPerTick ?? SCHEDULED_STARTS_PER_TICK;
  /**
   * The tasks that failed to start in this process, the one that failed longest ago first. A task goes to the end
   * each time it fails, and leaves when it starts. The order holds at most `FAILED_STARTS_KEPT` tasks.
   */
  const failed = new Map<string, true>();
  const markFailed = (taskId: string) => {
    failed.delete(taskId);
    failed.set(taskId, true);
    for (const oldest of failed.keys()) {
      if (failed.size <= FAILED_STARTS_KEPT) break;
      failed.delete(oldest);
    }
  };
  return {
    /**
     * Moves each scheduled task whose start has passed to `todo`, and wakes its assignee with `scheduled_start`. Work
     * for a proposed goal waits. Each due row is locked with SKIP LOCKED, so two calls at the same time start each task
     * once. One call starts at most `startsPerTick` tasks, the oldest start first. Each task starts in its own
     * savepoint. When one task fails, its savepoint rolls back, the log names the task, and the other tasks start.
     * The failed task stays scheduled. The next tick tries it after the due tasks that did not fail, so 100 tasks
     * that always fail do not stop the others. The failed tasks take turns, the one that failed longest ago first.
     * Answers how many tasks started.
     */
    async startDue(now: Date): Promise<number> {
      return db.transaction(async (tx) => {
        const due = await tx
          .select({ id: tasks.id, companyId: tasks.companyId })
          .from(tasks)
          .where(and(eq(tasks.status, "scheduled"), lte(tasks.startsAt, now), or(isNull(tasks.goalId), notInArray(tasks.goalId, tx.select({ id: goals.id }).from(goals).where(eq(goals.status, "proposed"))))))
          .orderBy(...(failed.size > 0 ? [sql`array_position(array[${sql.join([...failed.keys()].map((id) => sql`${id}`), sql`, `)}]::uuid[], ${tasks.id}) nulls first`] : []), tasks.startsAt, tasks.id)
          .limit(startsPerTick)
          .for("update", { skipLocked: true });
        let started = 0;
        for (const row of due) {
          try {
            if (await tx.transaction((savepoint) => deps.tasks.startScheduledWithin(savepoint, row.companyId, row.id))) started += 1;
            failed.delete(row.id);
          } catch (error) {
            markFailed(row.id);
            log.error("a scheduled task did not start", { companyId: row.companyId, taskId: row.id, error: error instanceof Error ? error.message : String(error) });
          }
        }
        if (started > 0) log.info("scheduled work started", { started });
        return started;
      });
    },
  };
}

export type ScheduleService = ReturnType<typeof createScheduleService>;
