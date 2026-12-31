import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { agents, businessFunctions, inboxSubjects, requestThreadSources, requestThreads, documents, routineRuns, routines, runs, taskRelations, tasks, workProducts, type Executor } from "@hindsightai/db";
import type { Actor, ActorKind, BlockedReasonParams, Task, TaskStatus, TaskSummary } from "@hindsightai/shared";
import { deliveryOrigin, isDelivery, assignmentOwners, workerChanged } from "./assignment-origin";
import { ConflictError } from "../errors";
import { mailRecipient } from "./mail-recipient";
import { toActor } from "../db/actors";
import { toBlockedReason } from "../db/blocked";

export type TaskRow = typeof tasks.$inferSelect;
export type NewTaskRow = typeof tasks.$inferInsert;

export const isClosed = (status: TaskStatus) => status === "done" || status === "cancelled";

/** A running task parks on the production cap until capacity is checked again. */
export function isAgentCapacityWait(task: Pick<TaskRow, "blockedReasonCode" | "blockedReasonParams"> | null): boolean {
  return task?.blockedReasonCode === "wip_cap" && typeof task.blockedReasonParams?.capacityFunctionId === "string";
}

export const outsideAgentCapacityWait = sql`(${tasks.blockedReasonCode} is distinct from 'wip_cap' or jsonb_typeof(${tasks.blockedReasonParams}->'capacityFunctionId') is distinct from 'string')`;

export function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    defaultDecisionSlotId: row.id,
    ...(row.requiredSource && { requiredSource: row.requiredSource }),
    companyId: row.companyId,
    teamId: row.teamId,
    identifier: row.identifier,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    assignee: toActor(row.assigneeKind, row.assigneeId),
    parentTaskId: row.parentTaskId,
    returnMode: row.returnMode,
    dueDate: row.dueDate,
    createdBy: toActor(row.createdByKind, row.createdById),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    blockedReason: toBlockedReason(row.blockedReasonCode, row.blockedReasonParams, row.blockedSince),
    routineRunId: row.routineRunId,
    businessFunctionId: row.businessFunctionId,
    fields: row.fields,
    workProductId: row.workProductId,
    workProductStageId: row.workProductStageId,
    waitingOn: row.waitingOn,
    waitingSince: row.waitingSince ? row.waitingSince.toISOString() : null,
    resolution: row.resolution,
    movesMeasureId: row.movesMeasureId,
    setupSlotKey: row.setupSlotKey,
    setupToolIdentity: row.setupToolIdentity,
    setupOptional: row.setupOptional,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    goalId: row.goalId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toTaskSummary(row: TaskRow): TaskSummary {
  return {
    id: row.id,
    identifier: row.identifier,
    title: row.title,
    status: row.status,
    priority: row.priority,
    assignee: toActor(row.assigneeKind, row.assigneeId),
    blockedReason: toBlockedReason(row.blockedReasonCode, row.blockedReasonParams, row.blockedSince),
  };
}

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface TaskChanges {
  requiredSource?: TaskRow["requiredSource"];
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: number;
  assigneeKind?: ActorKind | null;
  assigneeId?: string | null;
  parentTaskId?: string | null;
  returnMode?: TaskRow["returnMode"];
  dueDate?: string | null;
  completedAt?: Date | null;
  businessFunctionId?: string | null;
  fields?: Record<string, unknown>;
  waitingOn?: string | null;
  waitingSince?: Date | null;
  resolution?: string | null;
  /** PRD 4.4: when a scheduled task starts. */
  startsAt?: Date | null;
  /** Part E: entry to the stage clears the mark. */
  waitsForStage?: boolean;
}

/**
 * Part 8, Task 8.3: the key of the document that marks a function's standing task.
 *
 * UX fixes, Task 3: the install makes no standing task now, and no work hangs under one. An organization installed
 * between the two keeps its standing task. The function names it, so the board and the tree leave it out.
 */
export const STANDING_INSTRUCTIONS_KEY = "standing-instructions";

