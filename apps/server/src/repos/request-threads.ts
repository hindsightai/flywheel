import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  accessRequests, agents, artifacts, assets, browserIdentities, budgetIncidents, businessFunctions, companySecretProposals, pipelineStages, documents, documentRevisions, documentReviewSubmissions, newId, rules, runs, taskComments, requestThreadAttachments, requestThreadAttempts, requestThreadMessages,
  requestThreadReaders, requestThreadSources, requestThreads, taskActivity, taskAttachments, taskInboxArchives, taskInboxDismissals, taskInteractions, tasks, teams, type Database, type Executor, type Tx,
} from "@hindsightai/db";
import {
  ApprovalSubject, detailBeforeRule, reviewDecisionLabel, type ApprovePayload, ReviewedDocumentRevision, can, capabilitiesFor, CheckboxPayload, NEEDS_YOU_CODES, QuestionsPayload, RequestAttachments, type MemberRole, type RequestMessageSender, type RequestThreadAction,
  type RequestReviewEvidence, type RequestAttemptStatus, type RequestThreadAttachment, type RequestThreadDetail, type RequestThreadSummary,
} from "@hindsightai/shared";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { ConflictError, NotFoundError } from "../errors";
import { findTask } from "./tasks";
import { nextStageOf } from "../services/stage-graph";
import { isRuleNoticeLive } from "../services/rule-holds";
import { lockCompany } from "./companies";
import { requestFeedbackState } from "./request-feedback";
import { findRule } from "./rules";
import { toTaskInteraction } from "./interactions";
import { needsGenericTaskReview } from "./inbox";
import { mailRecipient, mailVisibleTo } from "./mail-recipient";

export type RequestThreadActor = { companyId: string; userId: string; role: MemberRole };

export type RequestMessageInput = {
  body: string;
  sharedDocument?: typeof requestThreadMessages.$inferInsert.sharedDocument;
  receipt?: typeof requestThreadMessages.$inferInsert.receipt;
  sender: RequestMessageSender;
  deliveryKey: string;
  attachments?: string[];
  requestFingerprint?: string;
};

export type NewRequestThread = Pick<
  typeof requestThreads.$inferInsert,
  "companyId" | "ownerAgentId" | "recipientUserId" | "teamId" | "sourceTaskId" | "subject" | "readCapability"
> & {
  source: { kind: string; id: string };
  message: RequestMessageInput;
  attempt?: { actions: RequestThreadAction[]; review?: RequestReviewEvidence | undefined };
};

export function requestThreadVisibleTo(actor: RequestThreadActor) {
  return and(
    eq(requestThreads.companyId, actor.companyId),
    or(isNull(requestThreads.recipientUserId), eq(requestThreads.recipientUserId, actor.userId)),
    inArray(requestThreads.readCapability, [...capabilitiesFor(actor.role)]),
    or(isNull(requestThreads.sourceTaskId), sql`exists (
      select 1 from ${tasks}
      where ${tasks.id} = ${requestThreads.sourceTaskId} and ${tasks.companyId} = ${requestThreads.companyId}
        and ${mailVisibleTo(actor.userId)}
    )`),
  );
}

/** Human mutations must acquire this scoped lock before checking or changing the live attempt. */
export function findRequestThread(tx: Executor, actor: RequestThreadActor, id: string): Promise<typeof requestThreads.$inferSelect>;
export function findRequestThread(tx: Tx, actor: RequestThreadActor, id: string, options: { lock: boolean }): Promise<typeof requestThreads.$inferSelect>;
export async function findRequestThread(tx: Executor, actor: RequestThreadActor, id: string, options: { lock?: boolean } = {}) {
  const query = tx.select().from(requestThreads).where(and(eq(requestThreads.id, id), requestThreadVisibleTo(actor)));
  const [thread] = await (options.lock ? query.for("update") : query);
  if (!thread) throw new NotFoundError("Conversation not found");
  return thread;
}

export async function findRequestThreadBySource(tx: Executor, companyId: string, source: NewRequestThread["source"]) {
  const [row] = await tx.select({ thread: requestThreads }).from(requestThreadSources)
    .innerJoin(requestThreads, and(eq(requestThreads.companyId, requestThreadSources.companyId), eq(requestThreads.id, requestThreadSources.threadId)))
    .where(and(eq(requestThreadSources.companyId, companyId), eq(requestThreadSources.sourceKind, source.kind), eq(requestThreadSources.sourceId, source.id)));
  return row?.thread;
}

export async function createRequestThreadWithin(tx: Tx, input: NewRequestThread) {
  const { companyId, source, message, attempt, ...requested } = input;
  if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Organization not found");
  const prior = await findRequestThreadBySource(tx, companyId, source);
  if (prior) return prior;

  let teamId = requested.teamId ?? null;
  if (requested.ownerAgentId) {
    const [owner] = await tx.select({ teamId: agents.teamId }).from(agents)
      .where(and(eq(agents.companyId, companyId), eq(agents.id, requested.ownerAgentId)));
    if (!owner || (teamId !== null && owner.teamId !== teamId)) throw new NotFoundError("Request owner not found");
    teamId ??= owner.teamId;
  }
  if (requested.sourceTaskId) {
    const [sourceTask] = await tx.select({
      private: tasks.conversationAgentId,
      recipient: mailRecipient,
      teamId: sql<string | null>`coalesce(${businessFunctions.teamId}, ${tasks.teamId}, ${agents.teamId})`,
    }).from(tasks)
      .leftJoin(businessFunctions, and(eq(businessFunctions.id, tasks.businessFunctionId), eq(businessFunctions.companyId, companyId)))
      .leftJoin(agents, and(eq(tasks.assigneeKind, "agent"), eq(agents.id, tasks.assigneeId), eq(agents.companyId, companyId)))
      .where(and(eq(tasks.id, requested.sourceTaskId), eq(tasks.companyId, companyId)));
    if (!sourceTask || (sourceTask.private && (!sourceTask.recipient || sourceTask.recipient !== requested.recipientUserId)) ||
      (teamId !== null && sourceTask.teamId !== null && teamId !== sourceTask.teamId)) throw new NotFoundError("Source task not found");
    teamId ??= sourceTask.teamId;
  }
  if (teamId) {
    const [team] = await tx.select({ id: teams.id }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, teamId)));
    if (!team) throw new NotFoundError("Request team not found");
  }
  const [thread] = await tx.insert(requestThreads).values({ ...requested, companyId, teamId, id: newId() }).returning();
  await tx.insert(requestThreadSources).values({ companyId, threadId: thread!.id, sourceKind: source.kind, sourceId: source.id });
  const initial = await appendRequestMessage(tx, companyId, thread!.id, message);
  if (attempt) await appendRequestAttempt(tx, { threadId: thread!.id, messageId: initial.id, actions: attempt.actions, review: attempt.review, source });
  return thread!;
}

