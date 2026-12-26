import { usesDelivery } from "../repos/assignment-origin";
import { amendedBaseline, assertAmendmentSource } from "../repos/owner-decision-baselines";
import { bodyDigest, ownerReviewView } from "./owner-review-view";
import { findRevisionById } from "../repos/documents";
import { isDeepStrictEqual } from "node:util";
import { documents, teams, type Executor, type Tx, artifacts, taskInteractions, requestThreadMessages, requestThreadAttempts, pipelineStages, requestThreads, tasks, workProducts } from "@hindsightai/db";
import type { ApprovedMaterial, Actor, RequestEffect, ReviewScope, TaskInteraction } from "@hindsightai/shared";
import { mailRecipient } from "../repos/mail-recipient";
import { findRun } from "../repos/runs";
import * as repo from "../repos/interactions";
import { findRequestThreadBySource, getOpenRequestAttempt } from "../repos/request-threads";
import { acceptedCheckpoint, existingReviewThread, reviewForThread, userRequiresAcceptance } from "../repos/request-reviews";
import { currentDeliverableRevisionOfTask, deliverableTitleSql } from "../repos/work-product-reads";
import { amendmentConversation, priorDecisionDelivery, priorAuthoredMessage } from "./request-thread-authorship";
import { checkpointBeforeReview, checkpointOwedWithin } from "./getting-started";
import { wouldSendOut } from "./stage-graph";
import { nextTaskRefusal } from "./stage-refusals";
import { assertChangedFile, assertSignOffMediaWithin, assertVersionMediaWithin } from "./version-media";
import { assertRequestFilesWithin, fileIdsOfRequest } from "./request-files";
import { assertDeliveryMaterial, deliveryScopeForProduct } from "./delivery-scope";
import { findWorkProduct } from "../repos/work-products";
import { taskHold } from "./rule-holds";
import { WORK_PRODUCT_DELIVERABLE_KEY, type ApprovePayload, type RequestMessageDraft } from "@hindsightai/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import { lockCompany } from "../repos/companies";
import { listChildren, lockTask } from "../repos/tasks";
import { requireAttachable, taskReviewDocuments } from "./attached-documents";
import { pinApprovalSubject } from "./document-review";
import { resolveReviewScope, requireIndependentReviewTask } from "./product-review-scope";

export async function currentReviewPresentation(tx: Executor, companyId: string, workProductId: string, revisionId: string, assetId: string | null) {
  await findWorkProduct(tx, companyId, workProductId, { lock: true });
  const [stage] = await tx.select({ title: deliverableTitleSql(), fields: workProducts.fields, review: pipelineStages.review }).from(workProducts)
    .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)));
  const revision = stage?.review?.ownerView?.primary === "selection" && stage.review.ownerView.headings.length
    ? await findRevisionById(tx, companyId, revisionId) : null;
  return { stage, ownerView: ownerReviewView(stage?.review, assetId, stage?.fields ?? {}, revision?.body ?? "") };
}

export interface DecisionRequest {
  draft?: RequestMessageDraft | undefined;
  checkpoint?: string | undefined;
  command?: { kind: "review"; summary: string; scope?: ReviewScope; sourceId?: string };
  originTaskId?: string | null | undefined;
  replacesAttemptId?: string | undefined;
}

