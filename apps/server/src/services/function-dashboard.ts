import { reviewedDecisions } from "../repos/reviewed-decisions";
import { originSql, deliveryCandidate } from "../repos/assignment-origin";
import { outsideDeliveryRecords } from "../repos/assignment-review";
import { assignmentResult } from "../repos/task-results";
import { readState } from "./assignment-delivery";
import { findPendingWakeForTask } from "../repos/wakes";
import { openWorkSql } from "../repos/work-outcomes";
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import {
  agents,
  deliverableTypes,
  documents,
  documentRevisions,
  functionPathSteps,
  inboxSubjects,
  requestThreadSources,
  routineRuns,
  routines,
  taskActivity,
  taskReadStates,
  tasks,
  workProductActivity,
  workProducts,
  type Executor,
} from "@hindsightai/db";
import { ANSWERS_DOCUMENT, PLAN_DOCUMENT, can, type FunctionDashboardLifecycle, type MemberRole } from "@hindsightai/shared";
import { NotFoundError } from "../errors";
import { findFunction, type BusinessFunctionRow } from "../repos/business-functions";
import { leadOfFunction } from "../repos/function-of-task";
import { listPendingInteractions } from "../repos/interactions";
import { functionRequestThreads } from "../repos/request-threads";
import { mailVisibleTo } from "../repos/mail-recipient";
import { planTaskIdWithin } from "./getting-started";
import { gettingStartedOf } from "./getting-started-view";
import { isOptionalRequest } from "./setup";
import { readingOfRequest } from "./waiting";

/** schedule_work writes startsAt for a planned task, including work with no product.
 * Outcome-loop followups also carry a clock, but identify themselves by openedWith/resultOfWorkProductId.
 * A product's creation can reserve its place on the schedule. Its first processing event counts instead.
 */
