import { and, eq, inArray, isNotNull, isNull, lte, ne, notExists, notInArray, or, sql } from "drizzle-orm";
import { deliverableTypes, goals, measures, newId, resultCheckMeasures, tasks, workProducts as workProductsTable, type Database, type Executor } from "@hindsightai/db";
import { SYSTEM_ACTOR, type Actor, type GoalStatus, type GoalWarning, type ScheduleItem, type Task } from "@hindsightai/shared";
import { ConflictError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import type { Logger } from "../log";
import { commitmentsOfFunctions, findFunction, rateOfFunction, wipCapOfFunction, type BusinessFunctionRow, type DeliverableTypeRow } from "../repos/business-functions";
import { leadOfFunction } from "../repos/function-of-task";
import { insertActivity } from "../repos/task-activity";
import { lockTask, type TaskRow } from "../repos/tasks";
import { workOutcomeSql } from "../repos/work-outcomes";
import { waitingToGoOut } from "../repos/work-product-reads";
import type { BlockerService } from "./blockers";
import { dayIn } from "./business-functions";
import { identityFieldIn } from "../repos/function-of-task";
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
const NO_DESCRIPTION = "An item with a deliverable type needs a description. The description is the first task of the work product.";
const HELD_IDENTITY = (item: number, identity: string, value: string) => `Item ${item} has the same ${identity} as an item that waits for the boss: ${JSON.stringify(value)}.`;
/** What the history of a work product says when its item leaves the schedule. */
export const OFF_THE_SCHEDULE = "The item was taken off the schedule.";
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

/**
 * A time in words, in the timezone of the function: "Nov 21, 2026, 09:00 MT". The web app writes a day, a 24 hour
 * clock and the short name of a zone in these forms. A function with no timezone reads in UTC, and the words say UTC.
 */
export function startWords(at: Date, timezone: string): string {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, dateStyle: "medium" }).format(at);
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  const zone = timezone === "UTC" ? "UTC" : (new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "shortGeneric" }).formatToParts(at).find((part) => part.type === "timeZoneName")?.value ?? timezone);
  return `${day}, ${clock} ${zone}`;
}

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
  const workProductIds = [...new Set(planned.map((row) => row.workProductId).filter((id): id is string => id !== null))];
  // The type of an item is the type of its work product.
  const types =
    workProductIds.length > 0
      ? await db
          .select({ workProductId: workProductsTable.id, id: deliverableTypes.id, resultAfterHours: deliverableTypes.resultAfterHours })
          .from(workProductsTable)
          .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProductsTable.typeId))
          .where(and(eq(workProductsTable.companyId, companyId), inArray(workProductsTable.id, workProductIds)))
      : [];
  const typeOf = new Map(types.map((type) => [type.workProductId, type.id]));
  const items = planned.map((row) => ({ goalId: row.goalId, startsAt: row.startsAt!, typeId: row.workProductId ? (typeOf.get(row.workProductId) ?? null) : null }));
  const functionId = planned[0]?.businessFunctionId ?? null;
  const zone = functionId ? await zoneOf(db, functionId) : "UTC";
  return endsBeforeResults(goal, items, new Map(types.map((type) => [type.id, type])), zone) ? ["ends-before-results"] : [];
}