async function resolveDecisionOwner(tx: Tx, companyId: string, sourceId: string,
  submittingAgentId: string, input: ApprovePayload, hooks: DecisionRequest) {
  await lockCompany(tx, companyId);
  const source = await lockTask(tx, companyId, sourceId);
  if (!source) throw new NotFoundError("Source task not found");
  if (input.effect || input.reviewScope || input.ruleId || input.reviewedDocument || input.closesTask || input.initiatingAgentId)
    throw new ForbiddenError("The server determines the authority and effect of an agent request.");
  const scope = hooks.command?.scope;
  if (scope) input = { ...input, reviewScope: scope };
  let draft = hooks.draft;
  if (scope && !draft) throw new ValidationError("Include the inbox draft for this scoped review.");
  if (scope?.kind === "product_checkpoint" && draft?.revisionId) {
    const accepted = await acceptedCheckpoint(tx, companyId, submittingAgentId, sourceId, scope, draft.revisionId, draft.threadId);
    if (accepted) {
      const row = await repo.findInteraction(tx, companyId, accepted.interactionId);
      if (!row || !row.requestedByAgentId) throw new NotFoundError("The original review is unavailable.");
      const prior = await replayDecision(tx, companyId, row.taskId, row.requestedByAgentId, submittingAgentId, draft, hooks.command);
      if (prior && prior.id !== row.id) throw new ConflictError("The delivery belongs to another review.");
      return { receipt: { ...repo.toTaskInteraction(row), ...accepted, taskId: sourceId, disposition: "already_closed" as const } };
    }
  }
  const bound = scope && await resolveReviewScope(tx, companyId, submittingAgentId, sourceId, scope);
  const task = bound && bound.task.id !== source.id ? await lockTask(tx, companyId, bound.task.id) : source;
  if (!task || (bound && task.assigneeId !== bound.task.assigneeId)) throw new ConflictError("The stage assignment changed.");
  const taskId = task.id;
  if (bound?.kind === "task_artifact" && draft) {
    const { artifact, document } = bound;
    const title = ("Accept " + artifact.title).slice(0, 200);
    if (document && draft.revisionId !== document.revisionId) throw new ConflictError("Supply the current artifact document revision in draft.revisionId.");
    const snapshot = document ?? (artifact.body ? { title: artifact.title, body: artifact.body } : null);
    if (snapshot) draft = { ...draft, document: { title: snapshot.title, body: snapshot.body } };
    input = { ...input, title, decisionKey: "asset-" + artifact.id, ...(document && { artifactRevisionId: document.revisionId }),
      initiatingTaskId: sourceId, subject: { kind: "task_action", action: title, taskIdentifier: task.identifier, taskTitle: task.title, taskId },
      attachments: [{ artifactId: artifact.id, caption: artifact.title.slice(0, 200) }] };
  }
  let agentId = submittingAgentId;
  if (bound?.kind === "product_checkpoint") {
    agentId = task.assigneeId!;
    input = { ...input, initiatingTaskId: sourceId, initiatingAgentId: submittingAgentId };
  } else if (task.assigneeKind === "agent" && task.assigneeId && task.assigneeId !== agentId && !task.conversationAgentId) {
    const assignee = await findAgent(tx, companyId, task.assigneeId);
    const author = await findAgent(tx, companyId, agentId);
    const [lead] = author?.teamId && author.teamId === assignee?.teamId ? await tx.select({ id: teams.leadAgentId }).from(teams)
      .where(and(eq(teams.companyId, companyId), eq(teams.id, author.teamId))) : [];
    if (assignee?.status === "active" && author?.status === "active" && assignee.teamId === author.teamId &&
        (lead?.id === author.id || assignee.reportsToAgentId === author.id || (task.createdByKind === "agent" && task.createdById === author.id))) {
      input = { ...input, initiatingAgentId: author.id };
      agentId = assignee.id;
    } else if (!hooks.checkpoint) {
      throw new ForbiddenError("Only the assignee or its supervisor can submit this task's decision.");
    }
  }

  if (input.subject?.kind === "document") {
    await requireIndependentReviewTask(tx, companyId, task);
  }
  if (input.subject?.kind === "document" && input.subject.documentId) {
    const [canonical] = await tx.select({ id: documents.id }).from(documents).where(and(
      eq(documents.companyId, companyId), eq(documents.id, input.subject.documentId),
      eq(documents.ownerKind, "work_product"), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)));
    if (canonical) throw new ConflictError("Use request_review with a product_checkpoint scope and the current revision for this deliverable.");
  }
  const owner = await findAgent(tx, companyId, agentId);
  if (!owner || owner.status !== "active" || (task.conversationAgentId && task.conversationAgentId !== agentId)) throw new NotFoundError("Source task not found");
  return { agentId, task, input, draft, owner };
}

// A named exact document cannot silently become an unversioned request.
// Free-form direction and independently governed product checkpoints stay separate.
async function pinDecisionMaterial(tx: Tx, companyId: string, taskId: string,
  agentId: string, input: ApprovePayload, hooks: DecisionRequest): Promise<ApprovePayload> {
  if (hooks.command?.kind === "review" && (input.effect?.kind === "complete_task" || input.effect?.kind === "send_out")) {
    const attached = await taskReviewDocuments(tx, companyId, taskId);
    const selectedId = hooks.draft?.revisionId;
    if (!selectedId && attached.length > 1) throw new ValidationError("Choose the attached document to review. Give its current revision ID in draft.revisionId.");
    const selected = selectedId ? attached.find(doc => doc.revisionId === selectedId) : attached[0];
    if (selectedId && !selected) throw new ConflictError("This revision is not current on a document attached to the task.");
    if (selected) {
      await requireAttachable(tx, companyId, [selected.documentId], { kind: "agent", id: agentId });
      input = { ...input, reviewedDocument: selected };
    }
  }
  if (input.subject?.kind === "document" && !input.amendment) {
    const source = await pinApprovalSubject(tx, companyId, taskId, input);
    if (!source && input.subject.documentId && input.decisionScope !== "direction" && input.decisionScope !== "investigation")
      throw new ConflictError("Read the attached document again and submit its current text for approval.");
    if (source) {
      if (!source.attached) throw new ConflictError("Use request_review with a product_checkpoint scope for this deliverable.");
      await requireAttachable(tx, companyId, [source.pin.documentId], { kind: "agent", id: agentId });
      return { ...input, reviewedDocument: source.pin };
    }
  }
  return input;
}

