import { inboxSubjects, taskActivity } from "@hindsightai/db";
import type { ReviewScope } from "@hindsightai/shared";
import { deliveryScopeForProduct } from "../services/delivery-scope";
import { closeRequestAttemptForSource, requestThreadVisibleTo, type RequestThreadActor } from "./request-threads";
import { mailRecipient } from "./mail-recipient";
import { agents, agentWakeupRequests, documentReviewSubmissions, requestThreadMessages, runs, tasks, workProducts, requestThreads, requestReviewObligations, requestThreadAttempts, taskInteractions, type Executor } from "@hindsightai/db";
import { and, eq, exists, inArray, ne, or, sql, type SQL } from "drizzle-orm";

/** A late submission from the stage task or its assigned child can read the owner's exact receipt. */
export async function acceptedCheckpoint(db: Executor, companyId: string, agentId: string, sourceId: string,
  scope: Extract<ReviewScope, { kind: "product_checkpoint" }>, revisionId: string, threadId?: string) {
  const taskOf = async (id: string) => (await db.select({ task: tasks, recipient: mailRecipient }).from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))))[0];
  const source = await taskOf(sourceId);
  if (source?.task.assigneeKind !== "agent" || source.task.assigneeId !== agentId) return;
  const ancestors = new Set<string>();
  let at: Awaited<ReturnType<typeof taskOf>> = source;
  while (at && at.recipient === source.recipient && !ancestors.has(at.task.id)) {
    ancestors.add(at.task.id);
    if (!at.task.parentTaskId) break;
    at = await taskOf(at.task.parentTaskId);
  }
  const rows = await db.select({ interactionId: taskInteractions.id, requestThreadId: requestThreads.id, receiptId: requestThreadMessages.id,
    requestAttemptId: requestThreadAttempts.id }).from(requestReviewObligations)
    .innerJoin(requestThreads, eq(requestThreads.id, requestReviewObligations.threadId))
    .innerJoin(taskInteractions, eq(taskInteractions.id, requestReviewObligations.interactionId))
    .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
    .innerJoin(agents, and(eq(agents.id, agentId), eq(agents.companyId, companyId), eq(agents.status, "active")))
    .innerJoin(requestThreadAttempts, and(eq(requestThreadAttempts.threadId, requestThreads.id),
      eq(requestThreadAttempts.sourceKind, "interaction"), sql`${requestThreadAttempts.sourceId} = ${taskInteractions.id}::text`))
    .innerJoin(requestThreadMessages, and(eq(requestThreadMessages.threadId, requestThreads.id),
      sql`${requestThreadMessages.receipt}->>'attemptId' = ${requestThreadAttempts.id}::text and ${requestThreadMessages.receipt}->>'kind' = 'approval'`))
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.status, "approved"),
      eq(requestReviewObligations.workProductId, scope.workProductId), inArray(tasks.id, [...ancestors]), eq(tasks.status, "done"),
      sql`${requestThreads.teamId} is not distinct from ${agents.teamId} and ${requestThreads.recipientUserId} is not distinct from ${source.recipient}::uuid`,
      sql`${tasks.workProductStageId} is not distinct from ${scope.stageId}::uuid and ${requestThreadAttempts.review}->>'revisionId' = ${revisionId}`,
      threadId ? eq(requestThreads.id, threadId) : undefined)).limit(2);
  if (rows.length === 1) return rows[0];
}

/** A visible open review of the exact deliverable, including one on a dependency-blocked task. */
export async function visibleDocumentReview(db: Executor, viewer: RequestThreadActor, workId: string, documentId: string, revisionId: string) {
  const [row] = await db.select({ threadId: requestThreads.id, attemptId: requestThreadAttempts.id, taskId: taskInteractions.taskId })
    .from(requestThreadAttempts)
    .innerJoin(requestThreads, eq(requestThreads.id, requestThreadAttempts.threadId))
    .innerJoin(taskInteractions, and(eq(requestThreadAttempts.sourceKind, "interaction"), eq(requestThreadAttempts.sourceId, sql`${taskInteractions.id}::text`)))
    .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
    .where(and(requestThreadVisibleTo(viewer), eq(tasks.companyId, viewer.companyId), eq(tasks.workProductId, workId),
      eq(taskInteractions.companyId, viewer.companyId), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "pending"),
      eq(requestThreadAttempts.status, "open"),
      or(and(sql`${requestThreadAttempts.reviewedDocument}->>'documentId' = ${documentId}`, sql`${requestThreadAttempts.reviewedDocument}->>'revisionId' = ${revisionId}`),
        and(sql`${requestThreadAttempts.review}->>'workProductId' = ${workId}`, sql`${requestThreadAttempts.review}->>'revisionId' = ${revisionId}`))))
    .orderBy(taskInteractions.pendingSince, taskInteractions.id).limit(1);
  return row ?? null;
}

