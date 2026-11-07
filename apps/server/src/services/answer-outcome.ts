import { and, asc, desc, eq, notInArray, sql } from "drizzle-orm";
import { agents, runs, taskActivity, taskInteractions, tasks, type Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR, type AnswerOutcome, type AnswerOutcomeWait } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findFunction } from "../repos/business-functions";
import * as interactionRepo from "../repos/interactions";
import { findTask } from "../repos/tasks";
import { isOptionalRequest, isSetupRequest, PLAN_TASK_TITLE } from "./setup";

const NOTHING: AnswerOutcome = { interactionId: null, started: null, startsWhen: null, waiting: [] };

/**
 * The task a setup answer started.
 *
 * An answer made since this change names the task on its activity row. An older answer has no name there. For it,
 * the plan task of the same function counts when its `created` row has the same timestamp as the answer's row.
 * Postgres gives every row of one transaction the same `now()`, so the two rows come from the one write.
 */
async function startedTaskIdOf(db: Executor, companyId: string, businessFunctionId: string, answerRow: { id: string; data: Record<string, unknown> }): Promise<string | null> {
  const named = answerRow.data.startedTaskId;
  if (typeof named === "string") return named;
  const [plan] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(taskActivity, eq(taskActivity.taskId, tasks.id))
    .where(
      and(
        eq(tasks.companyId, companyId),
        eq(tasks.businessFunctionId, businessFunctionId),
        eq(tasks.title, PLAN_TASK_TITLE),
        eq(tasks.createdByKind, SYSTEM_ACTOR.kind),
        sql`${tasks.parentTaskId} is null`,
        eq(taskActivity.kind, "created"),
        sql`${taskActivity.createdAt} = (select a.created_at from ${taskActivity} a where a.id = ${answerRow.id})`,
      ),
    )
    .limit(1);
  return plan?.id ?? null;
}

/** The started task as the question's page shows it: its agent, its newest run and the request it holds for the person. */
async function startedOf(db: Executor, companyId: string, taskId: string): Promise<AnswerOutcome["started"]> {
  const task = await findTask(db, companyId, taskId);
  if (!task) return null;
  const [agent] = task.assigneeKind === "agent" && task.assigneeId ? await db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, task.assigneeId))).limit(1) : [];
  const [run] = await db
    .select({ id: runs.id, status: runs.status, finishedAt: runs.finishedAt })
    .from(runs)
    .where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId)))
    .orderBy(desc(runs.createdAt))
    .limit(1);
  const pending = await interactionRepo.findPendingForTask(db, companyId, taskId);
  return {
    taskId: task.id,
    identifier: task.identifier,
    title: task.title,
    status: task.status,
    agent: agent ?? null,
    run: run ? { id: run.id, status: run.status, finishedAt: run.finishedAt?.toISOString() ?? null } : null,
    waitsOn: pending ? { title: pending.title } : null,
  };
}

/**
 * What the person's answer on a task did, for the page of the answered question.
 *
 * The newest answered setup request of the task is the answer. The page then names the task the answer started, or
 * the request that must be answered before the team starts. It also lists the other setup requests of the same
 * business function that wait on the person, oldest first. A task with no answered setup request gets nothing.
 */
export async function answerOutcomeOf(db: Executor, companyId: string, taskId: string): Promise<AnswerOutcome> {
  const task = await findTask(db, companyId, taskId);
  if (!task) throw new NotFoundError("Task not found", { taskId });
  const answered = (await interactionRepo.listInteractionsForTask(db, companyId, taskId)).filter((row) => isSetupRequest(row) && row.status !== "pending" && row.status !== "withdrawn").at(-1);
  if (!answered || !task.businessFunctionId) return NOTHING;
  const [answerRow] = await db
    .select({ id: taskActivity.id, data: taskActivity.data })
    .from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId), eq(taskActivity.kind, "question_answered"), sql`${taskActivity.data}->>'interactionId' = ${answered.id}`))
    .orderBy(desc(taskActivity.createdAt))
    .limit(1);
  const startedId = answerRow ? await startedTaskIdOf(db, companyId, task.businessFunctionId, answerRow) : null;
  const started = startedId ? await startedOf(db, companyId, startedId) : null;

  const pending = await db
    .select({ taskId: tasks.id, identifier: tasks.identifier, title: taskInteractions.title, payload: taskInteractions.payload, setupSlotKey: tasks.setupSlotKey })
    .from(taskInteractions)
    .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, task.businessFunctionId), notInArray(tasks.status, ["done", "cancelled"]), eq(taskInteractions.status, "pending")))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id));
  // Setup requests only. The function's later approvals belong to the work, and Waiting on you lists them.
  const others = pending.filter((row) => isSetupRequest(row) && row.taskId !== taskId && row.taskId !== startedId);
  const waitOf = (row: (typeof others)[number]): AnswerOutcomeWait => ({
    taskId: row.taskId,
    identifier: row.identifier,
    title: row.title,
    // A setup request with no tool slot asks a question. A connect task asks for a tool.
    kind: row.setupSlotKey === null ? "question" : "request",
  });

  // While the function sets up, the first request that holds the start says what the team waits for.
  const fn = started ? null : await findFunction(db, companyId, task.businessFunctionId);
  const holding = fn?.status === "setting_up" ? others.find((row) => !isOptionalRequest(row.payload)) : undefined;
  return {
    interactionId: answered.id,
    started,
    startsWhen: holding ? waitOf(holding) : null,
    waiting: others.filter((row) => row !== holding).map(waitOf),
  };
}
