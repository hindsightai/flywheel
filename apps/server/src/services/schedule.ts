import { and, eq, inArray, isNotNull, notInArray } from "drizzle-orm";
import { deliverableTypes, goals, tasks, type Executor } from "@hindsight-os/db";
import type { Actor, GoalWarning, ScheduleItem, Task } from "@hindsight-os/shared";
import { ConflictError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import type { BusinessFunctionRow } from "../repos/business-functions";
import { lockTask, type TaskRow } from "../repos/tasks";
import type { TaskService } from "./tasks";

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
const NOT_SCHEDULED = (status: string) => `The task is ${status}. Only a scheduled task moves on the schedule.`;

/** One item of planned work, as the warning reads it. */
export interface PlannedResult {
  goalId: string | null;
  startsAt: Date;
  typeId: string | null;
}

/** The end of a goal: the end of its `endOn` day, in UTC. */
export const endOfDay = (day: string): number => Date.parse(`${day}T00:00:00Z`) + DAY_MS;

/**
 * True when the goal ends before the result of its last item can be read (PRD 4.2 and 4.5). The result of an item
 * shows `resultAfterHours` of its deliverable type after it starts. An item with no type, or a type with no wait, shows
 * its result at its start. Items of other goals do not count.
 */
export function endsBeforeResults(goal: { id: string; endOn: string }, items: readonly PlannedResult[], typesById: ReadonlyMap<string, { resultAfterHours: number | null }>): boolean {
  const end = endOfDay(goal.endOn);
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
  return endsBeforeResults(goal, items, new Map(types.map((type) => [type.id, type]))) ? ["ends-before-results"] : [];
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
  startsAt: string;
  goalId: string | null;
}

/**
 * The 400s of a list of items. Each refusal names the field of its item, such as `items.1.startsAt`. A goal must be
 * proposed or active. Work for a proposed goal waits until the goal is active (PRD 4.4).
 */
export async function checkItems(db: Executor, companyId: string, fn: Pick<BusinessFunctionRow, "id">, items: readonly ScheduleItem[], now: Date): Promise<CheckedItem[]> {
  const typeKeys = [...new Set(items.map((item) => item.deliverableType).filter((key): key is string => key !== null))];
  const goalIds = [...new Set(items.map((item) => item.goalId).filter((id): id is string => id !== null))];
  const types = typeKeys.length > 0 ? await db.select({ key: deliverableTypes.key }).from(deliverableTypes).where(and(eq(deliverableTypes.businessFunctionId, fn.id), inArray(deliverableTypes.key, typeKeys))) : [];
  const open = goalIds.length > 0 ? await db.select({ id: goals.id }).from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), inArray(goals.id, goalIds), inArray(goals.status, ["proposed", "active"]))) : [];
  const known = new Set(types.map((type) => type.key));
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
    checked.push({ title: item.title, description: item.description, assignee: item.assignee, deliverableType: item.deliverableType, startsAt: item.startsAt, goalId: item.goalId });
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