/** The old standing task of each function, by function id. A function with none has no entry. */
export async function standingTasksOf(db: Executor, companyId: string, businessFunctionIds: readonly string[]): Promise<Map<string, string>> {
  if (businessFunctionIds.length === 0) return new Map();
  const rows = await db
    .select({ id: tasks.id, businessFunctionId: tasks.businessFunctionId })
    .from(tasks)
    .innerJoin(documents, and(eq(documents.ownerKind, "task"), eq(documents.ownerId, tasks.id), eq(documents.key, STANDING_INSTRUCTIONS_KEY)))
    .where(and(eq(tasks.companyId, companyId), inArray(tasks.businessFunctionId, [...businessFunctionIds]), isNull(tasks.parentTaskId)))
    .orderBy(asc(tasks.createdAt));
  const out = new Map<string, string>();
  // The oldest one.
  for (const row of rows) if (row.businessFunctionId && !out.has(row.businessFunctionId)) out.set(row.businessFunctionId, row.id);
  return out;
}

/** Spec §6 list filters; every member is optional and they combine with AND. */
export interface TaskFilter {
  status?: readonly TaskStatus[];
  assignee?: Actor;
  parentTaskId?: string;
  q?: string;
  /** Only tasks that carry a blocked reason. */
  blocked?: boolean;
  /** P6b W10: leave out, or keep only, the tasks a routine materialised. */
  hideRoutineRuns?: boolean;
  routineRunsOnly?: boolean;
  /** Part 3: only the tasks of one function, or the tasks of the work products of one deliverable type. */
  businessFunctionId?: string;
  deliverableTypeId?: string;
  /** Only the tasks that belong to a business function. */
  inFunction?: boolean;
  /** The tasks of a function, and the tasks with no function that an agent on a team holds. */
  teamWork?: boolean;
  teamId?: string;
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findTask(db: Executor, companyId: string, id: string): Promise<TaskRow | null> {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))).limit(1);
  return row ?? null;
}

/** The task a run worked on, for the origin walk. Null when the run is gone or worked on no task. */
export async function findTaskOfRun(db: Executor, companyId: string, runId: string): Promise<string | null> {
  const [row] = await db.select({ taskId: runs.taskId }).from(runs).where(and(eq(runs.companyId, companyId), eq(runs.id, runId))).limit(1);
  return row?.taskId ?? null;
}

/** The routine that a routine run fired, by id and name. Null when the run is gone. */
export async function findRoutineOfRun(db: Executor, companyId: string, routineRunId: string): Promise<{ id: string; name: string } | null> {
  const [row] = await db
    .select({ id: routines.id, name: routines.name })
    .from(routineRuns)
    .innerJoin(routines, eq(routines.id, routineRuns.routineId))
    .where(and(eq(routineRuns.companyId, companyId), eq(routineRuns.id, routineRunId)))
    .limit(1);
  return row ?? null;
}

/**
 * The same row as `findTask`, held until the transaction ends. Every writer of `blocked_reason_*` takes this first.
 *
 * The sentence on a task is a read-modify-write: look at what is still open, decide, write the answer. Two of those
 * running at once on one task is not hypothetical — the operator answering a question and a finishing run both end in
 * a governance recompute — and without a lock the loser's stale decision lands last. What that produced was a task
 * still asking for an answer to a question already answered, permanently, because the only thing that clears such a
 * sentence is the answer the operator had already given. `governance-race.test.ts` is that interleaving, written out.
 *
 * The lock is `FOR NO KEY UPDATE`, the lock that an UPDATE of the row takes. Two of them on one task take turns. It
 * does not wait for the key-share lock that an insert of a comment, an activity row or a card takes on its task.
 * With `FOR UPDATE`, two transactions that each inserted such a row and then locked the task waited on each other,
 * and Postgres ended one of them as a deadlock. The governance e2e flow failed 5 times in 12 runs on it.
 *
 * Callers must already be in a transaction: a lock outside one is released by the statement that took it, which
 * looks like a lock and is not. `blockers.block` and `clear` open their own when the caller passes no executor.
 */
export async function lockTask(db: Executor, companyId: string, id: string): Promise<TaskRow | null> {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))).limit(1).for("no key update");
  return row ?? null;
}

// Closing can write a receipt on an older thread. Internal closures that
// have no run admission must take those rows in the same order as admission.
export async function lockTaskWithThreads(tx: Executor, companyId: string, id: string, skipLocked = false) {
  const threads = tx.select({ id: inboxSubjects.taskId }).from(inboxSubjects)
    .where(and(eq(inboxSubjects.companyId, companyId), eq(inboxSubjects.assignmentId, id)));
  const rows = await tx.select().from(tasks).where(and(eq(tasks.companyId, companyId),
    or(eq(tasks.id, id), inArray(tasks.id, threads)))).orderBy(tasks.id).for("no key update", skipLocked ? { skipLocked } : {});
  const byId = new Map(rows.map(row => [row.id, row]));
  return { task: byId.get(id), byId };
}

