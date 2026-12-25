import { REVIEW } from "./assignment-review";
import { classifyExecution, STANDARD_RUN, type RunPolicy } from "../runtime/execution-policy";
import { ConflictError } from "../errors";
import { and, asc, count, desc, eq, gte, inArray, lt, lte, sql, type SQL } from "drizzle-orm";
import { agentActionAudit, agentWakeupRequests, agents, documentRevisions, documents, runs, taskActivity, taskResults, tasks, type Executor } from "@hindsightai/db";
import type { Run, RunMarks, RunStatus, RuntimeFault } from "@hindsightai/shared";
import type { AgentRow } from "./agents";
import { findTask, type TaskRow } from "./tasks";
import { directionHash } from "./assignment-replies";

export type RunRow = typeof runs.$inferSelect;
export type NewRunRow = typeof runs.$inferInsert;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function toRun(row: RunRow): Run {
  return {
    id: row.id,
    companyId: row.companyId,
    agentId: row.agentId,
    taskId: row.taskId,
    wakeId: row.wakeId,
    scope: row.scope,
    invocationSource: row.invocationSource,
    status: row.status,
    harness: row.harness,
    model: row.model,
    sessionId: row.sessionId,
    attempt: row.attempt,
    retryOfRunId: row.retryOfRunId,
    retryAt: iso(row.retryAt),
    startedAt: iso(row.startedAt),
    processStartedAt: iso(row.processStartedAt),
    lastOutputAt: iso(row.lastOutputAt),
    finishedAt: iso(row.finishedAt),
    executionControlDeadlineAt: iso(row.executionControlDeadlineAt),
    exitCode: row.exitCode,
    signal: row.signal,
    usage: row.usage,
    costCents: row.costCents,
    // Task 6 fills this from the priced ledger; until then a run carries no billed figure.
    billedCents: null,
    outcome: row.outcome as Run["outcome"],
    effects: row.effects,
    failureCode: row.failureCode as Run["failureCode"],
    failureMessage: row.failureMessage,
    summary: row.summary,
    logBytes: row.logBytes,
    watchdog: row.watchdog as Run["watchdog"],
    marks: row.marks,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function insertRun(db: Executor, row: NewRunRow): Promise<RunRow> {
  const [inserted] = await db.insert(runs).values(row).returning();
  if (!inserted) throw new Error("insert into runs returned no row");
  return inserted;
}

export async function findRun(db: Executor, companyId: string, id: string): Promise<RunRow | null> {
  const [row] = await db.select().from(runs).where(and(eq(runs.companyId, companyId), eq(runs.id, id))).limit(1);
  return row ?? null;
}

export async function findRunById(db: Executor, id: string): Promise<RunRow | null> {
  const [row] = await db.select().from(runs).where(eq(runs.id, id)).limit(1);
  return row ?? null;
}

export async function lockRun(tx: Executor, id: string): Promise<RunRow | null> {
  const [row] = await tx.select().from(runs).where(eq(runs.id, id)).for("update");
  return row ?? null;
}

export type RunChanges = Partial<Omit<RunRow, "id" | "companyId" | "agentId" | "createdAt">>;

export async function updateRun(db: Executor, id: string, changes: RunChanges): Promise<RunRow | null> {
  const [row] = await db.update(runs).set({ ...changes, updatedAt: sql`now()` }).where(eq(runs.id, id)).returning();
  return row ?? null;
}

/** `marks = marks || $partial`: concurrent writers (action routes, the watchdog, finish()) never clobber each other. */
export async function mergeMarks(db: Executor, runId: string, partial: RunMarks): Promise<void> {
  await db.update(runs).set({ marks: sql`${runs.marks} || ${JSON.stringify(partial)}::jsonb` }).where(eq(runs.id, runId));
}

/**
 * Part E, Task E2: the run's first runtime fault. A later fault of the same run does not replace it, so the record
 * names what failed first. Answers whether this call wrote it.
 */
export async function recordRuntimeFault(db: Executor, runId: string, fault: RuntimeFault): Promise<boolean> {
  const rows = await db
    .update(runs)
    .set({ marks: sql`${runs.marks} || jsonb_build_object('runtimeFault', ${JSON.stringify(fault)}::jsonb)` })
    .where(and(eq(runs.id, runId), sql`not (${runs.marks} ? 'runtimeFault')`))
    .returning({ id: runs.id });
  return rows.length > 0;
}

/** One open runtime fault: the latest finished run of its agent ended on it. */
export interface OpenRuntimeFault {
  runId: string;
  companyId: string;
  agentId: string;
  taskId: string | null;
  fault: RuntimeFault;
}

/** How far back an open fault is looked for. An agent that has not run for a week has no open problem to show. */
const OPEN_FAULT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Part E, Task E2: the runtime faults that are still open. A fault is open while the latest finished run of its agent
 * ended on it, so a later run of the agent that ends without one closes it. A run that waits to retry counts as
 * finished. `companyId` and `teamId` narrow the list.
 */
export async function listOpenRuntimeFaults(db: Executor, scope: { companyId?: string; teamId?: string; now?: Date } = {}): Promise<OpenRuntimeFault[]> {
  const since = new Date((scope.now ?? new Date()).getTime() - OPEN_FAULT_WINDOW_MS);
  const filters: SQL[] = [inArray(runs.status, ["completed", "failed", "scheduled_retry"]), sql`${runs.finishedAt} is not null`, gte(runs.finishedAt, since)];
  if (scope.companyId) filters.push(eq(runs.companyId, scope.companyId));
  if (scope.teamId) filters.push(sql`${runs.agentId} in (select ${agents.id} from ${agents} where ${agents.teamId} = ${scope.teamId})`);
  const latest = await db
    .selectDistinctOn([runs.agentId], { id: runs.id, companyId: runs.companyId, agentId: runs.agentId, taskId: runs.taskId, marks: runs.marks })
    .from(runs)
    .where(and(...filters))
    .orderBy(runs.agentId, desc(runs.finishedAt));
  return latest.flatMap((row) => (row.marks.runtimeFault ? [{ runId: row.id, companyId: row.companyId, agentId: row.agentId, taskId: row.taskId, fault: row.marks.runtimeFault }] : []));
}

export async function findRunningRunForTask(db: Executor, companyId: string, taskId: string): Promise<RunRow | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId), inArray(runs.status, ["queued", "running"])))
    .orderBy(asc(runs.createdAt))
    .limit(1);
  return row ?? null;
}