async function withShownRevision(tx: Executor, companyId: string, payload: ApprovePayload): Promise<ApprovePayload> {
  const effect = payload.effect;
  if (effect?.kind !== "complete_task" && effect?.kind !== "send_out") return payload;
  const current = await currentDeliverableRevisionOfTask(tx, companyId, effect.taskId, { lock: true });
  if (!current) return payload;
  if (effect.kind === "send_out") {
    const work = await findWorkProduct(tx, companyId, current.workProductId);
    const scope = work && await deliveryScopeForProduct(tx, work);
    if (scope && work) {
      if (scope.blocker) throw new ConflictError(scope.blocker, { actor: scope.actor });
      await assertDeliveryMaterial(tx, work, current.revisionId, scope);
      return { ...payload, revisionId: current.revisionId, effect: { ...effect, scope } };
    }
  }
  return { ...payload, revisionId: current.revisionId };
}

/** A delivery retry identifies a prior request, never permission to execute its effect. */
async function replayDecision(tx: Tx, companyId: string, taskId: string, agentId: string, sender: string,
  draft: RequestMessageDraft, command: unknown): Promise<TaskInteraction | null> {
  const author = { companyId, agentId, taskId, initiatingAgentId: sender };
  const prior = await priorDecisionDelivery(tx, author, draft, "interaction", command)
    ?? await priorAuthoredMessage(tx, author, draft, "interaction", command);
  if (!prior?.sourceId) return null;
  const row = await repo.findInteraction(tx, companyId, prior.sourceId);
  if (!row) throw new ConflictError("The original request no longer exists");
  return { ...repo.toTaskInteraction(row), requestThreadId: prior.threadId,
    ...(prior.attemptId && { requestAttemptId: prior.attemptId }), disposition: row.status === "pending" ? "already_pending" : "already_closed" };
}