async function firstExecution(db: Executor, fn: BusinessFunctionRow): Promise<FunctionDashboardLifecycle["startedWork"]> {
  if (!fn.planAcceptedAt) {
    // A direct assignment can deliver approved work without commissioning a plan.
    const [first] = await db.execute<{ id: string; at: string }>(sql`
      select w.id, w.created_at as at from flywheel.work_products w
      join flywheel.deliverable_types t on t.id = w.type_id
      where w.company_id = ${fn.companyId} and w.business_function_id = ${fn.id}
        and (t.completed_by = 'internal_assignment' or exists (
          select 1 from flywheel.work_product_internal_releases ir where ir.work_product_id = w.id))
      order by w.created_at, w.id limit 1
    `);
    if (first) return { kind: "work_product", id: first.id, at: new Date(first.at).toISOString() };
    // A reviewed setup can start a service without creating a library item.
    if (!fn.optionalPlanning) return null;
    const [setup] = await db.select({ id: tasks.id, at: tasks.completedAt }).from(tasks)
      .innerJoin(taskActivity, and(eq(taskActivity.taskId, tasks.id), eq(taskActivity.companyId, fn.companyId),
        eq(taskActivity.kind, "created"), eq(originSql, "commissioned")))
      .where(and(eq(tasks.companyId, fn.companyId), eq(tasks.businessFunctionId, fn.id),
        eq(tasks.status, "done"), isNotNull(tasks.completedAt)))
      .orderBy(asc(tasks.completedAt), asc(tasks.id)).limit(1);
    return setup?.at ? { kind: "task", id: setup.id, at: setup.at.toISOString() } : null;
  }
  const accepted = fn.planAcceptedAt.toISOString();
  const rows = await db.execute<{ kind: "task" | "work_product"; id: string; at: string }>(sql`
    with products as (
      select ${workProducts.id} as id, case when ${workProducts.stopReason} is null then ${workProducts.closedAt} end as closed, ${workProducts.stopReason} as stopped, ${workProducts.sentOutAt} as sent
      from ${workProducts} where ${workProducts.companyId} = ${fn.companyId} and ${workProducts.businessFunctionId} = ${fn.id}
    ), commissioned_runs as (
      select ${routineRuns.id} as id, ${routineRuns.taskId} as task from ${routineRuns}
      join ${routines} on ${routines.id} = ${routineRuns.routineId}
      where ${routineRuns.companyId} = ${fn.companyId} and ${routines.companyId} = ${fn.companyId}
        and ${routines.businessFunctionId} = ${fn.id} and ${routines.keptKey} is null and ${routineRuns.createdAt} >= ${accepted}::timestamptz
    ), planned_tasks as (
      select ${tasks.id} as id, ${tasks.completedAt} as completed from ${tasks}
      where ${tasks.companyId} = ${fn.companyId} and ${tasks.businessFunctionId} = ${fn.id}
        and (${tasks.workProductId} in (select id from products) or (
          (${tasks.startsAt} is not null or (${tasks.routineRunId} is not null and (
            exists (select 1 from commissioned_runs r where r.id = ${tasks.routineRunId} and r.task = ${tasks.id})
            or exists (select 1 from ${taskActivity} where ${taskActivity.companyId} = ${fn.companyId} and ${taskActivity.taskId} = ${tasks.id}
              and ${taskActivity.kind} = 'created' and ${taskActivity.data} ? 'plannedRoutineId')
          ))) and ${tasks.workProductId} is null and ${tasks.openedWith} is null
          and ${tasks.resultOfWorkProductId} is null and ${tasks.setupSlotKey} is null
          and not exists (select 1 from ${functionPathSteps} where ${functionPathSteps.companyId} = ${fn.companyId} and ${functionPathSteps.taskId} = ${tasks.id})
        ))
    ), evidence(kind,id,at) as (
      select 'task', p.id, ${taskActivity.createdAt} from planned_tasks p join ${taskActivity} on ${taskActivity.taskId} = p.id
      where ${taskActivity.companyId} = ${fn.companyId} and (${taskActivity.kind} = 'run_started' or
        (${taskActivity.kind} = 'created' and ${taskActivity.data}->>'status' in ('in_progress','in_review','done')) or
        (${taskActivity.kind} = 'status_changed' and ${taskActivity.data}->>'after' in ('in_progress','in_review','done')))
      union all select 'task', id, completed from planned_tasks
      union all select 'work_product', p.id, ${workProductActivity.createdAt} from products p join ${workProductActivity} on ${workProductActivity.workProductId} = p.id
      where ${workProductActivity.companyId} = ${fn.companyId} and ${workProductActivity.kind} <> 'created'
        and (${workProductActivity.kind} <> 'closed' or p.stopped is null)
      union all select 'work_product', id, closed from products
      union all select 'work_product', id, sent from products
    ) select kind,id,at from evidence where at >= ${accepted}::timestamptz order by at,kind,id limit 1
  `);
  const first = rows[0];
  return first ? { kind: first.kind, id: first.id, at: new Date(first.at).toISOString() } : null;
}

type Viewer = { userId: string; role: MemberRole };