/** The producer holds the thread lock and maps its source before attaching an attempt to the message. */
export async function appendRequestAttempt(tx: Tx, input: {
  threadId: string; messageId: string; actions: RequestThreadAction[]; review?: RequestReviewEvidence | undefined; source?: NewRequestThread["source"];
}) {
  const { source, ...attempt } = input;
  let reviewedDocument: ReviewedDocumentRevision | undefined;
  if (source) {
    const [mapping] = await tx.select({ payload: taskInteractions.payload }).from(requestThreadSources)
      .leftJoin(taskInteractions, and(eq(taskInteractions.companyId, requestThreadSources.companyId),
        eq(requestThreadSources.sourceKind, "interaction"), sql`${taskInteractions.id}::text = ${requestThreadSources.sourceId}`))
      .where(and(eq(requestThreadSources.threadId, attempt.threadId),
        eq(requestThreadSources.sourceKind, source.kind), eq(requestThreadSources.sourceId, source.id)));
    if (!mapping) throw new NotFoundError("Request source is not mapped to this conversation");
    reviewedDocument = ReviewedDocumentRevision.safeParse(mapping.payload?.reviewedDocument).data;
  }
  const [row] = await tx.insert(requestThreadAttempts).values({
    ...attempt, reviewedDocument, id: newId(), sourceKind: source?.kind ?? null, sourceId: source?.id ?? null,
  }).returning();
  // A renewed decision may have a new interaction ID. Only retire the handoff
  // when this attempt was posted after the owner's reply in the same thread.
  if (source?.kind === "interaction") {
    await tx.update(requestThreads).set({ handoff: null }).where(and(
      eq(requestThreads.id, input.threadId),
      sql`${requestThreads.handoff} is not null and exists (
        select 1 from ${requestThreadMessages} reply
        join ${requestThreadMessages} renewal on renewal.thread_id = reply.thread_id
        where reply.thread_id = ${requestThreads.id}
          and reply.id::text = ${requestThreads.handoff}->>'ownerMessageId'
          and renewal.id = ${input.messageId} and renewal.sequence > reply.sequence
      )`,
    ));
  }
  return row!;
}

export function createRequestThread(db: Database, input: NewRequestThread) {
  return db.transaction((tx) => createRequestThreadWithin(tx, input));
}

/** Append under the thread lock so cursor order matches delivery order even when clocks tie. */
export async function appendRequestMessage(tx: Tx, companyId: string, threadId: string, input: RequestMessageInput) {
  const [thread] = await tx.select({ id: requestThreads.id }).from(requestThreads)
    .where(and(eq(requestThreads.id, threadId), eq(requestThreads.companyId, companyId))).for("update");
  if (!thread) throw new NotFoundError("Conversation not found");
  const { attachments, ...message } = input;
  const assetIds = [...new Set(attachments)].sort();
  const [inserted] = await tx.insert(requestThreadMessages).values({
    ...message, id: newId(), companyId, threadId, createdAt: sql`clock_timestamp()`,
  })
    .onConflictDoNothing({ target: [requestThreadMessages.companyId, requestThreadMessages.deliveryKey] }).returning();
  if (!inserted) {
    const [prior] = await tx.select().from(requestThreadMessages)
      .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadMessages.deliveryKey, message.deliveryKey)));
    if (!prior || prior.threadId !== threadId || prior.body !== message.body || !isDeepStrictEqual(prior.sharedDocument, message.sharedDocument ?? null) || prior.requestFingerprint !== (message.requestFingerprint ?? null) || !isDeepStrictEqual(prior.sender, message.sender)) {
      throw new ConflictError("Message delivery key already used");
    }
    const priorAssets = await tx.select({ id: requestThreadAttachments.assetId }).from(requestThreadAttachments)
      .where(eq(requestThreadAttachments.messageId, prior.id));
    if (!isDeepStrictEqual(priorAssets.map(({ id }) => id).sort(), assetIds)) throw new ConflictError("Message delivery key already used");
    return prior;
  }
  if (assetIds.length) {
    const found = await tx.select({ id: assets.id }).from(assets)
      .where(and(eq(assets.companyId, companyId), inArray(assets.id, assetIds)))
      .orderBy(asc(assets.id)).for("update");
    if (found.length !== assetIds.length) throw new NotFoundError("Attachment not found");
    // The caller validates reuse of task and artifact assets before appending. Those assets retain their
    // original download paths. Standalone request assets keep their restriction even if this thread is deleted.
    await tx.update(assets).set({ requestThreadOnly: true }).where(and(
      eq(assets.companyId, companyId), inArray(assets.id, assetIds),
      sql`not exists (select 1 from ${taskAttachments} where ${taskAttachments.assetId} = ${assets.id})
          and not exists (select 1 from ${artifacts} where ${artifacts.assetId} = ${assets.id})`,
    ));
    await tx.insert(requestThreadAttachments).values(assetIds.map((assetId) => ({ id: newId(), messageId: inserted.id, assetId })));
  }
  return inserted;
}