export async function findTaskByIdentifier(db: Executor, companyId: string, identifier: string): Promise<TaskRow | null> {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.identifier, identifier))).limit(1);
  return row ?? null;
}

export async function insertTask(db: Executor, row: NewTaskRow): Promise<TaskRow> {
  const [inserted] = await db.insert(tasks).values(row).returning();
  if (!inserted) throw new Error("insert into tasks returned no row");
  return inserted;
}

export async function updateTask(db: Executor, companyId: string, id: string, changes: TaskChanges): Promise<TaskRow | null> {
  const update = async (tx: Executor) => (await tx.update(tasks).set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))).returning())[0] ?? null;
  const mayReopen = changes.status !== undefined && !isClosed(changes.status);
  if (!mayReopen && changes.assigneeKind === undefined && changes.assigneeId === undefined && changes.businessFunctionId === undefined)
    return update(db);
  return db.transaction(async tx => {
    const current = await lockTask(tx, companyId, id);
    if (!current) return null;
    const changed = workerChanged(current, changes);
    if (changed || (mayReopen && isClosed(current.status))) {
      const origin = await deliveryOrigin(tx, companyId, id);
      if (isDelivery(origin)) {
        if (changed) throw new ConflictError("Keep the assignment worker and function. Delegate a child task for help.");
        const [owner] = await assignmentOwners(tx, current);
        if (!owner || owner.reasons.length) throw new ConflictError("Check the assignment worker, function and conversation before reopening.", { reasons: owner?.reasons });
      }
    }
    if (changes.assigneeKind !== "agent" || !changes.assigneeId) return update(tx);
    const row = await update(tx);
    if (!row || !row.assigneeId || (row.conversationAgentId && row.assigneeId !== row.conversationAgentId)) return row;
    // The immutable request sender remains in history. Only transfer a decision within its original visibility.
    const slot = tx.select({ id: requestThreadSources.threadId }).from(requestThreadSources).where(and(
      eq(requestThreadSources.companyId, companyId), eq(requestThreadSources.sourceKind, "task_decision")));
    const [scope] = await tx.select({ recipient: mailRecipient, teamId: agents.teamId }).from(tasks)
      .innerJoin(agents, and(eq(agents.id, row.assigneeId), eq(agents.companyId, companyId), eq(agents.status, "active"))).where(eq(tasks.id, id));
    if (scope) await tx.update(requestThreads).set({ ownerAgentId: row.assigneeId }).where(and(
      eq(requestThreads.companyId, companyId), eq(requestThreads.sourceTaskId, id), inArray(requestThreads.id, slot),
      sql`${requestThreads.teamId} is not distinct from ${scope.teamId}::uuid and ${requestThreads.recipientUserId} is not distinct from ${scope.recipient}::uuid`));
    return row;
  });
}

export async function listChildren(db: Executor, companyId: string, parentTaskId: string): Promise<TaskRow[]> {
  return db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.parentTaskId, parentTaskId))).orderBy(asc(tasks.id));
}

/** Id and parent only, for the cycle check. */
export async function listTaskParents(db: Executor, companyId: string): Promise<{ id: string; parentTaskId: string | null }[]> {
  return db.select({ id: tasks.id, parentTaskId: tasks.parentTaskId }).from(tasks).where(eq(tasks.companyId, companyId));
}

/** Escapes LIKE metacharacters so a search for "50%" matches literally. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/** Tasks of a team follow the function first, then explicit ownership, then a one-off's assigned agent. */
function scopedTaskTeam(db: Executor, companyId: string, teamId: string): SQL {
  const functions = db.select({ id: businessFunctions.id }).from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId)));
  const members = db.select({ id: agents.id }).from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.teamId, teamId)));
  return or(
    inArray(tasks.businessFunctionId, functions),
    and(isNull(tasks.businessFunctionId), eq(tasks.teamId, teamId)),
    and(isNull(tasks.businessFunctionId), isNull(tasks.teamId), eq(tasks.assigneeKind, "agent"), inArray(tasks.assigneeId, members)),
  )!;
}