/** The scheduled work of a goal in words, for the request of the goal. */
export async function goalScheduleInWords(db: Executor, companyId: string, goalId: string): Promise<string> {
  const planned = (await plannedOfGoal(db, companyId, goalId)).filter((row) => row.status === "scheduled");
  if (planned.length === 0) return "No scheduled tasks are linked to this target.";
  const zone = planned[0]!.businessFunctionId ? await zoneOf(db, planned[0]!.businessFunctionId) : "UTC";
  return [`Work on the schedule for this goal:`, ...planned.map((row) => `- ${row.title}, starts ${startWords(row.startsAt!, zone)}`)].join("\n");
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
export type ScheduleWorkProducts = Pick<WorkProductService, "openWithIdentity" | "checkNew">;

/** What an item gives for the checks of its work product. A checked item and an item of a held ask both have it. */
type ItemOfWork = Pick<CheckedItem, "deliverableType" | "fields" | "description" | "startsAt">;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** A period in words: whole days, else whole hours, else minutes. */
const periodWords = (minutes: number) => (minutes % 1440 === 0 ? plural(minutes / 1440, "day") : minutes % 60 === 0 ? plural(minutes / 60, "hour") : plural(minutes, "minute"));

/**
 * The first added start that breaks the rate, or null. A rate is `count` work products in `periodMinutes`, and the
 * period has no first day. So each span of `periodMinutes` that begins at a start can hold `count` starts. The added
 * starts are checked in their order, each against the existing starts and the added starts before it. The sentence
 * gives the first and the last day of the full span, in the zone.
 */
export function rateRefusal(existing: readonly Date[], added: readonly Date[], rate: { count: number; periodMinutes: number }, zone: string): { index: number; sentence: string } | null {
  const period = rate.periodMinutes * 60_000;
  const starts = existing.map((start) => start.getTime());
  for (const [index, start] of added.entries()) {
    const at = start.getTime();
    starts.push(at);
    // A span that holds this start begins at a start that is at most 1 period before it.
    const full = starts.filter((begin) => begin <= at && at < begin + period).sort((a, b) => a - b).find((begin) => starts.filter((other) => begin <= other && other < begin + period).length > rate.count);
    if (full === undefined) continue;
    const lastDay = new Date(full + Math.max(period - DAY_MS, 0));
    return { index, sentence: `The commitment is ${plural(rate.count, "work product")} in ${periodWords(rate.periodMinutes)}. ${dayIn(zone, new Date(full))} to ${dayIn(zone, lastDay)} already has ${rate.count}.` };
  }
  return null;
}

/** A 400 when an item with a type puts more work products into 1 period than the rate of the function has. A task with a work product and a start counts until it is cancelled. */
async function requireInsideRate(db: Executor, companyId: string, fn: Pick<BusinessFunctionRow, "id">, items: readonly ItemOfWork[]): Promise<void> {
  const typed = items.flatMap((item, n) => (item.deliverableType === null ? [] : [{ n, start: new Date(item.startsAt) }]));
  const rate = typed.length > 0 ? await rateOfFunction(db, fn.id) : null;
  if (!rate) return;
  const existing = await db
    .select({ startsAt: tasks.startsAt })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), isNotNull(tasks.workProductId), isNotNull(tasks.startsAt), ne(tasks.status, "cancelled")));
  const refusal = rateRefusal(existing.map((row) => row.startsAt!), typed.map((item) => item.start), rate, rate.timezone);
  if (refusal) throw new ValidationError(refusal.sentence, { field: `items.${typed[refusal.index]!.n}.startsAt` });
}

/** The types of the function that the items give, by key. */
async function typesOfItems(db: Executor, fn: Pick<BusinessFunctionRow, "id">, items: readonly ItemOfWork[]): Promise<Map<string, DeliverableTypeRow>> {
  const keys = [...new Set(items.map((item) => item.deliverableType).filter((key): key is string => key !== null))];
  const types = keys.length > 0 ? await db.select().from(deliverableTypes).where(and(eq(deliverableTypes.businessFunctionId, fn.id), inArray(deliverableTypes.key, keys))) : [];
  return new Map(types.map((type) => [type.key, type]));
}

/** The identity of the work product of an item: the field of its type and the value. Null when the type has no identity, or the item gives no value. */
async function identityOf(db: Executor, companyId: string, type: DeliverableTypeRow, fields: Record<string, unknown>): Promise<{ field: string; value: string } | null> {
  const field = identityFieldIn(type.fields);
  const value = field ? fields[field] : undefined;
  return !field || value === undefined || value === null || value === "" ? null : { field, value: String(value) };
}

/**
 * The 400s of the work product that each item with a type creates. The type is of the function. The item has a
 * description, and its fields are those of the type. No open work product of the type has the identity of the item,
 * and no earlier item of the list has it. The items stay inside the rate of the commitment. A person's yes to a held
 * list runs these checks again.
 */