/** Managed notices follow the authority behind their source controls. */
function sourceIsActive(actor: { userId: string | null }) {
  const { userId } = actor;
  const kind = requestThreadAttempts.sourceKind;
  const id = requestThreadAttempts.sourceId;
  const companyId = requestThreads.companyId;
  return sql<boolean>`case ${kind}
    when 'interaction' then exists (select 1 from ${taskInteractions}
      where ${taskInteractions.companyId} = ${companyId} and ${taskInteractions.id}::text = ${id} and ${taskInteractions.status} = 'pending'
      and not (${taskInteractions.payload}->>'setup' is not distinct from 'true' and exists (
        select 1 from ${accessRequests} where ${accessRequests.companyId} = ${companyId}
        and ${accessRequests.taskId} = ${taskInteractions.taskId} and ${accessRequests.status} = 'pending'
        and exists (select 1 from ${requestThreadSources}
          where ${requestThreadSources.companyId} = ${companyId} and ${requestThreadSources.sourceKind} = 'access_request'
          and ${requestThreadSources.sourceId} = ${accessRequests.id}::text)
      )))
    when 'access_request' then exists (select 1 from ${accessRequests}
      where ${accessRequests.companyId} = ${companyId} and ${accessRequests.id}::text = ${id} and ${accessRequests.status} = 'pending'
      and coalesce(${accessRequests.handoff}->>'ready', 'false') = 'false'
      and not exists (select 1 from ${tasks}
        where ${tasks.companyId} = ${companyId} and ${tasks.id} = ${requestThreads.sourceTaskId} and ${tasks.status} = 'cancelled'))
    when 'login' then exists (select 1 from ${browserIdentities}
      where ${browserIdentities.companyId} = ${companyId} and ${browserIdentities.id}::text = ${id} and ${browserIdentities.status} = 'needs_sign_in' and not ${browserIdentities.profileQuarantined}
      and not exists (select 1 from ${accessRequests}
        left join ${runs} on ${runs.companyId} = ${companyId} and ${runs.id} = ${accessRequests.sourceRunId}
        left join ${tasks} on ${tasks.companyId} = ${companyId} and ${tasks.id} = coalesce(${accessRequests.taskId}, ${runs.taskId})
        where ${accessRequests.companyId} = ${companyId} and ${accessRequests.status} = 'pending' and ${mailVisibleTo(userId)}
          and ${accessRequests.teamId} is not distinct from ${browserIdentities.teamId}
          and coalesce(${accessRequests.handoff}->>'connectionId', ${accessRequests.connectionId}::text) = ${browserIdentities.connectionId}::text))
    when 'rule' then exists (select 1 from ${rules}
      where ${rules.companyId} = ${companyId} and ${rules.id}::text = ${id}
      and ${rules.retiredAt} is null and ${rules.status} in ('proposed', 'active'))
    when 'budget_incident' then exists (select 1 from ${budgetIncidents}
      where ${budgetIncidents.companyId} = ${companyId} and ${budgetIncidents.id}::text = ${id} and ${budgetIncidents.status} = 'open')
    when 'secret_proposal' then exists (select 1 from ${companySecretProposals}
      where ${companySecretProposals.companyId} = ${companyId} and ${companySecretProposals.id}::text = ${id} and ${companySecretProposals.status} = 'pending')
    when 'promotion' then exists (select 1 from ${taskComments}
      where ${taskComments.companyId} = ${companyId} and ('comment:' || ${taskComments.id}::text) = ${id}
      and ${taskComments.sourceTrust}->>'state' = 'quarantined' and ${taskComments.sourceTrust}->'keptHidden' is null)
      or exists (select 1 from ${documents}
      where ${documents.companyId} = ${companyId} and ('document:' || ${documents.id}::text) = ${id}
      and ${documents.sourceTrust}->>'state' = 'quarantined' and ${documents.sourceTrust}->'keptHidden' is null)
    when 'task' then exists (select 1 from ${tasks}
      where ${tasks.companyId} = ${companyId} and ${tasks.id} = ${requestThreads.sourceTaskId} and ${tasks.status} not in ('done','cancelled')
      and not ${tasks.setupOptional}
      and not exists (select 1 from ${taskInboxArchives} where ${taskInboxArchives.taskId} = ${tasks.id} and ${taskInboxArchives.userId} = ${userId})
      and not exists (select 1 from ${taskInboxDismissals}
        where ${taskInboxDismissals.taskId} = ${tasks.id} and ${taskInboxDismissals.userId} = ${userId}
        and ${taskInboxDismissals.dismissedAt} >= coalesce((select max(${taskActivity.createdAt}) from ${taskActivity}
          where ${taskActivity.companyId} = ${companyId} and ${taskActivity.taskId} = ${tasks.id}), ${tasks.updatedAt}))
      and not (coalesce(${tasks.blockedReasonCode}, '') in ('question_pending','confirmation_pending','approval_pending','tool_approval_pending') and exists (
        select 1 from ${taskInteractions} where ${taskInteractions.companyId} = ${companyId} and ${taskInteractions.taskId} = ${tasks.id}
        and ${taskInteractions.status} = 'pending' and coalesce(${taskInteractions.payload}->>'optional', 'false') = 'false'
        and coalesce(${taskInteractions.payload}->>'blocksTask', 'true') = 'true'))
      and (case when position(':' in ${id}) > 0 then
        (${tasks.assigneeKind} = 'user' and ${tasks.assigneeId} = ${userId} and split_part(${id}, ':', 2) = ${userId}::text
          and ${tasks.status} <> 'in_review' and coalesce(${tasks.blockedReasonCode}, '') not in (${sql.join(NEEDS_YOU_CODES.map((code) => sql`${code}`), sql`, `)})
          and exists (select 1 from ${requestThreadSources}
            where ${requestThreadSources.threadId} = ${requestThreads.id} and ${requestThreadSources.sourceKind} = 'assignment_episode'
              and ${requestThreadSources.sourceId} = (${id} || ':' || coalesce((select ${taskActivity.id}::text from ${taskActivity}
                where ${taskActivity.companyId} = ${companyId} and ${taskActivity.taskId} = ${tasks.id} and ${taskActivity.kind} = 'assigned'
                order by ${taskActivity.createdAt} desc, ${taskActivity.id} desc limit 1), 'initial'))))
        else ((${tasks.status} = 'in_review' and ${needsGenericTaskReview} and ${tasks.conversationAgentId} is null and not exists (
          select 1 from ${agents} where ${agents.companyId} = ${companyId} and ${tasks.assigneeKind} = 'agent'
          and ${agents.id} = ${tasks.assigneeId} and ${agents.reportsToAgentId} is not null))
          or ${inArray(tasks.blockedReasonCode, [...NEEDS_YOU_CODES])}
          or (${tasks.blockedReasonCode} = 'inactivity' and ${tasks.blockedReasonParams}->>'level' = 'critical'))
        end)
      and not (coalesce(${tasks.blockedReasonCode}, '') in ('agent_blocked','auth_required','question_pending') and exists (
        select 1 from ${accessRequests}
        left join ${runs} on ${runs.companyId} = ${companyId} and ${runs.id} = ${accessRequests.sourceRunId}
        where ${accessRequests.companyId} = ${companyId} and coalesce(${accessRequests.taskId}, ${runs.taskId}) = ${tasks.id}
          and ${accessRequests.status} = 'pending'
      )))
    else true end`;
}