const active = inArray(requestReviewObligations.status, ["ready", "revising"]);

export async function recordReadyReview(db: Executor, review: Omit<typeof requestReviewObligations.$inferInsert, "status">) {
  await db.insert(requestReviewObligations).values({ ...review, activeGate: review.gateKey ?? null, status: "ready" })
    .onConflictDoUpdate({ target: requestReviewObligations.threadId, set: { ...review, gateKey: sql`coalesce(${requestReviewObligations.gateKey}, excluded.gate_key)`, activeGate: sql`coalesce(${requestReviewObligations.gateKey}, excluded.gate_key)`, status: "ready" } });
}

export async function reviewForInteraction(db: Executor, companyId: string, interactionId: string) {
  const [row] = await db.select().from(requestReviewObligations)
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.interactionId, interactionId)));
  return row;
}

export async function settleReview(db: Executor, companyId: string, interactionId: string, status: "ready" | "revising" | "approved" | "withdrawn") {
  const settled = await db.update(requestReviewObligations).set({ status, ...((status === "approved" || status === "withdrawn") ? { activeGate: null } : {}) })
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.interactionId, interactionId), active)).returning({ id: requestReviewObligations.threadId });
  if (status === "withdrawn" || status === "approved") await clearReviewHandoffs(db, settled);
}

async function clearReviewHandoffs(db: Executor, threads: Array<{ id: string }>) {
  if (threads.length) await db.update(requestThreads).set({ handoff: null }).where(inArray(requestThreads.id, threads.map(t => t.id)));
}

export async function recordReviewHandoff(db: Executor, input: {
  threadId: string; companyId: string; sourceId: string; ownerAgentId: string;
  handoff: NonNullable<typeof requestThreads.$inferSelect.handoff>;
}) {
  await settleReview(db, input.companyId, input.sourceId, "revising");
  await db.update(requestThreads).set({ ownerAgentId: input.ownerAgentId, handoff: input.handoff })
    .where(and(eq(requestThreads.companyId, input.companyId), eq(requestThreads.id, input.threadId)));
}

async function changeReviews(db: Executor, companyId: string, source: SQL, status: "revising" | "withdrawn") {
  const matching = db.select({ id: requestReviewObligations.threadId }).from(requestReviewObligations)
    .where(and(eq(requestReviewObligations.companyId, companyId), source, active,
      eq(requestReviewObligations.threadId, requestThreadAttempts.threadId),
      eq(requestThreadAttempts.sourceId, sql`${requestReviewObligations.interactionId}::text`)));
  await db.update(requestThreadAttempts)
    .set({ status: status === "revising" ? "superseded" : "cancelled", outcome: status === "revising" ? "new_revision" : "withdrawn", closedAt: new Date() })
    .where(and(eq(requestThreadAttempts.status, "open"), exists(matching), eq(requestThreadAttempts.sourceKind, "interaction")));
  const changed = await db.update(requestReviewObligations).set({ status, ...(status === "withdrawn" ? { activeGate: null } : {}) })
    .where(and(eq(requestReviewObligations.companyId, companyId), source, active)).returning({ id: requestReviewObligations.threadId });
  if (status === "withdrawn") await clearReviewHandoffs(db, changed);
}

export function supersedeReviewsForRevision(db: Executor, companyId: string, workProductId: string, newRevisionId: string) {
  return changeReviews(db, companyId, and(eq(requestReviewObligations.workProductId, workProductId), ne(requestReviewObligations.revisionId, newRevisionId))!, "revising");
}

export function withdrawReviewsForWorkProduct(db: Executor, companyId: string, workProductId: string) {
  return changeReviews(db, companyId, eq(requestReviewObligations.workProductId, workProductId), "withdrawn");
}

