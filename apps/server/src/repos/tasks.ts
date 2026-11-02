import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { agents, documents, routineRuns, routines, runs, taskRelations, tasks, type Executor } from "@hindsight-os/db";
import type { Actor, ActorKind, BlockedReasonParams, Task, TaskStatus, TaskSummary } from "@hindsight-os/shared";
import { toActor } from "../db/actors";
import { toBlockedReason } from "../db/blocked";

export type TaskRow = typeof tasks.$inferSelect;
export type NewTaskRow = typeof tasks.$inferInsert;

export function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    companyId: row.companyId,
    projectId: row.projectId,
    identifier: row.identifier,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    assignee: toActor(row.assigneeKind, row.assigneeId),
    parentTaskId: row.parentTaskId,
    dueDate: row.dueDate,
    createdBy: toActor(row.createdByKind, row.createdById),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    blockedReason: toBlockedReason(row.blockedReasonCode, row.blockedReasonParams, row.blockedSince),
    routineRunId: row.routineRunId,
    businessFunctionId: row.businessFunctionId,
    deliverableTypeId: row.deliverableTypeId,
    fields: row.fields,
    stageId: row.stageId,
    enteredStageAt: row.enteredStageAt ? row.enteredStageAt.toISOString() : null,
    waitingOn: row.waitingOn,
    waitingSince: row.waitingSince ? row.waitingSince.toISOString() : null,
    resolution: row.resolution,
    movesMeasureId: row.movesMeasureId,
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
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: number;
  assigneeKind?: ActorKind | null;
  assigneeId?: string | null;
  projectId?: string | null;
  parentTaskId?: string | null;
  dueDate?: string | null;
  completedAt?: Date | null;
  businessFunctionId?: string | null;
  deliverableTypeId?: string | null;
  fields?: Record<string, unknown>;
  stageId?: string | null;
  enteredStageAt?: Date | null;
  waitingOn?: string | null;
  waitingSince?: Date | null;
  resolution?: string | null;
}

/**
 * The lasting home of one deliverable: the task of this type whose identity field holds this value.
 *
 * A cancelled task is no home. The value is compared trimmed and in any case. Null when there is none.
 */
/**
 * Part 8, Task 8.3: the key of the document that marks a function's standing task.
 *
 * The install files one task per function in the backlog, with this document on it. The document holds what the
 * person asks of every unit. A unit the team files with no other parent hangs under that task.
 */
export const STANDING_INSTRUCTIONS_KEY = "standing-instructions";

/** The function's standing task, or null for a function installed before the rule. */
export async function findStandingTask(db: Executor, companyId: string, businessFunctionId: string): Promise<TaskRow | null> {
  const [row] = await db
    .select({ task: tasks })
    .from(tasks)
    .innerJoin(documents, and(eq(documents.ownerKind, "task"), eq(documents.ownerId, tasks.id), eq(documents.key, STANDING_INSTRUCTIONS_KEY)))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, businessFunctionId), isNull(tasks.parentTaskId)))
    .orderBy(asc(tasks.createdAt))
    .limit(1);
  return row?.task ?? null;
}

/** The standing task of each function, by function id. A function with none has no entry. */
export async function standingTasksOf(db: Executor, companyId: string, businessFunctionIds: readonly string[]): Promise<Map<string, string>> {
  if (businessFunctionIds.length === 0) return new Map();
  const rows = await db
    .select({ id: tasks.id, businessFunctionId: tasks.businessFunctionId })
    .from(tasks)
    .innerJoin(documents, and(eq(documents.ownerKind, "task"), eq(documents.ownerId, tasks.id), eq(documents.key, STANDING_INSTRUCTIONS_KEY)))
    .where(and(eq(tasks.companyId, companyId), inArray(tasks.businessFunctionId, [...businessFunctionIds]), isNull(tasks.parentTaskId)))
    .orderBy(asc(tasks.createdAt));
  const out = new Map<string, string>();
  // The oldest one, as `findStandingTask` reads it.
  for (const row of rows) if (row.businessFunctionId && !out.has(row.businessFunctionId)) out.set(row.businessFunctionId, row.id);
  return out;
}