async function ruleSourceIsActive(tx: Executor, companyId: string, sourceKind: string | null, sourceId: string | null) {
  if (sourceKind !== "rule") return true;
  const rule = sourceId && await findRule(tx, companyId, sourceId);
  return !!rule && await isRuleNoticeLive(tx, rule);
}

export async function requestSourceIsActive(tx: Executor, actor: RequestThreadActor | { companyId: string; agentId: string; userId: string | null }, threadId: string, attemptId: string) {
  const [row] = await tx.select({
    active: sourceIsActive(actor), sourceKind: requestThreadAttempts.sourceKind, sourceId: requestThreadAttempts.sourceId,
  }).from(requestThreads).innerJoin(requestThreadAttempts, eq(requestThreadAttempts.threadId, requestThreads.id))
    .where(and(eq(requestThreads.id, threadId), eq(requestThreadAttempts.id, attemptId),
      "agentId" in actor ? and(eq(requestThreads.companyId, actor.companyId), eq(requestThreads.ownerAgentId, actor.agentId)) : requestThreadVisibleTo(actor)));
  return !!row?.active && await ruleSourceIsActive(tx, actor.companyId, row.sourceKind, row.sourceId);
}

async function summaries(tx: Executor, actor: RequestThreadActor, id?: string, functionId?: string) {
  const incoming = tx.select({ sequence: requestThreadMessages.sequence }).from(requestThreadMessages)
    .where(and(eq(requestThreadMessages.threadId, requestThreads.id),
      sql`(${requestThreadMessages.sender}->>'kind' <> 'user' or ${requestThreadMessages.sender}->>'id' <> ${actor.userId})`))
    .orderBy(desc(requestThreadMessages.sequence)).limit(1).as("latest_incoming");
  const latest = tx.select({
    decided: sql<boolean>`${requestThreadMessages.receipt}->>'kind' in ('approval', 'refusal')`.as("decided"),
    messageId: requestThreadMessages.id, sender: requestThreadMessages.sender, body: sql<string>`left(${requestThreadMessages.body}, 180)`.as("preview"), at: requestThreadMessages.createdAt,
  }).from(requestThreadMessages).where(eq(requestThreadMessages.threadId, requestThreads.id))
    .orderBy(desc(requestThreadMessages.sequence)).limit(1).as("latest_request_message");
  const rows = await tx.select({
    id: requestThreads.id, subject: requestThreads.subject, ownerAgentId: requestThreads.ownerAgentId,
    privateHomeId: sql<string | null>`(select ${tasks.id} from ${tasks} where ${tasks.id} = ${requestThreads.sourceTaskId}
      and ${tasks.companyId} = ${requestThreads.companyId} and ${tasks.conversationAgentId} = ${requestThreads.ownerAgentId}
      and ${mailRecipient} = ${actor.userId} and ${requestThreads.teamId} is not distinct from ${agents.teamId})`,
    waitingReason: sql<RequestThreadSummary["waitingReason"]>`${requestThreads.handoff}->>'intent'`,
    ownerRole: agents.title, teamSlug: teams.slug, sourceTaskId: requestThreads.sourceTaskId, decided: latest.decided, sender: latest.sender, preview: latest.body, at: latest.at,
    incoming: incoming.sequence, read: requestThreadReaders.sequence, currentAttemptId: requestThreadAttempts.id,
    requestedByOwner: sql<boolean>`exists (select 1 from ${taskInteractions}
      where ${taskInteractions.companyId} = ${requestThreads.companyId}
        and ${taskInteractions.id}::text = ${requestThreadAttempts.sourceId}
        and ${taskInteractions.kind} = 'approve'
        and ${taskInteractions.requestedByAgentId} = ${requestThreads.ownerAgentId})`,
    latestIsAttempt: sql<boolean>`${latest.messageId} = ${requestThreadAttempts.messageId}`, sourceActive: sourceIsActive(actor), actions: requestThreadAttempts.actions, sourceKind: requestThreadAttempts.sourceKind, sourceId: requestThreadAttempts.sourceId,
  }).from(requestThreads)
    .innerJoinLateral(latest, sql`true`)
    .leftJoinLateral(incoming, sql`true`)
    .leftJoin(teams, and(eq(teams.id, requestThreads.teamId), eq(teams.companyId, requestThreads.companyId)))
    .leftJoin(agents, and(eq(agents.id, requestThreads.ownerAgentId), eq(agents.companyId, requestThreads.companyId)))
    .leftJoin(requestThreadReaders, and(eq(requestThreadReaders.threadId, requestThreads.id), eq(requestThreadReaders.userId, actor.userId)))
    .leftJoin(requestThreadAttempts, and(eq(requestThreadAttempts.threadId, requestThreads.id), eq(requestThreadAttempts.status, "open")))
    .where(and(requestThreadVisibleTo(actor), id ? eq(requestThreads.id, id) : undefined, functionId ? inArray(requestThreads.sourceTaskId,
      tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, actor.companyId), eq(tasks.businessFunctionId, functionId)))) : undefined))
    .orderBy(desc(latest.at), asc(requestThreads.id));
  return Promise.all(rows.map(async ({ at, incoming, read, actions, currentAttemptId, sourceKind, sourceId, sourceActive, latestIsAttempt, requestedByOwner, decided, ...rest }) => {
    const feedback = sourceActive && sourceKind === "interaction" && sourceId && actions?.some(action => action.optional)
      ? await requestFeedbackState(tx, actor.companyId, actor.userId, sourceId) : null;
    const expiredFeedback = feedback === "expired" && latestIsAttempt;
    const feedbackOpen = sourceActive && (!feedback || feedback === "open") && await ruleSourceIsActive(tx, actor.companyId, sourceKind, sourceId);
    const authorized = (feedbackOpen ? actions ?? [] : []).filter((action) => can(actor.role, action.capability));
    const inactiveTaskNotice = !feedbackOpen && sourceKind === "task" && latestIsAttempt && rest.sender.kind === "system";
    const summary: RequestThreadSummary = {
      kind: "request", ...rest, updatedAt: at.toISOString(),
      // A live replacement already stored before the handoff fix needs a decision now.
      ...(((latestIsAttempt && currentAttemptId && feedbackOpen) || decided) && { waitingReason: null }),
      ...(feedbackOpen && latestIsAttempt && sourceKind === "interaction" && requestedByOwner && rest.sender.kind === "system" ? { viaOwner: true as const } : {}),
      approvalAttemptId: authorized.some((action) => !action.optional && (action.key === "approve" || action.key === "held_tool"))
        ? currentAttemptId : null,
      ...(inactiveTaskNotice && { inactiveTaskNotice: true }),
      ...(decided && !currentAttemptId && { decisionRecorded: true }),
      hasOpenAttempt: feedbackOpen && currentAttemptId !== null,
      ...(expiredFeedback ? { expiredFeedback: true } : {}),
      unread: !expiredFeedback && !inactiveTaskNotice && incoming !== null && incoming > (read ?? 0), needsAction: authorized.some((action) => !action.optional),
    };
    const source = feedbackOpen && sourceKind && sourceId
      ? { kind: sourceKind, id: sourceKind === "task" ? rest.sourceTaskId ?? sourceId : sourceId } : null;
    return { summary, currentAttemptId: feedbackOpen ? currentAttemptId : null, inactiveAttemptId: feedbackOpen ? null : currentAttemptId, actions: authorized, source };
  }));
}