export function listBoardRows(db: Executor, companyId: string, teamId: string, since: Date, limit: number, beforeId?: string) {
  return db.select({
    id: tasks.id, identifier: tasks.identifier, title: tasks.title, status: tasks.status,
    assigneeKind: tasks.assigneeKind, assigneeId: tasks.assigneeId, blockedReasonCode: tasks.blockedReasonCode,
    blockedReasonParams: tasks.blockedReasonParams, blockedSince: tasks.blockedSince, routineRunId: tasks.routineRunId,
    startsAt: tasks.startsAt, completedAt: tasks.completedAt, updatedAt: tasks.updatedAt,
    workProductId: tasks.workProductId, goalId: tasks.goalId,
  }).from(tasks).where(and(
    eq(tasks.companyId, companyId), scopedTaskTeam(db, companyId, teamId),
    isNull(tasks.conversationAgentId), eq(tasks.setupOptional, false),
    or(notInArray(tasks.status, ["done", "cancelled"]),
      and(eq(tasks.status, "done"), gte(tasks.completedAt, since)),
      and(eq(tasks.status, "cancelled"), gte(tasks.updatedAt, since))),
    beforeId ? lt(tasks.id, beforeId) : undefined,
  )).orderBy(desc(tasks.id)).limit(limit);
}

export function toBoardItem(row: Awaited<ReturnType<typeof listBoardRows>>[number]) {
  return {
    id: row.id, identifier: row.identifier, title: row.title, status: row.status,
    assignee: toActor(row.assigneeKind, row.assigneeId),
    blockedReason: toBlockedReason(row.blockedReasonCode, row.blockedReasonParams, row.blockedSince),
    routineRunId: row.routineRunId, startsAt: row.startsAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null, updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Newest first by id (UUID v7 is time-ordered); `beforeId` is the decoded cursor. Fetches up to
 * `limit` rows; the service asks for one extra to learn whether a next page exists.
 */
export async function listTasks(db: Executor, companyId: string, filter: TaskFilter, limit: number, beforeId?: string): Promise<TaskRow[]> {
  const conditions: SQL[] = [eq(tasks.companyId, companyId)];
  /*
   * A conversation is not on the task board.
   *
   * A chat is held as a task because everything here is, and it is created `in_review` because the work is with a
   * person. The board then showed the Chief's conversation with the Boss as a card titled "Chief of Staff" in the
   * IN REVIEW lane, on every company, for the life of the company. The inbox already leaves them out; the board
   * did not. A conversation is read on its own page.
   */
  conditions.push(isNull(tasks.conversationAgentId));
  if (filter.status && filter.status.length > 0) conditions.push(inArray(tasks.status, [...filter.status]));
  if (filter.assignee) conditions.push(eq(tasks.assigneeKind, filter.assignee.kind), eq(tasks.assigneeId, filter.assignee.id));
  if (filter.businessFunctionId) conditions.push(eq(tasks.businessFunctionId, filter.businessFunctionId));
  // A type names the work products of that type. Their tasks are the tasks of the type.
  if (filter.deliverableTypeId) conditions.push(inArray(tasks.workProductId, db.select({ id: workProducts.id }).from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.typeId, filter.deliverableTypeId)))));
  if (filter.inFunction) conditions.push(isNotNull(tasks.businessFunctionId));
  if (filter.teamId) {
    conditions.push(scopedTaskTeam(db, companyId, filter.teamId));
  } else if (filter.teamWork) {
    const onTeams = db.select({ id: agents.id }).from(agents).where(and(eq(agents.companyId, companyId), isNotNull(agents.teamId)));
    const teamWork = or(isNotNull(tasks.teamId), isNotNull(tasks.businessFunctionId), and(eq(tasks.assigneeKind, "agent"), inArray(tasks.assigneeId, onTeams)));
    if (teamWork) conditions.push(teamWork);
  }
  if (filter.parentTaskId) conditions.push(eq(tasks.parentTaskId, filter.parentTaskId));
  if (filter.blocked) conditions.push(isNotNull(tasks.blockedReasonCode));
  // The two are each other's inverse and are never both set by the route; if both arrive, the narrower wins.
  if (filter.routineRunsOnly) conditions.push(isNotNull(tasks.routineRunId));
  else if (filter.hideRoutineRuns) conditions.push(isNull(tasks.routineRunId));
  if (filter.q) {
    const pattern = likePattern(filter.q);
    const search = or(ilike(tasks.title, pattern), ilike(tasks.identifier, pattern));
    if (search) conditions.push(search);
  }
  if (beforeId) conditions.push(lt(tasks.id, beforeId));
  return db.select().from(tasks).where(and(...conditions)).orderBy(desc(tasks.id)).limit(limit);
}