export async function countRunningForAgent(db: Executor, agentId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(runs).where(and(eq(runs.agentId, agentId), eq(runs.status, "running")));
  return row?.n ?? 0;
}

/** For the concurrency gate: a run admitted a moment ago in the same tick is still `queued`, and it holds a slot too. */
export async function countActiveForAgent(db: Executor, agentId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(runs).where(and(eq(runs.agentId, agentId), inArray(runs.status, ["queued", "running"])));
  return row?.n ?? 0;
}

/** The daily run cap counts runs that started today and are past queued/scheduled_retry. */
export async function countRunsStartedInWindow(db: Executor, agentId: string, start: Date, end: Date): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(runs)
    .where(and(eq(runs.agentId, agentId), gte(runs.startedAt, start), lt(runs.startedAt, end), inArray(runs.status, ["running", "completed", "failed", "cancelled"])));
  return row?.n ?? 0;
}

/** The company-wide twin of countRunsStartedInWindow: runs started in the window, past queued/scheduled_retry, or only those in `statuses`. */
export async function countCompanyRunsInWindow(db: Executor, companyId: string, start: Date, end: Date, statuses?: readonly RunStatus[]): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(runs)
    .where(and(eq(runs.companyId, companyId), gte(runs.startedAt, start), lt(runs.startedAt, end), inArray(runs.status, statuses ? [...statuses] : ["running", "completed", "failed", "cancelled"])));
  return row?.n ?? 0;
}


export interface RunFilter {
  agentId?: string;
  taskId?: string;
  status?: readonly RunStatus[];
  /** Created at or after. */
  from?: Date;
  /** Created before. */
  to?: Date;
}

export async function listRuns(db: Executor, companyId: string, filter: RunFilter, limit: number, beforeId?: string): Promise<RunRow[]> {
  const conditions: SQL[] = [eq(runs.companyId, companyId)];
  if (filter.agentId) conditions.push(eq(runs.agentId, filter.agentId));
  if (filter.taskId) conditions.push(eq(runs.taskId, filter.taskId));
  if (filter.status && filter.status.length > 0) conditions.push(inArray(runs.status, [...filter.status]));
  if (filter.from) conditions.push(gte(runs.createdAt, filter.from));
  if (filter.to) conditions.push(lt(runs.createdAt, filter.to));
  if (beforeId) conditions.push(lt(runs.id, beforeId));
  return db.select().from(runs).where(and(...conditions)).orderBy(desc(runs.id)).limit(limit);
}

/**
 * Run six, fault 2: what runs did to a task they did not run on. Three records name the run. An agent's task
 * activity carries `data.runId`. The agent action audit names the run and the target task of each `update_task`.
 * A document revision names its run, and the document names the task that owns it. A run on the task itself is left
 * out: the task's own runs list shows it.
 */