/** A dashboard links to the same authorized, live attempt as the inbox. */
export function functionRequestThreads(tx: Executor, actor: RequestThreadActor, functionId: string) {
  return summaries(tx, actor, undefined, functionId);
}

const attachmentFields = {
  id: requestThreadAttachments.id, assetId: assets.id, filename: assets.originalFilename, contentType: assets.contentType,
};

function attachmentLinks(tx: Executor) {
  return tx.select({ ...attachmentFields, messageId: requestThreadAttachments.messageId })
    .from(requestThreadAttachments)
    .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttachments.messageId))
    .innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
    .innerJoin(assets, and(eq(assets.id, requestThreadAttachments.assetId), eq(assets.companyId, requestThreadMessages.companyId)));
}

function attachmentsFor(tx: Executor, actor: RequestThreadActor, threadId: string, attachmentId?: string) {
  return attachmentLinks(tx)
    .where(and(eq(requestThreads.id, threadId), requestThreadVisibleTo(actor), attachmentId ? eq(requestThreadAttachments.id, attachmentId) : undefined))
    .orderBy(asc(requestThreadAttachments.id));
}

function attachmentMetadata(companyId: string, threadId: string, { id, assetId, filename, contentType }: RequestThreadAttachmentFields): RequestThreadAttachment {
  return { id, assetId, filename, contentType, contentUrl: `/api/v1/companies/${companyId}/mailbox/conversations/${threadId}/attachments/${id}/content` };
}

type RequestThreadAttachmentFields = { id: string; assetId: string; filename: string | null; contentType: string };