/** Comments, activity, and relations cascade; children keep their rows with `parent_task_id` set to null (FK rules). */
export async function deleteTask(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)))
    .returning({ id: tasks.id });
  return rows.length > 0;
}

// ---- P2 blocked reasons (written only by services/blockers.ts) ----

export interface BlockedColumns {
  blockedReasonCode: string | null;
  blockedReasonParams: BlockedReasonParams | null;
  blockedSince: Date | null;
}

/** Does not touch `updated_at`: a stall is not an edit. */
export async function setTaskBlocked(db: Executor, companyId: string, id: string, columns: BlockedColumns): Promise<TaskRow | null> {
  const [row] = await db.update(tasks).set(columns).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))).returning();
  return row ?? null;
}

/** Open tasks assigned to the agent, for mirroring an agent-level reason and for the actionable-work check. */
export async function listOpenTasksForAgent(db: Executor, companyId: string, agentId: string): Promise<TaskRow[]> {
  return db
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId), notInArray(tasks.status, ["done", "cancelled"])))
    .orderBy(asc(tasks.id));
}

export async function hasOpenTaskWithBlocker(db: Executor, companyId: string, code: string): Promise<boolean> {
  const [task] = await db.select({ id: tasks.id }).from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.blockedReasonCode, code), notInArray(tasks.status, ["done", "cancelled"]))).limit(1);
  return !!task;
}

/**
 * Every task the company stopped for one of these codes. The budget resume reads it to clear its own sentences:
 * raising a limit has to reach the task card, and nothing else knows which tasks a lifted budget covers.
 */
export async function listTasksBlockedByCodes(db: Executor, companyId: string, codes: readonly string[]): Promise<TaskRow[]> {
  if (codes.length === 0) return [];
  return db
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), inArray(tasks.blockedReasonCode, [...codes])))
    .orderBy(asc(tasks.id));
}

export async function clearTaskBlockedByCode(db: Executor, companyId: string, agentId: string, code: string): Promise<string[]> {
  const rows = await db
    .update(tasks)
    .set({ blockedReasonCode: null, blockedReasonParams: null, blockedSince: null })
    .where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId), eq(tasks.blockedReasonCode, code)))
    .returning({ id: tasks.id });
  return rows.map((r) => r.id);
}

// ---- P2 agent API ----

/** The agent's assigned tasks in the given statuses, `in_progress` first and newest first within a status (the agent's inbox). */
export async function listAssignedTasksForAgent(db: Executor, companyId: string, agentId: string, statuses: readonly TaskStatus[]): Promise<TaskRow[]> {
  /*
   * What is assigned to you, and what is waiting on you to read it.
   *
   * A reviewer could not see its own queue. The Chief of Staff was woken every five minutes because her team's
   * finished work is actionable for her, looked at an inbox listing only tasks assigned to her, found it empty,
   * and ended the run in eleven seconds with nothing said. Twelve deliverables sat in review behind her while
   * eight more tasks waited on those, and the company stopped with one agent running.
   */
  const author = alias(agents, "author");
  return db
    .select({ task: tasks })
    .from(tasks)
    .leftJoin(author, and(eq(tasks.assigneeKind, "agent"), eq(author.id, tasks.assigneeId)))
    .where(
      and(
        eq(tasks.companyId, companyId),
        eq(tasks.assigneeKind, "agent"),
        outsideAgentCapacityWait,
        or(
          and(eq(tasks.assigneeId, agentId), inArray(tasks.status, [...statuses])),
          and(eq(tasks.status, "in_review"), eq(author.reportsToAgentId, agentId), isNull(tasks.conversationAgentId)),
        ),
      ),
    )
    .orderBy(sql`case when ${tasks.status} = 'in_progress' then 0 else 1 end`, desc(tasks.id))
    .then((rows) => rows.map((row) => row.task));
}