async function kickoffRequests(db: Executor, fn: BusinessFunctionRow, viewer: Viewer) {
  const [pending, threads] = await Promise.all([
    listPendingInteractions(db, fn.companyId, { functionId: fn.id, userId: viewer.userId }),
    functionRequestThreads(db, { ...viewer, companyId: fn.companyId }, fn.id),
  ]);
  const actionable = pending.filter((row) => !isOptionalRequest(row.payload) && row.payload.blocksTask !== false);
  const taskIds = new Set(actionable.map((row) => row.taskId));
  for (const { summary } of threads) if (summary.needsAction && summary.sourceTaskId) taskIds.add(summary.sourceTaskId);
  if (!taskIds.size) return { requests: [], approvalTask: null };
  const [related, owned] = await Promise.all([
    db
      .select({ id: tasks.id, identifier: tasks.identifier })
      .from(tasks)
      .where(and(eq(tasks.companyId, fn.companyId), eq(tasks.businessFunctionId, fn.id), inArray(tasks.id, [...taskIds]))),
    actionable.length
      ? db
          .select({ id: requestThreadSources.sourceId })
          .from(requestThreadSources)
          .where(
            and(
              eq(requestThreadSources.companyId, fn.companyId),
              eq(requestThreadSources.sourceKind, "interaction"),
              inArray(
                requestThreadSources.sourceId,
                actionable.map((row) => row.id),
              ),
            ),
          )
      : [],
  ]);
  const identifiers = new Map(related.map((task) => [task.id, task.identifier]));
  // An interaction already represented by a thread inherits that thread's visibility and actions.
  const mapped = new Set(owned.map((row) => row.id));
  const requests: FunctionDashboardLifecycle["requests"] = [];
  for (const { summary, source } of threads) {
    const taskIdentifier = summary.sourceTaskId && identifiers.get(summary.sourceTaskId);
    if (!summary.needsAction || !taskIdentifier) continue;
    requests.push({
      id: source && ["interaction", "rule", "access_request"].includes(source.kind) ? source.id : summary.id,
      title: summary.subject,
      taskIdentifier,
      inboxItem: summary.privateHomeId ?? summary.id,
      verb: summary.approvalAttemptId ? "approve" : "answer",
    });
  }
  let approvalTask = null;
  for (const row of actionable) {
    const taskIdentifier = identifiers.get(row.taskId);
    if (!taskIdentifier) continue;
    if (readingOfRequest(row.kind, row.payload).reads === "plan") approvalTask = taskIdentifier;
    if (!mapped.has(row.id) && can(viewer.role, "decisions:answer")) {
      requests.push({
        id: row.id,
        title: row.title,
        taskIdentifier,
        verb: row.kind === "approve" ? "approve" : "answer",
        inboxItem: `question:${row.id}`,
      });
    }
  }
  return { requests, approvalTask };
}