/** Both reads use the stored JSONB payload so an in-place edit to a pending decision invalidates the old view. */
export function documentDecisionVersion(payload: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

/** The request stays on the submitted original. Its decision receipt opens the version the reviewer handed back. */
async function receiptDocuments(tx: Tx, companyId: string, threadId: string, submissionIds: string[]) {
  const original = alias(documentRevisions, "original_review_revision");
  const rows = submissionIds.length ? await tx.select({
    submissionId: documentReviewSubmissions.id, documentId: documents.id, title: documents.title,
    revisionId: documentRevisions.id, revisionNumber: documentRevisions.revisionNumber,
    body: documentRevisions.body, previousBody: original.body,
  }).from(documentReviewSubmissions)
    .innerJoin(documents, eq(documents.id, documentReviewSubmissions.documentId))
    .innerJoin(documentRevisions, eq(documentRevisions.id, documentReviewSubmissions.reviewerRevisionId))
    .innerJoin(original, eq(original.id, documentReviewSubmissions.originalRevisionId))
    .where(and(eq(documentReviewSubmissions.companyId, companyId), eq(documentReviewSubmissions.threadId, threadId),
      inArray(documentReviewSubmissions.id, submissionIds))) : [];
  return new Map(rows.map(({ submissionId, ...doc }) => [submissionId, {
    ...doc, previousBody: doc.body === doc.previousBody ? null : doc.previousBody,
  }]));
}

export function createRequestThreadReads(db: Database) {
  return {
    async list(actor: RequestThreadActor) {
      return (await summaries(db, actor)).map(({ summary }) => summary);
    },
    async sources(actor: RequestThreadActor) {
      return db.select({ threadId: requestThreadSources.threadId, sourceKind: requestThreadSources.sourceKind, sourceId: requestThreadSources.sourceId })
        .from(requestThreadSources)
        .innerJoin(requestThreads, and(eq(requestThreads.companyId, requestThreadSources.companyId), eq(requestThreads.id, requestThreadSources.threadId)))
        .where(requestThreadVisibleTo(actor));
    },
    async detail(actor: RequestThreadActor, id: string): Promise<RequestThreadDetail | null> {
      return db.transaction(async (tx) => {
        const [result] = await summaries(tx, actor, id);
        if (!result) return null;
        const messages = await tx.select({
          id: requestThreadMessages.id, sender: requestThreadMessages.sender, body: requestThreadMessages.body, sharedDocument: requestThreadMessages.sharedDocument, receipt: requestThreadMessages.receipt, createdAt: requestThreadMessages.createdAt,
          reviewedDocument: requestThreadAttempts.reviewedDocument, review: requestThreadAttempts.review, markdown: documentRevisions.body, documentTitle: documents.title, interaction: taskInteractions,
          attempt: { id: requestThreadAttempts.id, status: requestThreadAttempts.status, outcome: requestThreadAttempts.outcome },
        }).from(requestThreadMessages)
          .leftJoin(requestThreadAttempts, eq(requestThreadAttempts.messageId, requestThreadMessages.id))
          .leftJoin(taskInteractions, and(eq(taskInteractions.companyId, requestThreadMessages.companyId),
            eq(requestThreadAttempts.sourceKind, "interaction"), sql`${taskInteractions.id}::text = ${requestThreadAttempts.sourceId}`))
          .leftJoin(documentRevisions, and(eq(documentRevisions.companyId, requestThreadMessages.companyId),
            or(sql`${documentRevisions.id}::text = ${requestThreadAttempts.reviewedDocument}->>'revisionId'`,
              sql`${documentRevisions.id}::text = ${requestThreadAttempts.review}->>'revisionId'`,
              and(isNull(requestThreadAttempts.review), eq(taskInteractions.kind, "questions"),
                sql`${documentRevisions.id}::text = ${taskInteractions.payload} #>> '{feedback,revision,revisionId}'`,
                sql`${documentRevisions.documentId}::text = ${taskInteractions.payload} #>> '{feedback,revision,documentId}'`))))
          .leftJoin(documents, and(eq(documents.companyId, requestThreadMessages.companyId), eq(documents.id, documentRevisions.documentId)))
          .where(and(eq(requestThreadMessages.companyId, actor.companyId), eq(requestThreadMessages.threadId, id)))
          .orderBy(asc(requestThreadMessages.sequence));
        // Old decisions may carry only a revision number as their button label.
        // Only an operation or transition frozen on that decision can name its consequence.
        const moveIds = messages.flatMap(({ interaction, review }) => {
          const effect = (interaction?.payload as ApprovePayload | undefined)?.effect;
          return review && effect?.kind === "send_out" && effect.move ? [effect.move.toStageId] : [];
        });
        const names = new Map(moveIds.length ? (await tx.select({ id: pipelineStages.id, name: pipelineStages.name })
          .from(pipelineStages).where(and(eq(pipelineStages.companyId, actor.companyId), inArray(pipelineStages.id, moveIds))))
          .map(stage => [stage.id, stage.name] as const) : []);
        const receipts = await receiptDocuments(tx, actor.companyId, id,
          messages.flatMap(message => message.receipt?.reviewSubmissionId ? [message.receipt.reviewSubmissionId] : []));
        const byMessage = new Map<string, RequestThreadAttachment[]>();
        for (const { messageId, ...value } of await attachmentsFor(tx, actor, id)) {
          const bucket = byMessage.get(messageId) ?? [];
          bucket.push(attachmentMetadata(actor.companyId, id, value));
          byMessage.set(messageId, bucket);
        }
        const examples = messages.map(({ interaction }) => {
          if (!interaction) return [];
          const { payload } = interaction;
          const direct = RequestAttachments.safeParse(payload.attachments).data ?? [];
          const questions = interaction.kind === "questions" ? QuestionsPayload.safeParse(payload).data?.questions : undefined;
          const checklist = interaction.kind === "checkbox_confirmation" ? CheckboxPayload.safeParse(payload).data?.options : undefined;
          const choices = [...(questions?.flatMap((question) => question.options) ?? []), ...(checklist ?? [])];
          return [...direct.map(({ artifactId, caption }) => ({ artifactId, label: caption })),
            ...choices.flatMap(({ artifactId, label }) => artifactId ? [{ artifactId, label }] : [])];
        });
        const ids = [...new Set(examples.flatMap((items) => items.map(({ artifactId }) => artifactId)))];
        const files = ids.length ? await tx.select({ id: artifacts.id, assetId: artifacts.assetId, title: artifacts.title }).from(artifacts)
          .where(and(eq(artifacts.companyId, actor.companyId), inArray(artifacts.id, ids))) : [];
        const artifactsById = new Map(files.map((file) => [file.id, file]));
        const interaction = messages.find((message) => message.attempt?.id === result.currentAttemptId)?.interaction;
        // Held decisions have their own task for routing. Link to the work that raised
        // the decision only when it belongs to the same function and is visible to this reader.
        // A receipt can still link to the source, but must never restore a live interaction.
        const receipt = messages.at(-1)?.receipt;
        const originInteraction = interaction ?? (!result.currentAttemptId && receipt
          ? messages.find(message => message.attempt?.id === receipt.attemptId)?.interaction : undefined);
        const wrapper = alias(tasks, "decision_task");
        const [origin] = originInteraction?.sourceRunId && originInteraction.payload.closesTask === true
          ? await tx.select({ identifier: tasks.identifier }).from(runs)
            .innerJoin(tasks, and(eq(tasks.id, runs.taskId), eq(tasks.companyId, actor.companyId)))
            .innerJoin(wrapper, and(eq(wrapper.id, originInteraction.taskId), eq(wrapper.companyId, actor.companyId),
              eq(wrapper.businessFunctionId, tasks.businessFunctionId)))
            .where(and(eq(runs.id, originInteraction.sourceRunId), eq(runs.companyId, actor.companyId), mailVisibleTo(actor.userId)))
          : [];
        const activeReview = messages.find(m => m.attempt?.id === result.currentAttemptId)?.review;
        const activeEffect = (interaction?.payload as ApprovePayload | undefined)?.effect;
        const reviewTask = activeReview && /^Approve revision \d+$/.test(activeReview.authorizationLabel ?? "") &&
          activeEffect?.kind === "send_out" && !activeEffect.scope && !activeEffect.move
          ? await findTask(tx, actor.companyId, activeEffect.taskId) : null;
        const activeDestination = reviewTask && activeReview && reviewTask.workProductId === activeReview.workProductId
          ? await nextStageOf(tx, reviewTask, false) : null;
        return {
          ...(origin && { originTaskIdentifier: origin.identifier }),
          ...result.summary, supportsReviewFeedback: true, source: result.source, interaction: interaction ? toTaskInteraction(interaction) : null, currentAttemptId: result.currentAttemptId, actions: result.actions,
          messages: messages.map(({ sharedDocument, reviewedDocument, review, markdown, documentTitle, interaction: source, ...message }, index) => {
            // Scheduled work is added after a goal is proposed. Read the refreshed terms
            // of this exact approval without replacing authored messages or superseded attempts.
            const proposal = source?.kind === "approve" ? source.payload as ApprovePayload : null;
            const goalTerms = message.sender.kind === "system" && proposal?.effect?.kind === "set_goal" &&
              (message.attempt?.id === result.currentAttemptId || message.attempt?.status === "accepted")
              ? detailBeforeRule(proposal.detail) : null;
            const attachments = byMessage.get(message.id) ?? [];
            let authorizationLabel = review?.authorizationLabel;
            if (review && /^Approve revision \d+$/.test(authorizationLabel ?? "")) {
              const payload = source?.payload as ApprovePayload | undefined;
              const effect = payload?.effect;
              const destination = effect?.kind === "send_out" && effect.move && names.get(effect.move.toStageId);
              authorizationLabel = effect?.kind === "send_out" && effect.scope ? reviewDecisionLabel(payload!) ?? "Approve this version"
                : destination ? `Approve and move to ${destination}` : activeDestination && message.attempt?.id === result.currentAttemptId
                  ? `Approve and move to ${activeDestination.name}` : "Approve this version";
            }
            const subject = source?.kind === "approve" && !review ? ApprovalSubject.safeParse(source.payload.subject).data : null;
            const document = message.receipt?.reviewSubmissionId ? receipts.get(message.receipt.reviewSubmissionId) : reviewedDocument && markdown !== null
              ? { ...reviewedDocument, body: markdown, previousBody: null, decisionVersion: reviewedDocument.revisionId }
              : source && (subject?.kind === "document" || (subject?.kind === "plan" && message.attempt?.status !== "superseded"))
              ? { title: subject.title, body: subject.body, previousBody: subject.previousBody, documentType: subject.kind === "document" ? subject.documentType : undefined, decisionVersion: documentDecisionVersion(source.payload) }
              : !review && documentTitle && markdown !== null ? { title: documentTitle, body: markdown, previousBody: null } : undefined;
            return {
              // Use the interaction bound to this exact decision, never the function's current goal.
              ...(message.sender.kind === "system" && message.attempt?.status === "accepted" && source?.status === "accepted" &&
                (subject?.kind === "north_star" || subject?.kind === "plan") ? { acceptedSubject: subject } : {}),
              ...(message.sender.kind === "system" && source?.kind === "approve" && result.summary.ownerAgentId &&
                source.requestedByAgentId === result.summary.ownerAgentId ? { viaOwner: true as const } : {}),
              ...message, ...(goalTerms && { body: goalTerms }), ...(sharedDocument && { sharedDocument }), ...(document ? { document } : {}),
              attempt: message.attempt && result.inactiveAttemptId === message.attempt.id
              ? { ...message.attempt, status: "cancelled" as const, outcome: "closed" } : message.attempt,
              review: review ? { ...review, authorizationLabel: authorizationLabel ?? review.authorizationLabel, ownerView: review.ownerView ?? { primary: review.material === "preview" ? "preview" : review.assetId && attachments.some(file => file.assetId === review.assetId) ? "asset" : "document" }, title: documentTitle, markdown } : null, createdAt: message.createdAt.toISOString(), attachments,
              examples: examples[index]?.flatMap(({ artifactId, label }) => {
                const artifact = artifactsById.get(artifactId);
                const file = artifact?.assetId ? attachments.find(({ assetId }) => assetId === artifact.assetId) : undefined;
                return file ? [{ artifactId, attachmentId: file.id, label: label || artifact?.title || file.filename || "" }] : [];
              }) ?? [],
            };
          }),
        };
      }, { isolationLevel: "repeatable read", accessMode: "read only" });
    },
    async attachment(actor: RequestThreadActor, threadId: string, id: string) {
      const [row] = await attachmentsFor(db, actor, threadId, id);
      if (!row) throw new NotFoundError("Attachment not found");
      return { assetId: row.assetId, metadata: attachmentMetadata(actor.companyId, threadId, row) };
    },
    async message(actor: RequestThreadActor, id: string) {
      const [message] = await db.select({ threadId: requestThreadMessages.threadId, body: requestThreadMessages.body })
        .from(requestThreadMessages).innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
        .where(and(eq(requestThreadMessages.id, id), requestThreadVisibleTo(actor)));
      if (!message) throw new NotFoundError("Conversation message not found");
      return message;
    },
    async markRead(actor: RequestThreadActor, threadId: string, messageId: string) {
      await db.transaction(async (tx) => {
        const [message] = await tx.select({ sequence: requestThreadMessages.sequence }).from(requestThreadMessages)
          .innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
          .where(and(eq(requestThreadMessages.threadId, threadId), eq(requestThreadMessages.id, messageId), requestThreadVisibleTo(actor)));
        if (!message) throw new NotFoundError("Conversation message not found");
        await tx.insert(requestThreadReaders).values({ threadId, userId: actor.userId, sequence: message.sequence })
          .onConflictDoUpdate({
            target: [requestThreadReaders.threadId, requestThreadReaders.userId],
            set: { sequence: message.sequence },
            setWhere: sql`${requestThreadReaders.sequence} < ${message.sequence}`,
          });
      });
    },
  };
}

/** Domain operations call this on the same executor that records their source outcome. */
export async function closeRequestAttemptForSource(
  tx: Executor, companyId: string, source: NewRequestThread["source"],
  status: Exclude<RequestAttemptStatus, "open">, outcome: string,
) {
  const ids = tx.select({ id: requestThreadSources.threadId }).from(requestThreadSources)
    .where(and(eq(requestThreadSources.companyId, companyId), eq(requestThreadSources.sourceKind, source.kind), eq(requestThreadSources.sourceId, source.id)));
  await tx.update(requestThreadAttempts).set({ status, outcome, closedAt: new Date() })
    .where(and(eq(requestThreadAttempts.status, "open"), inArray(requestThreadAttempts.threadId, ids),
      eq(requestThreadAttempts.sourceKind, source.kind), eq(requestThreadAttempts.sourceId, source.id)));
}

/** Persist the successful sign-in with the conversation's source transition. */
export async function recordBrowserSignIn(
  tx: Tx, companyId: string, identityId: string,
  changes: Pick<typeof browserIdentities.$inferInsert, "statusDetail" | "lastCheckedAt" | "lastSavedAt" | "updatedAt">,
) {
  const [updated] = await tx.update(browserIdentities).set({ ...changes, status: "signed_in" })
    .where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.id, identityId))).returning();
  if (!updated) throw new NotFoundError("Saved login not found");
  const source = { kind: "login", id: identityId };
  const thread = await findRequestThreadBySource(tx, companyId, source);
  if (thread) {
    await tx.insert(requestThreadSources).values({ companyId, threadId: thread.id, sourceKind: "login_resolved", sourceId: identityId }).onConflictDoNothing();
    await closeRequestAttemptForSource(tx, companyId, source, "accepted", "connected");
  }
  return updated;
}