export async function checkWorkProductsOfItems(db: Executor, companyId: string, fn: Pick<BusinessFunctionRow, "id">, items: readonly ItemOfWork[], workProducts: ScheduleWorkProducts): Promise<void> {
  const types = await typesOfItems(db, fn, items);
  const seen: Array<{ type: string; value: string }> = [];
  for (const [n, item] of items.entries()) {
    const field = `items.${n}.fields`;
    if (item.deliverableType === null) {
      if (Object.keys(item.fields).length > 0) throw new ValidationError(NO_TYPE_NO_FIELDS, { field });
      seen.push({ type: "", value: "" });
      continue;
    }
    const type = types.get(item.deliverableType);
    if (!type) throw new ValidationError(NOT_A_TYPE, { field: `items.${n}.deliverableType`, deliverableType: item.deliverableType });
    if (item.description.trim() === "") throw new ValidationError(NO_DESCRIPTION, { field: `items.${n}.description` });
    try {
      workProducts.checkNew(type, item.fields);
    } catch (error) {
      if (error instanceof ValidationError) throw new ValidationError(error.message, { ...error.details, field });
      throw error;
    }
    const identity = await identityOf(db, companyId, type, item.fields);
    seen.push({ type: identity ? type.key : "", value: identity?.value ?? "" });
    if (!identity) continue;
    const open = await workProducts.openWithIdentity(db, companyId, type, item.fields);
    if (open) throw new ValidationError(OPEN_ALREADY(type.label, identity.field, identity.value, open), { field, workProductId: open });
    const earlier = seen.findIndex((other, m) => m < n && other.type === type.key && other.value === identity.value);
    if (earlier >= 0) throw new ValidationError(SAME_IDENTITY(earlier + 1, n + 1, identity.field, identity.value), { field });
  }
  await requireInsideRate(db, companyId, fn, items);
}

/** A 400 when an item has the identity of an item that waits for a person's yes. A yes to both would create the same work product 2 times. */
export async function requireNoHeldIdentity(db: Executor, companyId: string, fn: Pick<BusinessFunctionRow, "id">, held: readonly ItemOfWork[], items: readonly ItemOfWork[]): Promise<void> {
  if (held.length === 0) return;
  const types = await typesOfItems(db, fn, [...held, ...items]);
  const identityOfItem = async (item: ItemOfWork) => {
    const type = item.deliverableType ? types.get(item.deliverableType) : undefined;
    const identity = type ? await identityOf(db, companyId, type, item.fields) : null;
    return type && identity ? { ...identity, key: `${type.key}:${identity.value}` } : null;
  };
  const waiting = new Set((await Promise.all(held.map(identityOfItem))).flatMap((identity) => (identity ? [identity.key] : [])));
  for (const [n, item] of items.entries()) {
    const identity = await identityOfItem(item);
    if (identity && waiting.has(identity.key)) throw new ValidationError(HELD_IDENTITY(n + 1, identity.field, identity.value), { field: `items.${n}.fields` });
  }
}

/**
 * The 400s of a list of items. Each refusal names the field of its item, such as `items.1.startsAt`. A goal must be
 * proposed or active. Work for a proposed goal waits until the goal is active (PRD 4.4).
 */
export async function checkItems(db: Executor, companyId: string, fn: Pick<BusinessFunctionRow, "id">, items: readonly ScheduleItem[], now: Date, workProducts: ScheduleWorkProducts): Promise<CheckedItem[]> {
  const goalIds = [...new Set(items.map((item) => item.goalId).filter((id): id is string => id !== null))];
  const open = goalIds.length > 0 ? await db.select({ id: goals.id }).from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), inArray(goals.id, goalIds), inArray(goals.status, ["proposed", "active"]))) : [];
  const openGoals = new Set(open.map((goal) => goal.id));
  const checked: CheckedItem[] = [];
  for (const [n, item] of items.entries()) {
    requireFuture(item.startsAt, now, `items.${n}.startsAt`);
    if (item.goalId !== null && !openGoals.has(item.goalId)) throw new ValidationError(NOT_A_GOAL, { field: `items.${n}.goalId`, goalId: item.goalId });
    if (item.assignee.kind === "agent") {
      const agent = await findAgent(db, companyId, item.assignee.id);
      if (!agent || agent.status === "retired") throw new ValidationError(NOT_AN_AGENT, { field: `items.${n}.assignee` });
    }
    checked.push({ title: item.title, description: item.description, assignee: item.assignee, deliverableType: item.deliverableType, fields: item.fields, startsAt: item.startsAt, goalId: item.goalId });
  }
  await checkWorkProductsOfItems(db, companyId, fn, checked, workProducts);
  return checked;
}