export async function changesByOtherRuns(db: Executor, companyId: string, taskId: string): Promise<{ runId: string; kind: string; at: Date }[]> {
  const rows = await db.execute<{ run_id: string; kind: string; at: Date | string }>(sql`
    select c.run_id, c.kind, c.at from (
      select (a.data->>'runId')::uuid as run_id, a.kind::text as kind, a.created_at as at
        from ${taskActivity} a
        where a.company_id = ${companyId} and a.task_id = ${taskId} and a.actor_kind = 'agent' and a.data ? 'runId'
          and a.kind not in ('run_started', 'run_finished')
      union all
      select au.run_id, 'updated', au.created_at
        from ${agentActionAudit} au
        where au.company_id = ${companyId} and au.task_id = ${taskId} and au.run_id is not null
          and au.result = 'allowed' and au.action like 'PATCH %'
      union all
      select dr.run_id, 'document_revised', dr.created_at
        from ${documentRevisions} dr join ${documents} d on d.id = dr.document_id
        where d.company_id = ${companyId} and d.owner_kind = 'task' and d.owner_id = ${taskId} and dr.run_id is not null
    ) c
    join ${runs} r on r.id = c.run_id and r.company_id = ${companyId}
    where r.task_id is distinct from ${taskId}
    order by c.at asc`);
  return [...rows].map((row) => ({ runId: row.run_id, kind: row.kind, at: row.at instanceof Date ? row.at : new Date(row.at) }));
}

export async function findRunsByIds(db: Executor, companyId: string, ids: readonly string[]): Promise<RunRow[]> {
  if (ids.length === 0) return [];
  return db.select().from(runs).where(and(eq(runs.companyId, companyId), inArray(runs.id, [...ids]))).orderBy(desc(runs.id));
}

/** The tasks these runs worked on, for the company runs list. `fromRoutine` is true when a routine made the task. */
export async function taskRefsFor(db: Executor, companyId: string, taskIds: readonly string[]): Promise<{ id: string; identifier: string; title: string; fromRoutine: boolean }[]> {
  if (taskIds.length === 0) return [];
  const rows = await db
    .select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title, routineRunId: tasks.routineRunId })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), inArray(tasks.id, [...taskIds])));
  return rows.map((row) => ({ id: row.id, identifier: row.identifier, title: row.title, fromRoutine: row.routineRunId !== null }));
}

export async function listLiveRuns(db: Executor, companyId: string, limit: number): Promise<{ run: RunRow; agent: AgentRow; task: TaskRow | null }[]> {
  return db
    .select({ run: runs, agent: agents, task: tasks })
    .from(runs)
    .innerJoin(agents, eq(agents.id, runs.agentId))
    .leftJoin(tasks, eq(tasks.id, runs.taskId))
    .where(and(eq(runs.companyId, companyId), inArray(runs.status, ["queued", "running"])))
    .orderBy(desc(runs.createdAt))
    .limit(limit);
}

/** The latest runs whatever their state, live ones first, with who ran them and on what (the dashboard strip). */
export async function listRecentRunsWithContext(db: Executor, companyId: string, limit: number): Promise<{ run: RunRow; agent: AgentRow; task: TaskRow | null }[]> {
  return db
    .select({ run: runs, agent: agents, task: tasks })
    .from(runs)
    .innerJoin(agents, eq(agents.id, runs.agentId))
    .leftJoin(tasks, eq(tasks.id, runs.taskId))
    .where(eq(runs.companyId, companyId))
    .orderBy(sql`case when ${runs.status} in ('queued', 'running') then 0 else 1 end`, desc(runs.createdAt))
    .limit(limit);
}

export async function listRunsByStatus(db: Executor, statuses: readonly RunStatus[], limit = 500): Promise<RunRow[]> {
  return db.select().from(runs).where(inArray(runs.status, [...statuses])).orderBy(asc(runs.createdAt)).limit(limit);
}

export async function listDueRetries(db: Executor, now: Date): Promise<RunRow[]> {
  return db.select().from(runs).where(and(eq(runs.status, "scheduled_retry"), lte(runs.retryAt, now))).orderBy(asc(runs.retryAt));
}

export async function listPastDeadline(db: Executor, now: Date): Promise<RunRow[]> {
  return db.select().from(runs).where(and(eq(runs.status, "running"), lte(runs.executionControlDeadlineAt, now)));
}

export async function listActiveForAgent(db: Executor, companyId: string, agentId: string): Promise<RunRow[]> {
  return db.select().from(runs).where(and(eq(runs.companyId, companyId), eq(runs.agentId, agentId), inArray(runs.status, ["queued", "running", "scheduled_retry"])));
}