export async function getOpenRequestAttempt(tx: Executor, threadId: string) {
  const [row] = await tx.select().from(requestThreadAttempts)
    .where(and(eq(requestThreadAttempts.threadId, threadId), eq(requestThreadAttempts.status, "open")));
  return row;
}

/** A source can still owe structured input after its conversation turn closed. */
export async function assertRequestAttemptOpenForSource(tx: Executor, companyId: string, source: NewRequestThread["source"], shownAttemptId?: string | null) {
  const [latest, previous] = await tx.select({ review: requestThreadAttempts.review, id: requestThreadAttempts.id, threadId: requestThreadAttempts.threadId, status: requestThreadAttempts.status, outcome: requestThreadAttempts.outcome })
    .from(requestThreadAttempts)
    .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
    .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadAttempts.sourceKind, source.kind),
      eq(requestThreadAttempts.sourceId, source.id)))
    .orderBy(desc(requestThreadMessages.sequence)).limit(shownAttemptId === null ? 2 : 1);
  if (latest?.status === "superseded" && latest.outcome === "new_revision") {
    throw new ConflictError("This work changed after you opened this request. The new version needs its own approval.", { code: "deliverable_changed", status: latest.status });
  }
  // A human on a legacy client can omit the attempt only while its source still denotes one decision.
  if ((shownAttemptId && shownAttemptId !== latest?.id) || (shownAttemptId === null && previous)) {
    throw new ConflictError("The request changed. Review the current decision.", { currentAttemptId: latest?.status === "open" ? latest.id : null });
  }
  if (latest && latest.status !== "open") throw new ConflictError("The conversation has already moved on", { status: latest.status });
  return latest;
}


export async function requestContextForSource(tx: Executor, companyId: string, source: NewRequestThread["source"]) {
  const [context] = await tx.select({
    threadId: requestThreadMessages.threadId, attemptId: requestThreadAttempts.id, subject: requestThreads.subject,
    attemptStatus: requestThreadAttempts.status, attemptOutcome: requestThreadAttempts.outcome,
    sourceTaskId: requestThreads.sourceTaskId, ownerAgentId: requestThreads.ownerAgentId,
  }).from(requestThreadAttempts)
    .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
    .innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
    .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadAttempts.sourceKind, source.kind), eq(requestThreadAttempts.sourceId, source.id),
      sql`${requestThreadAttempts.outcome} is distinct from 'internal_retry_retired'`))
    .orderBy(desc(requestThreadMessages.sequence)).limit(1);
  return context;
}