/**
 * Puts each item on the schedule. An item with a type creates its work product in the first stage, and the item is the
 * first task of that work product. An item with no type is a plain task. Each task has the status `scheduled` and
 * wakes nobody: the start wakes its assignee. The asking agent is the creator of each task and of each work product,
 * also on a person's yes. `by` is who did the act. Answers the task of each item.
 */
export async function scheduleWithin(tx: Executor, services: { tasks: Pick<TaskService, "createWithin">; workProducts: Pick<WorkProductService, "createWithin"> }, companyId: string, fn: Pick<BusinessFunctionRow, "id">, items: readonly CheckedItem[], agentId: string, by: Actor): Promise<Task[]> {
  const types = await typesOfItems(tx, fn, items);
  const agent = { kind: "agent" as const, id: agentId };
  const made: Task[] = [];
  for (const item of items) {
    const startsAt = new Date(item.startsAt);
    const type = item.deliverableType ? types.get(item.deliverableType) : undefined;
    if (item.deliverableType && !type) throw new ValidationError(NOT_A_TYPE, { deliverableType: item.deliverableType });
    if (type) {
      const created = await services.workProducts.createWithin(tx, { companyId, functionId: fn.id, typeId: type.id, title: item.title, fields: item.fields, source: "agent", by: agent, task: { title: item.title, description: item.description }, scheduled: { assignee: item.assignee, startsAt, goalId: item.goalId } });
      made.push(created.openedTask!);
      continue;
    }
    const args = { title: item.title, description: item.description, status: "scheduled" as const, priority: 0, assignee: item.assignee, parentTaskId: null, dueDate: null, businessFunctionId: fn.id };
    made.push(await services.tasks.createWithin(tx, companyId, args, by, { silentAssign: true, createdBy: agent, startsAt, goalId: item.goalId }));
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

async function resultMeasures(tx: Executor, companyId: string, functionId: string) {
  return tx.select({ id: measures.id, key: measures.key, meaning: measures.meaning }).from(measures)
    .where(and(eq(measures.companyId, companyId), eq(measures.businessFunctionId, functionId), ne(measures.source, "count")))
    .orderBy(measures.key);
}

function forResultType(defined: Awaited<ReturnType<typeof resultMeasures>>, typeKey: string) {
  return defined.filter(({ meaning }) => meaning?.subject === "work_product" && (!meaning.workProductTypeKey || meaning.workProductTypeKey === typeKey));
}

async function expectMeasures(tx: Executor, companyId: string, businessFunctionId: string, taskId: string, expected: { id: string }[]) {
  if (expected.length) await tx.insert(resultCheckMeasures).values(expected.map(({ id: measureId }) => ({ companyId, businessFunctionId, taskId, measureId })));
}

/** Classifying a function also gives its still-open legacy checks their first list of expected readings. */
export async function upgradePendingChecksWithin(tx: Executor, companyId: string, functionId: string) {
  const pending = await tx.select({ taskId: tasks.id, typeKey: deliverableTypes.key }).from(tasks)
    .innerJoin(workProductsTable, and(eq(workProductsTable.id, tasks.resultOfWorkProductId), eq(workProductsTable.companyId, companyId), eq(workProductsTable.businessFunctionId, functionId)))
    .innerJoin(deliverableTypes, and(eq(deliverableTypes.id, workProductsTable.typeId), eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId)))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, functionId), notInArray(tasks.status, [...CLOSED]),
      notExists(tx.select({ id: resultCheckMeasures.taskId }).from(resultCheckMeasures).where(eq(resultCheckMeasures.taskId, tasks.id)))))
    .orderBy(tasks.id);
  if (!pending.length) return;
  const defined = await resultMeasures(tx, companyId, functionId);
  for (const { taskId, typeKey } of pending) {
    const expected = forResultType(defined, typeKey);
    if (!expected.length) continue;
    const check = await lockTask(tx, companyId, taskId);
    if (!check || check.status === "done" || check.status === "cancelled") continue;
    await expectMeasures(tx, companyId, functionId, taskId, expected);
    const line = "- Expected measures: " + expected.map(({ key }) => key).join(", ");
    await tx.update(tasks).set({ description: [check.description, line].filter(Boolean).join("\n"), updatedAt: new Date() })
      .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, functionId), eq(tasks.id, taskId)));
  }
}