/** The tasks an agent's timer can act on; none means an idle timer is skipped. */
export async function countActionableTasksForAgent(db: Executor, companyId: string, agentId: string): Promise<number> {
  /*
   * Work waiting for your review is work you have to do.
   *
   * This counted only tasks assigned to the agent, so an agent that skips its timer when nothing is actionable
   * skipped it while its team's finished work sat in review. On a live company the Chief of Staff had seven
   * deliverables waiting on her, nothing assigned to her, and an hourly timer she declined to use: the company
   * stopped with every agent idle and the board at zero.
   */
  const reviewer = alias(agents, "reviewer");
  /*
   * A task left `blocked` whose blockers have all finished is work again.
   *
   * Closing a task releases whatever it was blocking, but only tasks that were already waiting on it at that
   * moment. A dependency set on a task that has since finished leaves its dependant sitting in `blocked` with
   * nothing actually blocking it, and no event will ever come for it. It was then invisible here, so its agent
   * skipped its timer and never looked again: on a live company three tasks in one ladder sat that way for
   * twenty-five minutes while the task they waited on was marked done.
   */
  const freed = and(
    eq(tasks.status, "blocked"),
    eq(tasks.assigneeId, agentId),
    sql`not exists (select 1 from ${taskRelations} r join ${tasks} b on b.id = r.task_id where r.company_id = ${companyId} and r.kind = 'blocks' and r.related_task_id = ${tasks.id} and b.status not in ('done','cancelled'))`,
  );
  const [row] = await db
    .select({ n: count() })
    .from(tasks)
    .leftJoin(reviewer, and(eq(tasks.assigneeKind, "agent"), eq(reviewer.id, tasks.assigneeId)))
    .where(
      and(
        eq(tasks.companyId, companyId),
        eq(tasks.assigneeKind, "agent"),
        outsideAgentCapacityWait,
        or(
          and(eq(tasks.assigneeId, agentId), inArray(tasks.status, ["todo", "in_progress"])),
          freed,
          and(eq(tasks.status, "in_review"), eq(reviewer.reportsToAgentId, agentId), isNull(tasks.conversationAgentId)),
        ),
      ),
    );
  return row?.n ?? 0;
}

/** Tasks an agent created while bound to the run (tasks.created_by_run_id): the executor's effects count. */
export async function countTasksCreatedByRun(db: Executor, companyId: string, runId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.createdByRunId, runId)));
  return row?.n ?? 0;
}

/** Admission, inbox, closure and transfer must use the same obligation set. */
function openReturns(companyId: string, parentId: string) {
  return and(eq(tasks.companyId, companyId), eq(tasks.parentTaskId, parentId),
    eq(tasks.returnMode, "parent"), notInArray(tasks.status, ["done", "cancelled"]));
}

/** Cancellation retires active obligations. Removal must detach every structural child before FK cleanup. */
export async function lockChildren(db: Executor, companyId: string, parentId: string, scope: "returns" | "all") {
  const predicate = scope === "returns" ? openReturns(companyId, parentId) :
    and(eq(tasks.companyId, companyId), eq(tasks.parentTaskId, parentId));
  return db.select().from(tasks).where(predicate).orderBy(asc(tasks.id)).for("no key update");
}

export async function openReturnIds(db: Executor, companyId: string, parentId: string): Promise<string[]> {
  const rows = await db.select({ id: tasks.id }).from(tasks).where(openReturns(companyId, parentId)).orderBy(asc(tasks.id));
  return rows.map(row => row.id);
}

export async function countOpenChildren(db: Executor, companyId: string, parentId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(tasks).where(openReturns(companyId, parentId));
  return row?.n ?? 0;
}

/**
 * The open tasks of this function, held by an agent.
 *
 * What a finished setup wakes. A task held by a person needs no wake: the person is the one who answered.
 */
export async function openTasksOfFunction(db: Executor, companyId: string, businessFunctionId: string | null): Promise<TaskRow[]> {
  if (!businessFunctionId) return [];
  return db
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), eq(tasks.assigneeKind, "agent"), notInArray(tasks.status, ["done", "cancelled"])));
}

/** The open tasks of a function that ask the person to connect a tool. Each one has a slot key. */
export async function openConnectTasksOf(db: Executor, companyId: string, businessFunctionId: string): Promise<TaskRow[]> {
  return db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), isNotNull(tasks.setupSlotKey), notInArray(tasks.status, ["done", "cancelled"])));
}