export async function readDashboardLifecycle(db: Executor, companyId: string, id: string, viewer?: Viewer): Promise<FunctionDashboardLifecycle> {
  const fn = await findFunction(db, companyId, id);
  if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: id });
  const scopedTask = and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, id), mailVisibleTo(viewer?.userId ?? null));
  const [startedWork, leadId, stepsOf, planTaskId, pending, recorded] = await Promise.all([
    firstExecution(db, fn),
    leadOfFunction(db, companyId, id),
    gettingStartedOf(db, companyId, [fn]),
    planTaskIdWithin(db, companyId, fn),
    viewer ? kickoffRequests(db, fn, viewer) : { requests: [], approvalTask: null },
    db
      .select({ id: tasks.id, status: functionPathSteps.status })
      .from(functionPathSteps)
      .innerJoin(tasks, and(eq(tasks.id, functionPathSteps.taskId), scopedTask))
      .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.businessFunctionId, id)))
      .orderBy(functionPathSteps.openedAt, functionPathSteps.id),
  ]);
  const steps = stepsOf.get(id) ?? [];
  const candidateTaskId =
    steps.find((step) => step.status === "open" && step.taskId)?.taskId ?? recorded.find((row) => row.status === "open")?.id ?? planTaskId;
  // The lead can still be finishing setup on the planning task after approval.
  const currentTaskId = fn.planAcceptedAt && candidateTaskId === planTaskId ? null : candidateTaskId;
  const [lead] = leadId
    ? await db
        .select({ id: agents.id, name: agents.name })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), eq(agents.id, leadId)))
    : [];
  const [currentTask] = currentTaskId
    ? await db
        .select({ id: tasks.id, title: tasks.title, identifier: tasks.identifier })
        .from(tasks)
        .where(and(scopedTask, eq(tasks.id, currentTaskId), ne(tasks.status, "done"), ne(tasks.status, "cancelled")))
    : [];
  const [doc] = fn.pipelineId
    ? await db
        .select({ id: documents.id, opening: sql<string | null>`left(${documentRevisions.body}, 1500)` })
        .from(documents)
        .leftJoin(documentRevisions, and(
          eq(documentRevisions.companyId, companyId),
          eq(documentRevisions.documentId, documents.id),
          eq(documentRevisions.id, documents.currentRevisionId),
          fn.planAcceptedRevisionId ? eq(documentRevisions.id, fn.planAcceptedRevisionId) : sql`false`,
        ))
        .where(
          and(
            eq(documents.companyId, companyId),
            eq(documents.ownerKind, "pipeline"),
            eq(documents.ownerId, fn.pipelineId),
            eq(documents.key, PLAN_DOCUMENT.key),
            isNotNull(documents.currentRevisionId),
          ),
        )
    : [];
  // A person can give the lead work directly before a plan exists. Keep the
  // result reachable after completion. Never replace an existing setup path.
  const [assignment] = lead && !startedWork && !doc && !fn.planAcceptedAt && !candidateTaskId && !steps.length && !recorded.length
    ? await db.select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title, status: tasks.status, brief: sql<string | null>`left(${tasks.description}, 500)` }).from(tasks)
        .where(and(scopedTask, eq(tasks.fromPerson, true), eq(tasks.createdByKind, "user"),
          eq(tasks.assigneeId, lead.id), isNull(tasks.conversationAgentId), isNull(tasks.parentTaskId),
          isNull(tasks.workProductId), isNull(tasks.setupSlotKey)))
        .orderBy(asc(tasks.createdAt), asc(tasks.id)).limit(1)
    : [];
  // Show the approved opening only during handoff. Never present a newer draft as approved.
  const excerpt = !startedWork && !currentTask && !pending.requests.length && fn.planAcceptedAt
    ? doc?.opening?.replace(/^#+[ \t]+.*$/gm, "").trim().split(/\n\s*\n/)[0]?.trim()
    : undefined;
  const evidenceTasks = [...new Set([...(assignment ? [assignment.id] : []), ...recorded.map((row) => row.id), ...(planTaskId ? [planTaskId] : [])])];
  const findings = evidenceTasks.length
    ? await db
        .select({ documentId: documents.id, title: documents.title, taskIdentifier: tasks.identifier })
        .from(documents)
        .innerJoin(documentRevisions, and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.id, documents.currentRevisionId)))
        .innerJoin(
          tasks,
          or(
            and(eq(documents.ownerKind, "task"), eq(documents.ownerId, tasks.id)),
            fn.pipelineId
              ? and(eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, fn.pipelineId), eq(documentRevisions.taskId, tasks.id))
              : undefined,
          ),
        )
        .where(
          and(
            eq(documents.companyId, companyId),
            scopedTask,
            inArray(tasks.id, evidenceTasks),
            outsideDeliveryRecords,
            ne(documents.key, PLAN_DOCUMENT.key),
            ne(documents.key, ANSWERS_DOCUMENT.key),
            assignment ? ne(documents.key, "output-manifest") : undefined,
          ),
        )
        .orderBy(documents.createdAt, documents.id)
    : [];
  const [nextItem] = await db
    .select({ title: workProducts.title })
    .from(workProducts)
    .where(
      and(
        eq(workProducts.companyId, companyId),
        eq(workProducts.businessFunctionId, id),
        openWorkSql(),
      ),
    )
    .orderBy(asc(workProducts.createdAt), asc(workProducts.id))
    .limit(1);
  const declared = nextItem
    ? []
    : await db
        .select({ label: deliverableTypes.label })
        .from(deliverableTypes)
        .where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, id), eq(deliverableTypes.isDeliverable, true)))
        .limit(2);
  const approval = pending.approvalTask;
  const pendingLead = !startedWork && lead && currentTask
    ? await findPendingWakeForTask(db, companyId, lead.id, currentTask.id, { dueBy: new Date() })
    : null;
  // Only the recipient can open this private conversation. A decision takes priority.
  const [welcome] = viewer && lead && !startedWork && !doc && !fn.planAcceptedAt && !pending.requests.length
    ? await db.select({ id: inboxSubjects.taskId }).from(inboxSubjects)
        .innerJoin(tasks, and(eq(tasks.id, inboxSubjects.taskId), eq(tasks.companyId, companyId), eq(tasks.conversationAgentId, lead.id)))
        .leftJoin(taskReadStates, and(eq(taskReadStates.taskId, tasks.id), eq(taskReadStates.userId, viewer.userId)))
        .where(and(eq(inboxSubjects.companyId, companyId), eq(inboxSubjects.userId, viewer.userId),
          eq(inboxSubjects.origin, id), isNull(taskReadStates.lastReadAt)))
        .limit(1)
    : [];
  const [active] = await db.select({ task: tasks, origin: originSql }).from(tasks).innerJoin(taskActivity, and(
    eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, tasks.id), eq(taskActivity.kind, "created"),
    deliveryCandidate))
    .where(and(scopedTask, ne(tasks.status, "done"), ne(tasks.status, "cancelled")))
    .orderBy(asc(tasks.createdAt), asc(tasks.id)).limit(1);
  let delivery: FunctionDashboardLifecycle["delivery"];
  if (active?.origin === "invalid") {
    delivery = { identifier: active.task.identifier, title: active.task.title, phase: "blocked", outputs: [] };
  } else if (active) {
    const { task } = active;
    const { inventory: { items, spec }, phase, followUp } = await readState(db, task);
    // Setup may have no products of its own. Show the visible children's work,
    // without changing the parent's dependency or concealing a human gate.
    const children = await db.select({ status: tasks.status, id: workProducts.id, title: workProducts.title })
      .from(tasks).leftJoin(workProducts, and(eq(workProducts.companyId, companyId),
        eq(workProducts.businessFunctionId, id), eq(workProducts.createdByTaskId, tasks.id),
        isNull(workProducts.stopReason), assignmentResult))
      .where(and(scopedTask, eq(tasks.parentTaskId, task.id), isNull(tasks.conversationAgentId), ne(tasks.status, "cancelled")))
      .orderBy(asc(workProducts.createdAt), asc(workProducts.id));
    const progressing = task.blockedReasonCode === "dependency" && children.some(c => c.status === "in_progress");
    delivery = {
      identifier: task.identifier, title: task.title,
      ...(followUp && followUp.userId===viewer?.userId && {followUpThread:followUp.thread===task.id ? null : followUp.thread}),
      phase: phase === "missingDisposition" ? phase : task.status === "blocked" ? (progressing ? "working" : "blocked") :
        phase ?? (task.status === "todo" ? "queued" : "working"),
      outputs: [
        ...(spec?.outputs ?? []).map(({ key, title }) => ({
          key, title, workProductId: items.find(i => i.key === key && !i.stopped)?.workProductId ?? null,
        })),
        ...items.filter(i => !i.stopped && !spec?.outputs.some(o => o.key === i.key))
          .map(({key,title,workProductId}) => ({key,title,workProductId})),
        ...children.flatMap(c => c.id && c.title && !items.some(i => !i.stopped && i.workProductId === c.id) ? [{ key: c.id, title: c.title, workProductId: c.id }] : []),
      ],
    };
  }
  const [reviewedDecision] = (await reviewedDecisions(db, companyId, { functionId: id })).values();
  return {
    ...(reviewedDecision && { reviewedDecision }),
    ...(delivery && {delivery}),
    businessFunctionId: id,
    phase: startedWork ? "ongoing" : "kickoff",
    ...(!startedWork && fn.planAcceptedAt && planTaskId ? { setupTaskId: planTaskId } : {}),
    ...(assignment && !welcome && { assignment }),
    ...(welcome && { introductionTaskId: welcome.id }),
    ...(pendingLead && { leadQueued: true as const }),
    startedWork,
    lead: lead ?? null,
    currentTask: currentTask ?? null,
    steps,
    findings,
    firstDelivery: nextItem?.title ?? (declared.length === 1 ? declared[0]!.label : null),
    plan: {
      ...(excerpt && { excerpt }),
      documentId: doc?.id ?? null,
      taskIdentifier: approval,
      acceptedAt: fn.planAcceptedAt?.toISOString() ?? null,
      status: fn.optionalPlanning ? "optional" : fn.planAcceptedAt ? "accepted" : approval ? "awaiting_approval" : doc ? "draft" : "preparing",
    },
    requests: pending.requests,
  };
}