export async function findTaskOfIdentity(db: Executor, companyId: string, deliverableTypeId: string, field: string, value: string): Promise<TaskRow | null> {
  const [row] = await db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, companyId),
        eq(tasks.deliverableTypeId, deliverableTypeId),
        ne(tasks.status, "cancelled"),
        sql`lower(btrim(${tasks.fields} ->> ${field})) = ${value.trim().toLowerCase()}`,
      ),
    )
    .orderBy(asc(tasks.createdAt))
    .limit(1);
  return row ?? null;
}

/** Spec §6 list filters; every member is optional and they combine with AND. */
export interface TaskFilter {
  status?: readonly TaskStatus[];
  assignee?: Actor;
  projectId?: string;
  parentTaskId?: string;
  q?: string;
  /** Only tasks that carry a blocked reason. */
  blocked?: boolean;
  /** P6b W10: leave out, or keep only, the tasks a routine materialised. */
  hideRoutineRuns?: boolean;
  routineRunsOnly?: boolean;
  /** Part 3: only the tasks of one function, or of one deliverable type. */
  businessFunctionId?: string;
  deliverableTypeId?: string;
  /** Only the tasks that belong to a business function. */
  inFunction?: boolean;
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
 * Callers must already be in a transaction: `FOR UPDATE` outside one is released by the statement that took it, which
 * looks like a lock and is not. `blockers.block` and `clear` open their own when the caller passes no executor.
 */
export async function lockTask(db: Executor, companyId: string, id: string): Promise<TaskRow | null> {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))).limit(1).for("update");
  return row ?? null;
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
  const [row] = await db
    .update(tasks)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)))
    .returning();
  return row ?? null;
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
  if (filter.projectId) conditions.push(eq(tasks.projectId, filter.projectId));
  if (filter.businessFunctionId) conditions.push(eq(tasks.businessFunctionId, filter.businessFunctionId));
  if (filter.deliverableTypeId) conditions.push(eq(tasks.deliverableTypeId, filter.deliverableTypeId));
  if (filter.inFunction) conditions.push(isNotNull(tasks.businessFunctionId));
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

export async function countTasksByStatus(db: Executor, companyId: string): Promise<{ status: TaskStatus; n: number }[]> {
  return db.select({ status: tasks.status, n: count() }).from(tasks).where(eq(tasks.companyId, companyId)).groupBy(tasks.status);
}

/** Tasks created per UTC day in [start, end), by the status they hold now (the dashboard's tasks chart). */
export async function countTasksByCreatedDay(db: Executor, companyId: string, start: Date, end: Date): Promise<{ day: string; status: TaskStatus; n: number }[]> {
  const day = sql<string>`to_char(${tasks.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`;
  return db
    .select({ day, status: tasks.status, n: count() })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), gte(tasks.createdAt, start), lt(tasks.createdAt, end)))
    .groupBy(day, tasks.status);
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
        or(
          and(eq(tasks.assigneeId, agentId), inArray(tasks.status, [...statuses])),
          and(eq(tasks.status, "in_review"), eq(author.reportsToAgentId, agentId), isNull(tasks.conversationAgentId)),
        ),
      ),
    )
    .orderBy(sql`case when ${tasks.status} = 'in_progress' then 0 else 1 end`, desc(tasks.id))
    .then((rows) => rows.map((row) => row.task));
}

/** Paperclip's hasActionableTimerWork: assigned todo/in_progress tasks; none means an idle timer is skipped. */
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

/** Children that are not done or cancelled (the children gate and the agent inbox). */
export async function countOpenChildren(db: Executor, companyId: string, parentId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.parentTaskId, parentId), notInArray(tasks.status, ["done", "cancelled"])));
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