export async function withdrawReviewsForTask(
  db: Executor, companyId: string, taskId: string, status: "done" | "cancelled", winningInteractionId?: string,
) {
  if (status === "cancelled") {
    const productReview = db.select({ id: requestReviewObligations.threadId }).from(requestReviewObligations)
      .where(eq(requestReviewObligations.threadId, requestThreads.id));
    await db.update(requestThreads).set({ handoff: null }).where(and(eq(requestThreads.companyId, companyId),
      eq(requestThreads.sourceTaskId, taskId), sql`${requestThreads.handoff} is not null and not exists (${productReview})`));
  }
  // A rework task can finish without settling the review of the later work product stage.
  const isSource = db.select({ id: taskInteractions.id }).from(taskInteractions)
    .where(and(eq(taskInteractions.id, requestReviewObligations.interactionId), eq(taskInteractions.taskId, taskId)));
  const productCheckpoint = exists(db.select({ id: taskInteractions.id }).from(taskInteractions)
    .where(and(eq(taskInteractions.id, requestReviewObligations.interactionId),
      sql`${taskInteractions.payload} #>> '{reviewScope,kind}' = 'product_checkpoint'`)));
  const source = and(
    eq(requestReviewObligations.taskId, taskId),
    status === "done" ? exists(isSource) : undefined,
    winningInteractionId ? ne(requestReviewObligations.interactionId, winningInteractionId) : undefined,
  )!;
  await changeReviews(db, companyId, and(source, productCheckpoint)!, "revising");
  await changeReviews(db, companyId, and(source, sql`not ${productCheckpoint}`)!, "withdrawn");
}

export async function reviewForThread(db: Executor, companyId: string, threadId: string) {
  const [row] = await db.select().from(requestReviewObligations)
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.threadId, threadId)));
  return row;
}

/** Sending work back can replace the task even though the approval requirement continues. */
export async function moveReviewToReworker(db: Executor, companyId: string, interactionId: string, taskId: string, ownerAgentId: string) {
  await db.update(requestReviewObligations).set({ status: "revising", taskId, ownerAgentId })
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.interactionId, interactionId)));
}

/** The thread is one occurrence. A new occurrence can open after the old obligation settles. */
export async function reviewGate(db: Executor, companyId: string, workProductId: string, taskId: string, effect: string, decision?: string) {
  const [scope] = await db.select({ recipient: mailRecipient, work: workProducts }).from(tasks)
    .innerJoin(workProducts, and(eq(workProducts.id, workProductId), eq(workProducts.companyId, tasks.companyId)))
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)));
  if (!scope) return;
  const delivery = effect === "send_out" ? await deliveryScopeForProduct(db, scope.work) : null;
  const binding = delivery ? [delivery.planRevisionId, delivery.policyId, delivery.operation, delivery.destination, delivery.account, delivery.method, delivery.connectionId, delivery.identityId] : null;
  const legacy = JSON.stringify([scope.recipient, scope.work.stageId ?? taskId, effect, decision ?? null]);
  return { key: JSON.stringify([scope.recipient, scope.work.stageId, effect, decision ?? null, binding, scope.work.enteredStageAt]), binding, legacy, recipient: scope.recipient };
}

export async function existingReviewThread(db: Executor, companyId: string, workProductId: string, taskId: string, effectKind: "complete_task" | "send_out", decision?: string) {
  const gate = await reviewGate(db, companyId, workProductId, taskId, effectKind, decision);
  if (!gate) return;
  const rows = await db.select({ id: requestReviewObligations.threadId }).from(requestReviewObligations)
    .innerJoin(requestThreads, eq(requestThreads.id, requestReviewObligations.threadId))
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.workProductId, workProductId),
      eq(requestReviewObligations.effectKind, effectKind), active, sql`${requestThreads.recipientUserId} is not distinct from ${gate.recipient}::uuid`,
      or(eq(requestReviewObligations.gateKey, gate.key), !gate.binding ? eq(requestReviewObligations.gateKey, gate.legacy) : undefined, and(eq(requestReviewObligations.taskId, taskId),
        sql`coalesce(${requestReviewObligations.gateKey}::jsonb -> 4, 'null'::jsonb) = ${JSON.stringify(gate.binding)}::jsonb`,
        or(decision ? undefined : sql`${requestReviewObligations.gateKey} is null`, and(eq(requestReviewObligations.status, "revising"), sql`${requestReviewObligations.gateKey}::jsonb ->> 3 is not distinct from ${decision ?? null}::text`)))))).limit(2);
  return rows.length === 1 ? rows[0]!.id : undefined;
}

/** A new accepted plan replaces the previous destination at this checkpoint. Keep its messages and receipts. */
export async function withdrawObsoleteDeliveryReviews(db: Executor, companyId: string, workProductId: string, gateKey: string) {
  const previous = await db.select({ id: requestReviewObligations.interactionId })
    .from(requestReviewObligations).where(and(eq(requestReviewObligations.companyId, companyId),
      eq(requestReviewObligations.workProductId, workProductId), eq(requestReviewObligations.effectKind, "send_out"), active,
      sql`(${requestReviewObligations.gateKey}::jsonb - 4) = (${gateKey}::jsonb - 4)`,
      ne(requestReviewObligations.gateKey, gateKey)));
  for (const { id } of previous) {
    await closeRequestAttemptForSource(db, companyId, { kind: "interaction", id }, "superseded", "delivery_scope_changed");
    await db.update(taskInteractions).set({ status: "withdrawn", resolvedAt: new Date() })
      .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.id, id), eq(taskInteractions.status, "pending")));
    await settleReview(db, companyId, id, "withdrawn");
  }
}