/** The title of the result check of a work product (PRD 4.5). A type that reads at more than one offset names the offset. */
export const resultCheckTitle = (workProductTitle: string, offsetHours: number | null = null): string =>
  (offsetHours === null ? `Read the result of ${workProductTitle}` : `Read the result of ${workProductTitle} at ${offsetWords(offsetHours)}`).slice(0, 500);

/**
 * PRD 4.5 and Task G1: the work product went out, so its result checks go on the schedule. Each offset of the type gets
 * one check, which starts at the declared outcome time plus the offset. Its reader is the function's `resultReaderAgentId` while that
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
  workProduct: { id: string; companyId: string; businessFunctionId: string; title: string; createdByTaskId: string | null },
  type: { key: string; resultAfterHours: number | null; resultReadsAtHours?: readonly number[] | null },
  movedByTaskId: string | null,
  completedAt: Date,
  published: boolean,
  scheduleAfter?: Date,
): Promise<Task[]> {
  const offsets = readOffsetsOf(type);
  if (offsets.length === 0) return [];
  const anchor = published ? "publication" : "it went out";
  if (published) {
    // Earlier versions scheduled these from handoff. Preserve completed checks and later owner-selected times.
    const offset = sql`coalesce(${tasks.resultOffsetHours}, ${type.resultAfterHours}::int, 0) * interval '1 hour'`;
    const earliest = sql`${completedAt.toISOString()}::timestamptz + ${offset}`;
    await tx.update(tasks).set({ startsAt: earliest }).where(and(eq(tasks.companyId, workProduct.companyId),
      eq(tasks.resultOfWorkProductId, workProduct.id), eq(tasks.status, "scheduled"), sql`${tasks.startsAt} < ${earliest}`));
  }
  const existing = await tx.select({ offset: tasks.resultOffsetHours }).from(tasks).where(and(eq(tasks.companyId, workProduct.companyId), eq(tasks.resultOfWorkProductId, workProduct.id)));
  if (existing.some((row) => row.offset === null)) return [];
  // A correction can establish publication weeks later. Never manufacture missed readings.
  const missing = offsets.filter(offset => !existing.some(row => row.offset === offset) &&
    (!scheduleAfter || completedAt.getTime() + offset * HOUR_MS > scheduleAfter.getTime()));
  if (missing.length === 0) return [];
  const fn = await findFunction(tx, workProduct.companyId, workProduct.businessFunctionId);
  const reader = (await usableReader(tx, workProduct.companyId, workProduct.businessFunctionId, fn?.resultReaderAgentId ?? null)) ?? (await leadOfFunction(tx, workProduct.companyId, workProduct.businessFunctionId));
  if (!reader) {
    log.warn("no result check: the function has no reader and no lead", { companyId: workProduct.companyId, workProductId: workProduct.id });
    return [];
  }
  const goalId = (await goalOfTasks(tx, workProduct.companyId, [workProduct.createdByTaskId, movedByTaskId])) ?? (await goalOfWorkProduct(tx, workProduct.companyId, workProduct.id));
  const expected = forResultType(await resultMeasures(tx, workProduct.companyId, workProduct.businessFunctionId), type.key);
  const made: Task[] = [];
  for (const offset of missing) {
    const named = offsets.length > 1 ? offset : null;
    const check = await taskService.openTriggered(tx, {
      companyId: workProduct.companyId,
      businessFunctionId: workProduct.businessFunctionId,
      agentId: reader,
      title: resultCheckTitle(workProduct.title, named),
      start: { at: new Date(completedAt.getTime() + offset * HOUR_MS) },
      facts: [
        ["Work product", JSON.stringify(workProduct.title)],
        ["workProductId", workProduct.id],
        ...(expected.length ? [["Expected measures", expected.map((measure) => measure.key).join(", ")] as [string, string]] : []),
        ["Offset", `${offset} hours after ${anchor} (${offsetWords(offset)})${type.resultAfterHours !== null && offset < type.resultAfterHours ? `. This reading is early. The result wait of this kind of work ends ${type.resultAfterHours} hours after ${anchor}` : ""}`],
      ],
      skill: "learning-from-results",
      links: { goalId, resultOfWorkProductId: workProduct.id, resultOffsetHours: offset },
    });
    await expectMeasures(tx, workProduct.companyId, workProduct.businessFunctionId, check.id, expected);
    made.push(check);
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

/** The goal of the earliest task of the work product that has one. An item on the schedule gives its goal to the first task. */
async function goalOfWorkProduct(db: Executor, companyId: string, workProductId: string): Promise<string | null> {
  const [row] = await db.select({ goalId: tasks.goalId }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId), isNotNull(tasks.goalId))).orderBy(tasks.createdAt, tasks.id).limit(1);
  return row?.goalId ?? null;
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
  /** The reason on a task whose start waits for the cap. */
  blockers: Pick<BlockerService, "block">;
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
     *
     * A task of a work product does not start while the cap of its function is full. It stays scheduled with the
     * reason `wip_cap`, and nobody wakes. Each tick asks again, after the due tasks that do not wait for the cap.
     * One tick reads the count of each function 1 time. Answers how many tasks started.
     */
    async startDue(now: Date): Promise<number> {
      return db.transaction(async (tx) => {
        // Legacy result checks may already be scheduled from a reported handoff. Recheck their declared publication window.
        const resultReady = sql`case when ${tasks.resultOfWorkProductId} is null then true else (
          select case when (o.value->>'publicationExpected')::boolean then
            o.value->>'status' = 'published' and (o.value->>'completedAt')::timestamptz
              + coalesce(${tasks.resultOffsetHours}, t.result_after_hours, 0) * interval '1 hour' <= ${now.toISOString()}::timestamptz
            else true end
          from flywheel.work_products candidate
          join flywheel.deliverable_types t on t.id = candidate.type_id
          cross join lateral (select ${workOutcomeSql(sql`candidate.id`)} as value) o
          where candidate.id = ${tasks.resultOfWorkProductId}
        ) end`;
        const due = await tx
          .select({ id: tasks.id, companyId: tasks.companyId, workProductId: tasks.workProductId, businessFunctionId: tasks.businessFunctionId, blockedReasonCode: tasks.blockedReasonCode, blockedReasonParams: tasks.blockedReasonParams })
          .from(tasks)
          .where(and(eq(tasks.status, "scheduled"), lte(tasks.startsAt, now), resultReady, or(isNull(tasks.goalId), notInArray(tasks.goalId, tx.select({ id: goals.id }).from(goals).where(eq(goals.status, "proposed"))))))
          .orderBy(sql`(${tasks.blockedReasonCode} is not distinct from 'wip_cap')`, ...(failed.size > 0 ? [sql`array_position(array[${sql.join([...failed.keys()].map((id) => sql`${id}`), sql`, `)}]::uuid[], ${tasks.id}) nulls first`] : []), tasks.startsAt, tasks.id)
          .limit(startsPerTick)
          .for("update", { skipLocked: true });
        const full = new Map<string, { waiting: number; cap: number } | null>();
        /** The count and the cap of the function when the cap is full, else null. */
        const fullCapOf = async (companyId: string, functionId: string) => {
          if (!full.has(functionId)) {
            const cap = await wipCapOfFunction(tx, functionId);
            const waiting = cap === null ? 0 : await waitingToGoOut(tx, companyId, functionId);
            full.set(functionId, cap !== null && waiting >= cap ? { waiting, cap } : null);
          }
          return full.get(functionId)!;
        };
        let started = 0;
        for (const row of due) {
          try {
            const waits = row.workProductId && row.businessFunctionId ? await fullCapOf(row.companyId, row.businessFunctionId) : null;
            if (waits) {
              const params = row.blockedReasonParams as { waiting?: unknown; cap?: unknown } | null;
              const said = row.blockedReasonCode === "wip_cap" && params?.waiting === waits.waiting && params.cap === waits.cap;
              if (!said) await tx.transaction((savepoint) => deps.blockers.block(savepoint, { companyId: row.companyId, taskId: row.id, cause: "wip_cap", params: waits }));
              continue;
            }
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