async function prepareDecision(tx: Tx, companyId: string, sourceId: string, submittingAgentId: string,
  runId: string | null, submitted: ApprovePayload, hooks: DecisionRequest) {
  const resolved = await resolveDecisionOwner(tx, companyId, sourceId, submittingAgentId, submitted, hooks);
  if (resolved.receipt) return { kind: "already_satisfied" as const, receipt: resolved.receipt };
  const { task: asked, agentId, draft, owner } = resolved;
  const taskId = asked.id;
  let input = resolved.input;
  const command = hooks.command ?? { input: submitted, checkpoint: hooks.checkpoint, replacesAttemptId: hooks.replacesAttemptId };
  if (hooks.checkpoint) input = { ...input, checkpoint: hooks.checkpoint };
  if (draft) {
    const receipt = await replayDecision(tx, companyId, taskId, agentId, submittingAgentId, draft, command);
    if (receipt) return { kind: "reuse" as const, receipt };
  }
  const threadId = draft?.threadId;
  const review = !!hooks.command && input.reviewScope?.kind !== "task_artifact";
  const priorReview = review && threadId ? await reviewForThread(tx, companyId, threadId) : null;
  const run = runId ? await findRun(tx, companyId, runId) : null;
  const runStart = run?.startedAt ?? run?.createdAt;
  if (review) {
    const held = asked.workProductId ? await repo.findOpenApproveForTaskEffect(tx, companyId, "send_out", taskId) : null;
    const priorKind = priorReview?.taskId === taskId ? priorReview.effectKind : undefined;
    const send = priorKind ? priorKind === "send_out" : !!held || await wouldSendOut(tx, asked);
    const heldEffect = held?.payload.effect as ApprovePayload["effect"];
    const effect = send && heldEffect?.kind === "send_out" ? heldEffect : { kind: send ? "send_out" as const : "complete_task" as const, taskId };
    const ruleId = send ? held?.payload.ruleId ?? (await taskHold(tx, companyId, asked))?.id : undefined;
    input = { ...input, title: ("Review " + asked.title).slice(0, 200), effect, ...(typeof ruleId === "string" && { ruleId }) };
    const filedWork = async (id: string) =>
      (await listChildren(tx, companyId, id)).length > 0 ||
      (await tx.select({ id: workProducts.id }).from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.createdByTaskId, id))).limit(1)).length > 0;
    if (asked.routineRunId && !asked.workProductId && !(await filedWork(asked.id))) {
      throw new ConflictError("This task is a routine's run, and it filed no work. Nothing waits on the boss. Say what you checked in a comment, then mark the task done with update_task.", { code: "nothing_to_review", taskId });
    }
    // Before the comment and the move to in review: the newest video must be the file the work names (MYORGA-801).
    await assertVersionMediaWithin(tx, companyId, taskId);
    // After the person asked for a change, the request needs a new file, or a version that says sameFile (MYORGA-801).
    await assertChangedFile(tx, companyId, taskId);
    // The yes of the person moves the work on. The task of the next stage comes before the request.
    const noNext = await nextTaskRefusal(tx, asked);
    if (noNext) throw new ConflictError(noNext.sentence, { code: "next_task_not_written", taskId, workProductId: noNext.workProductId, stageKey: noNext.stageKey, stageName: noNext.stageName });
    // Part 3: the yes of a review marks the task done. A step whose checkpoint is owed asks for the checkpoint instead.
    const owed = await checkpointOwedWithin(tx, companyId, asked);
    if (owed) throw new ConflictError(checkpointBeforeReview(owed.key, owed.shows), { code: "checkpoint_unanswered", taskId, checkpoint: owed.key });
    const approvedAt = asked.status === "done" ? await repo.lastReviewAcceptedAt(tx, companyId, taskId) : null;

    if (approvedAt && runStart && approvedAt.getTime() >= runStart.getTime()) {
      throw new ConflictError(`The boss approved this task at ${approvedAt.toISOString().slice(11, 16)} UTC, after your run started, and it is done. Do not ask again. If something changed after the approval, say what in a comment on the task.`, { code: "approved_during_run", taskId });
    }
    if (!input.reviewScope && !(draft?.threadId && priorReview?.taskId === taskId)) {
      await requireIndependentReviewTask(tx, companyId, asked);
    }
  }
  const isReview = input.effect?.kind === "complete_task" || input.effect?.kind === "send_out";
  const revision = isReview ? await currentDeliverableRevisionOfTask(tx, companyId, taskId, { lock: true }) : null;
  if (revision) input = await withShownRevision(tx, companyId, input);
  else input = await pinDecisionMaterial(tx, companyId, taskId, submittingAgentId, input, hooks);
  await assertRequestFilesWithin(tx, companyId, taskId, submittingAgentId, input);
  if (input.reviewScope?.kind === "product_checkpoint" && (!revision || draft?.revisionId !== revision.revisionId))
    throw new ConflictError("Read the current deliverable and supply its revisionId in the review draft.", { revisionId: revision?.revisionId });
  if (isReview && (!draft || !revision)) {
    const [stage] = await tx.select({ review: pipelineStages.review }).from(tasks)
      .innerJoin(workProducts, eq(workProducts.id, tasks.workProductId)).innerJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
      .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
    if (stage?.review?.material === "preview") throw new ConflictError("Prepare the preview for the current revision and send an authored review with its URL.", { code: "review_material_required" });
  }
  const material = input.subject?.kind === "document" && !!(input.subject.documentId || input.reviewedDocument) && input.decisionScope !== "direction" && input.decisionScope !== "investigation";
  const ordinary = !input.amendment && !input.reviewScope && !input.checkpoint && !asked.workProductId && (material || review);
  const required = ordinary && await userRequiresAcceptance(tx, companyId, taskId);
  if (required) {
    input = { ...input, effect: { kind: "complete_task", taskId }, ...(input.reviewedDocument && { decisionScope: "exact_material" }) };
  }
  const kind = input.effect?.kind;
  if (kind === "complete_task" && !review) await assertVersionMediaWithin(tx, companyId, taskId);
  if (kind === "send_out") await assertSignOffMediaWithin(tx, companyId, taskId);
  const gate = input.checkpoint ?? input.decisionKey;
  const targetThreadId = threadId ?? (revision && (kind === "complete_task" || kind === "send_out")
    ? await existingReviewThread(tx, companyId, revision.workProductId, taskId, kind, gate) : undefined);
  const [target] = targetThreadId ? await tx.select({ handoff: requestThreads.handoff }).from(requestThreads)
    .where(and(eq(requestThreads.companyId, companyId), eq(requestThreads.id, targetThreadId))).for("update") : [];
  if ((target?.handoff && (threadId !== targetThreadId || hooks.draft?.expectedAttemptId !== target.handoff.attemptId ||
    hooks.draft.expectedOwnerMessageId !== target.handoff.ownerMessageId)) ||
    (hooks.draft?.expectedOwnerMessageId && !target?.handoff)) {
    throw new ConflictError("Read the latest owner message before returning this decision.", { code: "stale_review_return", threadId: targetThreadId, attemptId: hooks.draft?.expectedAttemptId });
  }

  const metadata = { taskId, agentId, input, draft, command, runStart, asked, revision, threadId };
  return { kind: "prepared" as const, metadata, owner, ordinary, required, gate, targetThreadId };
}

type PreparedDecision = Extract<Awaited<ReturnType<typeof prepareDecision>>, { kind: "prepared" }>;