/** An agent cannot grant itself a human gate by editing the task or drafting a request. */
export async function userRequiresAcceptance(db: Executor, companyId: string, taskId: string) {
  const [created] = await db.select({ data: taskActivity.data }).from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId),
      eq(taskActivity.kind, "created"), eq(taskActivity.actorKind, "user")));
  return created?.data.requireAcceptance === true;
}

export const requiredAcceptance = sql<boolean>`exists(select 1 from ${taskActivity} a
  where a.company_id=${inboxSubjects.companyId} and a.task_id=${inboxSubjects.taskId}
    and a.kind='created' and a.actor_kind='user' and a.data->'requireAcceptance'='true'::jsonb)`;

/** A private approval concerns the original request. Later questions can receive plain replies. */
export async function acceptanceTurn(db: Executor, companyId: string, taskId: string) {
  const [subject] = await db.select({ origin: inboxSubjects.origin }).from(inboxSubjects)
    .where(and(eq(inboxSubjects.companyId, companyId), eq(inboxSubjects.taskId, taskId), requiredAcceptance));
  return subject?.origin ?? null;
}

export async function taskRequiresReview(db: Executor, companyId: string, taskId: string): Promise<boolean> {
  const [row] = await db.select({ id: requestReviewObligations.threadId }).from(requestReviewObligations)
    .innerJoin(taskInteractions, and(eq(taskInteractions.id, requestReviewObligations.interactionId), eq(taskInteractions.taskId, taskId)))
    .where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.taskId, taskId), active)).limit(1);
  return !!row;
}

/** A refused review wake delivered no prompt. Carry the exact submission to its next admitted assignment. */
export async function undeliveredDocumentReview(db: Executor, companyId: string, taskId: string, agentId: string) {
  const rows = await db.execute(sql`
    select refused.payload->'sentBack' as "sentBack"
    from ${agentWakeupRequests} refused
    join ${documentReviewSubmissions} submission on submission.id::text = refused.payload #>> '{sentBack,documentReview,submissionId}'
    join ${taskInteractions} interaction on interaction.id = submission.interaction_id and interaction.company_id = submission.company_id
    left join ${requestReviewObligations} obligation on obligation.thread_id = submission.thread_id
    where refused.company_id = ${companyId} and refused.task_id = ${taskId} and refused.agent_id = ${agentId}
      and refused.status = 'refused' and refused.refused_code = 'dependency'
      and submission.company_id = refused.company_id and submission.outcome = 'request_revision' and interaction.status = 'change_requested'
      and interaction.id::text = refused.payload #>> '{sentBack,interactionId}'
      and interaction.result->'documentReview' = refused.payload #> '{sentBack,documentReview}'
      and (obligation.thread_id is null or (obligation.status = 'revising' and obligation.interaction_id = interaction.id
        and obligation.task_id = refused.task_id and obligation.owner_agent_id = refused.agent_id))
      and not exists (
        select 1 from ${taskInteractions} newer
        where newer.company_id = submission.company_id and newer.task_id = submission.task_id and newer.id <> interaction.id
          and newer.created_at > submission.created_at and newer.kind = 'approve'
          and newer.payload #>> '{reviewedDocument,documentId}' = submission.document_id::text
      )
      and not exists (
        select 1 from ${requestThreadAttempts} a join ${requestThreadMessages} m on m.id = a.message_id
        where a.thread_id = submission.thread_id and a.source_kind = 'interaction' and a.source_id <> interaction.id::text and m.created_at > submission.created_at
      )
      and not exists (
        select 1 from ${agentWakeupRequests} delivered join ${runs} admitted on admitted.wake_id = delivered.id
        where delivered.task_id = refused.task_id and delivered.agent_id = refused.agent_id and admitted.status = 'completed'
          and delivered.claimed_at >= refused.resolved_at and admitted.outcome is distinct from 'blocked'
          and delivered.payload #>> '{sentBack,documentReview,submissionId}' = submission.id::text
      )
    order by submission.created_at desc, refused.resolved_at desc, refused.id desc limit 1
  `);
  return (rows[0]?.sentBack as Record<string, unknown> | undefined) ?? null;
}