export async function listActiveForTask(db: Executor, companyId: string, taskId: string): Promise<RunRow[]> {
  return db.select().from(runs).where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId), inArray(runs.status, ["queued", "running", "scheduled_retry"])));
}

/**
 * The continuation runs that followed a run with no progress, for the MAX_CONTINUATIONS cap. A carry-on wake also
 * runs as a continuation, after a run that moved the work; it is not a try that failed, so it is not counted here.
 */
export async function countNoProgressContinuations(db: Executor, companyId: string, taskId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(runs)
    .leftJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId))
    .where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId), eq(runs.invocationSource, "continuation"), sql`not (${runs.marks} ? 'browserCapacityWaitId') and not (coalesce(${agentWakeupRequests.payload}, '{}'::jsonb) ?| array['browserCapacityWaitId', 'capacityFunctionId'])`, sql`coalesce(${agentWakeupRequests.payload}->>'carryOn', '') <> 'true'`));
  return row?.n ?? 0;
}

/** The task's most recent runs, newest first, for the no-progress streak (the default sample is 8). */
export async function listRecentRunsForTask(db: Executor, taskId: string, limit = 8): Promise<RunRow[]> {
  return db.select().from(runs).where(eq(runs.taskId, taskId)).orderBy(desc(runs.createdAt)).limit(limit);
}

/**
 * Who ran and what they ran on, named rather than identified.
 *
 * Read once, when a run finishes, for the terminal status frame. Every other frame on the bus is read by
 * something that already knows the run it is watching; this one is read by a company-wide listener that knows
 * nothing, and `taskId: "019a…"` gives it neither a sentence to write nor a link to offer.
 *
 * Both are nullable because both can genuinely be absent: a run with no task is a wake with nothing attached,
 * and an agent can be deleted while a run of its own is finishing.
 */
export async function findRunSubject(db: Executor, companyId: string, runId: string): Promise<{ agentName: string | null; taskIdentifier: string | null; taskTitle: string | null }> {
  const [row] = await db
    .select({ agentName: agents.name, taskIdentifier: tasks.identifier, taskTitle: tasks.title })
    .from(runs)
    .leftJoin(agents, eq(agents.id, runs.agentId))
    .leftJoin(tasks, eq(tasks.id, runs.taskId))
    .where(and(eq(runs.companyId, companyId), eq(runs.id, runId)))
    .limit(1);
  return { agentName: row?.agentName ?? null, taskIdentifier: row?.taskIdentifier ?? null, taskTitle: row?.taskTitle ?? null };
}

export async function executionForTask(db: Executor, companyId: string, taskId: string, loaded?: TaskRow): Promise<RunPolicy> {
  const [created] = await db.select({ data: taskActivity.data, delivered: sql<boolean>`exists (
    select 1 from ${taskResults} producer
    join ${taskResults} ref on ref.work_product_id=producer.work_product_id and ref.company_id=producer.company_id
    join ${tasks} coordinator on coordinator.id=ref.task_id and coordinator.company_id=ref.company_id
    where producer.company_id=${companyId} and producer.task_id=${taskId} and producer.binding_kind='producer'
      and ref.binding_kind='reference' and coordinator.status='done')` }).from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId), eq(taskActivity.kind, "created")))
    .limit(1);
  if (!created) return STANDARD_RUN;
  if (created.data.assignmentMode === undefined && !created.delivered) return classifyExecution(created.data, undefined, false, created.delivered);
  const [review] = await db.select({ body: documentRevisions.body }).from(documents)
    .leftJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "task"),
      eq(documents.ownerId, taskId), eq(documents.key, REVIEW)));
  if (!review) return classifyExecution(created.data, undefined, false, created.delivered);
  let record;
  try { record = JSON.parse(review.body ?? "null"); }
  catch { throw new ConflictError("Cannot read the assignment review. Repair the current revision before retrying."); }
  if (record?.status !== "reviewing" && record?.status !== "accepted") return classifyExecution(created.data, record, false, created.delivered);
  const task = loaded ?? await findTask(db, companyId, taskId);
  const current = !!task && (task.status === "done" || record?.direction === await directionHash(db, task));
  return classifyExecution(created.data, record, current, created.delivered);
}

/** Service guards read live state again inside the action's transaction. */
export async function assignmentPhase(db: Executor, companyId: string, taskId: string) {
  const policy = await executionForTask(db, companyId, taskId);
  return policy.kind === "delivery" ? { kind: policy.phase } : null;
}