export async function resolveDecision(tx: Tx, companyId: string, sourceId: string, submittingAgentId: string,
  runId: string | null, submitted: ApprovePayload, hooks: DecisionRequest) {
  const decision = await prepareDecision(tx, companyId, sourceId, submittingAgentId, runId, submitted, hooks);
  if (decision.kind !== "prepared") return decision;
  const { input, revision } = decision.metadata;
  if (input.amendment) return resolveAmendment(tx, companyId, decision.metadata, input.amendment, hooks);
  if (revision || (input.effect && !decision.ordinary)) return resolveCheckpoint(tx, companyId, decision);
  return resolveTaskDecision(tx, companyId, decision, hooks);
}

async function resolveAmendment(tx: Tx, companyId: string, metadata: PreparedDecision["metadata"],
  amendment: NonNullable<ApprovePayload["amendment"]>, hooks: DecisionRequest) {
  const { agentId, taskId, draft } = metadata;
  let { input } = metadata;
  if (!draft?.threadId) throw new ConflictError("Propose the amendment in the accepted decision's conversation.");
  const amendmentThread = await amendmentConversation(tx, { companyId, agentId, taskId }, draft.threadId, amendment.baselineId);
  const previousMaterial = amendmentThread.baseline.material;
  let replacement: ApprovedMaterial | undefined;
  if (previousMaterial?.kind === "document") {
    if (!draft.document) throw new ValidationError("Include the complete proposed document in draft.document for an exact-material amendment.");
    replacement = { kind: "document", bodyDigest: bodyDigest(draft.document.body) };
  } else if (previousMaterial?.kind === "asset") {
    const files = fileIdsOfRequest(input);
    if (files.length !== 1) throw new ValidationError("Attach the one proposed replacement file to this amendment.");
    const [artifact] = await tx.select({ id: artifacts.id, assetId: artifacts.assetId }).from(artifacts)
      .where(and(eq(artifacts.companyId, companyId), eq(artifacts.id, files[0]!)));
    if (!artifact?.assetId) throw new ConflictError("The proposed replacement must be an available file.");
    replacement = { kind: "asset", artifactId: artifact.id, assetId: artifact.assetId };
  }
  if (replacement) input = { ...input, amendmentMaterial: replacement };
  const history = await tx.select({ row: taskInteractions, attempt: requestThreadAttempts }).from(requestThreadAttempts)
    .innerJoin(taskInteractions, and(eq(taskInteractions.companyId, companyId), eq(requestThreadAttempts.sourceKind, "interaction"),
      sql`${requestThreadAttempts.sourceId} = ${taskInteractions.id}::text`))
    .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
    .where(and(eq(requestThreadAttempts.threadId, amendmentThread.id),
      sql`${taskInteractions.payload} #>> '{amendment,baselineId}' = ${amendment.baselineId}`))
    .orderBy(desc(requestThreadMessages.sequence));
  const previous = history.find(({ row }) => isDeepStrictEqual(row.payload.amendment, amendment) && isDeepStrictEqual(row.payload.amendmentMaterial, replacement));
  if (previous && !draft.expectedOwnerMessageId) {
    return { kind: "amendment_reuse" as const, ...metadata, receiptToRecord: { ...repo.toTaskInteraction(previous.row), requestThreadId: amendmentThread.id, requestAttemptId: previous.attempt.id,
      disposition: previous.row.status === "pending" ? "already_pending" as const : "already_closed" as const } };
  }
  const baseline = await assertAmendmentSource(tx, companyId, amendmentThread.id, amendment.baselineId);
  amendedBaseline(baseline, amendment);
  if (baseline.workProductId) {
    const work = await findWorkProduct(tx, companyId, baseline.workProductId, { lock: true });
    if (!work || work.closedAt || work.sentOutAt) throw new ConflictError("The work has already finished. Its historical decision cannot be amended.");
  }
  const open = await getOpenRequestAttempt(tx, amendmentThread.id);
  if (open || hooks.replacesAttemptId) {
    if (open?.id !== hooks.replacesAttemptId || !open?.sourceId || !history.some(item => item.attempt.id === open.id)) {
      throw new ConflictError("Read the open amendment before replacing it.");
    }
  }
  return { kind: "amendment" as const, ...metadata, input, draft, open, amendmentThread };
}

async function resolveCheckpoint(tx: Tx, companyId: string, { metadata, gate, targetThreadId }: PreparedDecision) {
  const { taskId, agentId, input, threadId, revision, runStart, draft } = metadata;
  const kind = input.effect?.kind;
  if (kind !== "complete_task" && kind !== "send_out") throw new ConflictError("This checkpoint has no verified operation.");
  const gateRow = targetThreadId && await reviewForThread(tx, companyId, targetThreadId);
  const candidate = !threadId && gateRow && gateRow.taskId === taskId && gateRow.effectKind === kind
    ? await repo.lockInteraction(tx, companyId, gateRow.interactionId)
    : threadId && revision
      ? await repo.findApprovalForReviewThread(tx, companyId, taskId, agentId, kind, threadId, revision.revisionId, gate ?? null)
      : await repo.findOpenReview(tx, companyId, taskId, agentId, kind, gate ?? null);
  const previous = candidate?.payload.effect as ApprovePayload["effect"];
  const open = (candidate?.status !== "pending" && candidate?.status !== "change_requested") ||
    (input.effect?.kind === "send_out" && previous?.kind === "send_out" && !isDeepStrictEqual(input.effect.scope, previous.scope))
    ? null : candidate;
  if (open?.status === "change_requested" && !draft?.expectedOwnerMessageId && runStart && open.resolvedAt && runStart < open.resolvedAt)
    return { kind: "reuse" as const, receipt: repo.toTaskInteraction(open) };
  if (open?.status === "pending" && revision && draft) {
    const mapping = await findRequestThreadBySource(tx, companyId, { kind: "interaction", id: open.id });
    const attempt = mapping && await getOpenRequestAttempt(tx, mapping.id);
    if (mapping && attempt && attempt.sourceId === open.id) {
      if (threadId && threadId !== mapping.id) throw new ConflictError("This checkpoint belongs to a different conversation.");
      const presentation = attempt.review?.ownerView && await currentReviewPresentation(tx, companyId, revision.workProductId,
        revision.revisionId, attempt.review.assetId);
      const same = (!presentation || (isDeepStrictEqual(presentation.ownerView, attempt.review?.ownerView) &&
        presentation.stage?.review?.decisionScope === attempt.review?.decisionScope)) &&
        open.payload.revisionId === revision.revisionId && attempt.review?.revisionId === revision.revisionId &&
        attempt.review.effectKind === kind && attempt.review.previewUrl === (draft.previewUrl ?? null);
      if (same) {
        const [opening, later] = await tx.select({ sender: requestThreadMessages.sender }).from(requestThreadMessages)
          .where(eq(requestThreadMessages.threadId, attempt.threadId)).limit(2);
        const authorNotice = !later && opening?.sender.kind === "system" && (!input.initiatingAgentId || input.initiatingAgentId === agentId);
        const edit = threadId && draft.expectedAttemptId === attempt.id && !draft.expectedOwnerMessageId;
        const [message] = edit ? await tx.select().from(requestThreadMessages).where(eq(requestThreadMessages.id, attempt.messageId)) : [];
        if (edit && (!message || !isDeepStrictEqual(message.sharedDocument, draft.document ?? null)))
          throw new ConflictError("Changing the review material requires a replacement attempt.");
        const subject = input.effect?.kind === "send_out" && input.effect.scope ? mapping.subject : draft.subject;
        const coverEdit = message && { previousSubject: mapping.subject, previousBody: message.body, subject, body: draft.body };
        return { kind: "checkpoint_reuse" as const, ...metadata, open, draft, attempt, authorNotice, coverEdit };
      }
      if (!threadId || draft.expectedAttemptId !== attempt.id)
        throw new ConflictError("Read the open review and identify its current attempt before replacing the material.");
    }
  }
  return { kind: "checkpoint" as const, ...metadata, open };
}

async function resolveTaskDecision(tx: Tx, companyId: string, { metadata, owner, ordinary, required }: PreparedDecision,
  hooks: DecisionRequest) {
  const { taskId, agentId, input, draft, runStart, asked, threadId } = metadata;
  const kind = input.effect?.kind;
  const [recipient] = await tx.select({ id: mailRecipient }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
  const slotFor = (payload: ApprovePayload) => [taskId, owner.teamId, recipient?.id, payload.checkpoint,
    payload.reviewScope?.kind === "task_artifact" ? payload.reviewScope.artifactId : null, payload.independentPurpose].join(":");
  const slot = slotFor(input);
  const binding = { kind: "task_decision", id: slot };
  const bound = await findRequestThreadBySource(tx, companyId, binding);
  const rows = await repo.authoredApprovals(tx, companyId, taskId, agentId);
  const addressed = threadId ? rows.find(item => item.threadId === threadId) : undefined;
  if (threadId && !addressed) throw new NotFoundError("Conversation not found");
  if (bound && threadId && threadId !== bound.id) throw new ConflictError("This decision belongs to another conversation");
  const candidates = rows.filter(({ row }) => slotFor(row.payload as ApprovePayload) === slot);
  if (new Set(candidates.filter(item => item.row.status === "pending").map(item => item.row.id)).size > 1)
    throw new ConflictError("Several existing decisions share this task. Reconcile their open attempts before submitting another.");
  const existing = addressed ?? (bound ? rows.find(item => item.threadId === bound.id) : candidates[0]);
  if (bound && !existing) throw new NotFoundError("Conversation not found");
  if (!existing && input.independentPurpose && rows.some(item => item.row.status === "pending")) {
    const subject = input.subject;
    const duplicate = !subject || subject.kind === "unrenderable" || rows.some(({ row }) => {
      if (row.status !== "pending") return false;
      const previous = row.payload as ApprovePayload;
      if (input.effect && previous.effect?.kind === input.effect.kind) return true;
      const other = previous.subject;
      if (subject.kind === "document" && other?.kind === "document")
        return subject.documentId ? subject.documentId === other.documentId : subject.body === other.body;
      if (subject.kind === "task_action" && other?.kind === "task_action") return subject.taskId === other.taskId;
      return isDeepStrictEqual(subject, other);
    });
    if (duplicate) throw new ConflictError("An independent purpose needs a separate operation. Use the open decision for the same proposal.");
  }
  const unpublished = !input.independentPurpose && !input.reviewScope
    ? await repo.unpublishedTaskApprovals(tx, companyId, taskId, agentId, input.checkpoint ?? null, input.subject, kind ?? null) : [];
  if (unpublished.length > 1 || (existing?.row.status === "pending" && unpublished[0]?.row.status === "pending"))
    throw new ConflictError("Several older approvals share this task. Reconcile them before submitting another.");
  const legacy = !existing && unpublished[0]?.row;
  // Without a thread or a pinned revision there is no evidence that new terms were accepted.
  if (legacy && kind === "complete_task" && asked.status === "done" &&
      (!input.reviewedDocument || input.reviewedDocument.revisionId !== (legacy.payload as ApprovePayload).reviewedDocument?.revisionId))
    throw new ConflictError("This assignment is closed. A new review cannot reopen it.");
  if (legacy && ((legacy.status !== "pending" && legacy.status !== "change_requested") ||
    (legacy.status === "change_requested" && runStart && legacy.resolvedAt && runStart < legacy.resolvedAt))) {
    return { kind: "reuse" as const, receipt: { ...repo.toTaskInteraction(legacy), disposition: "already_closed" as const } };
  }
  if (ordinary && !required && !existing && !threadId && !legacy) {
    return { kind: "no_request" as const, taskId, disposition: await usesDelivery(tx, companyId, taskId) ? "internal_review" as const : "continue" as const };
  }
  if (existing) {
    const locked = await repo.lockInteraction(tx, companyId, existing.row.id);
    if (!locked) throw new ConflictError("The approval no longer exists");
    existing.row = locked;
    const previous = locked.payload as ApprovePayload;
    if (previous.effect?.kind !== input.effect?.kind) throw new ConflictError("The existing decision would authorize another operation.");
    if (previous.reviewedDocument && input.reviewedDocument && previous.reviewedDocument.documentId !== input.reviewedDocument.documentId)
      throw new ConflictError("This decision is for a different document.");
  }
  const open = existing && await getOpenRequestAttempt(tx, existing.threadId);
  const replacesAttemptId = hooks.replacesAttemptId ?? (hooks.command && !draft?.expectedOwnerMessageId ? draft?.expectedAttemptId : undefined);
  if (replacesAttemptId && (!threadId || open?.id !== replacesAttemptId || open.sourceId !== existing?.row.id || existing.row.status !== "pending"))
    throw new ConflictError("The approval you are replacing is no longer open");
  if (existing && !replacesAttemptId) {
    const prior = existing.row.payload as ApprovePayload;
    if ((prior.reviewedDocument?.revisionId !== input.reviewedDocument?.revisionId || prior.artifactRevisionId !== input.artifactRevisionId) &&
        (existing.row.status === "pending" || existing.row.status === "accepted"))
      throw new ConflictError("Read the current decision and identify the attempt before changing its material.");
    const beforeAnswer = runStart && existing.row.resolvedAt && runStart < existing.row.resolvedAt;
    if (existing.row.status === "pending" || (existing.row.result?.handoffDisposition && !draft?.expectedOwnerMessageId) || existing.row.status === "accepted" ||
        (beforeAnswer && !draft?.expectedOwnerMessageId) || !threadId) {
      return { kind: "existing" as const, ...metadata, existing, open, slot };
    }
  }
  if (kind === "complete_task" && (asked.status === "cancelled" || asked.status === "done"))
    throw new ConflictError("This assignment is closed. Deliver the result without reopening the task for review.");
  return { kind: replacesAttemptId ? "replace" as const : "request" as const,
    ...metadata, existing, open, bound, binding, slot, unpublished: existing ? undefined : unpublished[0]?.row };
}

/** The operation was already evaluated by the originating rule, plan, or runtime fault.
 * Resolve its transition without submitting it as a discretionary agent decision. */
export type GovernedDecision = {
  actor: Actor | null;
  runId: string | null;
  payload: ApprovePayload;
  open: repo.InteractionRow | null;
} & (
  | { kind: "held_act" | "skill" | "hire" | "tool"; businessFunctionId: string | null; priorTaskId?: string | undefined }
  | { kind: "release" | "plan" | "runtime"; taskId: string }
);

function governedSubject(effect: RequestEffect) {
  switch (effect.kind) {
    case "send_out": return [effect.kind, effect.taskId, effect.scope ?? null];
    case "cancel_task": return [effect.kind, effect.taskId];
    case "accept_plan": return [effect.kind, effect.businessFunctionId, effect.documentId];
    case "write_skill": return [effect.kind, effect.teamId, effect.slug];
    case "decide_hypothesis": return [effect.kind, effect.businessFunctionId, effect.hypothesisId];
    case "set_goal":
    case "decide_goal": return [effect.kind, effect.businessFunctionId, effect.goalId];
    case "retire_agent": return [effect.kind, effect.retireAgentId];
    case "create_function": return [effect.kind, effect.target];
    case "run_tool_call": return [effect.kind, effect.toolActionRequestId];
    case "turn_on_shell_network":
    case "hire_agent": return [effect.kind, effect.agentId];
    case "complete_task": throw new ConflictError("An ordinary task review is not a held operation.");
    default: return [effect.kind, effect.businessFunctionId];
  }
}

export async function resolveGovernedDecision(tx: Executor, companyId: string, request: GovernedDecision) {
  const payload = "businessFunctionId" in request ? { ...request.payload, closesTask: true } : request.payload;
  const effect = payload.effect;
  if (!effect || effect.kind === "complete_task" ||
    (request.kind === "plan" && effect.kind !== "accept_plan") ||
    (request.kind === "release" && (effect.kind !== "send_out" || effect.taskId !== request.taskId)) ||
    (request.kind === "runtime" && (effect.kind !== "turn_on_shell_network" || effect.taskId !== request.taskId)) ||
    (request.kind === "skill" && effect.kind !== "write_skill") ||
    (request.kind === "tool" && effect.kind !== "run_tool_call") ||
    (request.kind === "hire" && effect.kind !== "hire_agent") ||
    (request.kind === "held_act" && (!payload.ruleId || ["send_out", "accept_plan", "turn_on_shell_network", "hire_agent", "run_tool_call", "write_skill"].includes(effect.kind))))
    throw new ConflictError("Missing or mismatched governing operation.");
  let candidate = request.open;
  if (effect.kind === "turn_on_shell_network") {
    await lockCompany(tx, companyId);
    candidate = await repo.findOpenApproveForEffect(tx, companyId, effect.kind, "agentId", effect.agentId);
  }
  const shown = await withShownRevision(tx, companyId, payload);
  if (!candidate) return { kind: "request" as const, payload: shown };
  const row = await repo.lockInteraction(tx, companyId, candidate.id);
  if (!row || row.status !== candidate.status || row.kind !== "approve" || (row.status !== "pending" && row.status !== "change_requested"))
    throw new ConflictError("This held decision is no longer open.");
  const previous = row.payload as ApprovePayload;
  if (!previous.effect || !shown.effect || !isDeepStrictEqual(governedSubject(previous.effect), governedSubject(shown.effect)))
    throw new ConflictError("The proposed operation belongs to a different decision.");
  if (row.status === "change_requested") return { kind: "reopen" as const, row, payload: shown };
  // A fresh proposal timestamp or delivery receipt does not change what accepting would do.
  const commitment = (value: ApprovePayload) => {
    const { requestAttemptId: _attempt, effect, ...proposal } = value;
    if (effect?.kind !== "write_skill") return { ...proposal, effect };
    const { proposedAt: _time, ...write } = effect;
    return { ...proposal, effect: write };
  };
  if (request.kind === "runtime" || isDeepStrictEqual(commitment(previous), commitment(shown)))
    return { kind: "reuse" as const, row };
  // Schedule context and additional explanations may change while the
  // proposed goal, its actor, rule and exact target remain the same.
  if (effect.kind === "set_goal" && previous.effect.kind === "set_goal") {
    const context = { ...shown, detail: previous.detail,
      effect: { ...effect, reason: previous.effect.reason, asks: previous.effect.asks } };
    if (isDeepStrictEqual(commitment(previous), commitment(context)))
      return { kind: "refresh" as const, row, payload: shown };
  }
  if (request.kind === "release") {
    const thread = await findRequestThreadBySource(tx, companyId, { kind: "interaction", id: row.id });
    if (thread && await getOpenRequestAttempt(tx, thread.id)) return { kind: "reuse" as const, row };
  }
  return { kind: "replace" as const, row, payload: shown };
}
