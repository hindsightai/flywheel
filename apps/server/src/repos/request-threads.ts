import { isDeepStrictEqual } from "node:util";
import {
  agents, artifacts, assets, businessFunctions, documentRevisions, newId, requestThreadAttachments, requestThreadAttempts, requestThreadMessages,
  requestThreadReaders, requestThreadSources, requestThreads, taskAttachments, taskInteractions, tasks, teams, type Database, type Executor, type Tx,
} from "@hindsight-os/db";
import {
  can, capabilitiesFor, type MemberRole, type RequestMessageSender, type RequestThreadAction,
  type RequestReviewEvidence, type RequestAttemptStatus, type RequestThreadAttachment, type RequestThreadDetail, type RequestThreadSummary,
} from "@hindsight-os/shared";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { ConflictError, NotFoundError } from "../errors";
import { lockCompany } from "./companies";
import { isRequestFeedbackOpen } from "./request-feedback";
import { toTaskInteraction } from "./interactions";
import { mailRecipient, mailVisibleTo } from "./mail-recipient";

export type RequestThreadActor = { companyId: string; userId: string; role: MemberRole };

export type RequestMessageInput = {
  body: string;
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

function visible(actor: RequestThreadActor) {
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
  const query = tx.select().from(requestThreads).where(and(eq(requestThreads.id, id), visible(actor)));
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
      teamId: sql<string | null>`coalesce(${businessFunctions.teamId}, ${agents.teamId})`,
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
  if (source) {
    const [mapping] = await tx.select({ threadId: requestThreadSources.threadId }).from(requestThreadSources).where(and(
      eq(requestThreadSources.threadId, attempt.threadId),
      eq(requestThreadSources.sourceKind, source.kind), eq(requestThreadSources.sourceId, source.id),
    ));
    if (!mapping) throw new NotFoundError("Request source is not mapped to this conversation");
  }
  const [row] = await tx.insert(requestThreadAttempts).values({
    ...attempt, id: newId(), sourceKind: source?.kind ?? null, sourceId: source?.id ?? null,
  }).returning();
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
    if (!prior || prior.threadId !== threadId || prior.body !== message.body || prior.requestFingerprint !== (message.requestFingerprint ?? null) || !isDeepStrictEqual(prior.sender, message.sender)) {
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

async function summaries(tx: Executor, actor: RequestThreadActor, id?: string) {
  const incoming = tx.select({ sequence: requestThreadMessages.sequence }).from(requestThreadMessages)
    .where(and(eq(requestThreadMessages.threadId, requestThreads.id),
      sql`(${requestThreadMessages.sender}->>'kind' <> 'user' or ${requestThreadMessages.sender}->>'id' <> ${actor.userId})`))
    .orderBy(desc(requestThreadMessages.sequence)).limit(1).as("latest_incoming");
  const latest = tx.select({
    sender: requestThreadMessages.sender, body: sql<string>`left(${requestThreadMessages.body}, 180)`.as("preview"), at: requestThreadMessages.createdAt,
  }).from(requestThreadMessages).where(eq(requestThreadMessages.threadId, requestThreads.id))
    .orderBy(desc(requestThreadMessages.sequence)).limit(1).as("latest_request_message");
  const rows = await tx.select({
    id: requestThreads.id, subject: requestThreads.subject, ownerAgentId: requestThreads.ownerAgentId,
    teamSlug: teams.slug, sourceTaskId: requestThreads.sourceTaskId, sender: latest.sender, preview: latest.body, at: latest.at,
    incoming: incoming.sequence, read: requestThreadReaders.sequence, currentAttemptId: requestThreadAttempts.id,
    actions: requestThreadAttempts.actions, sourceKind: requestThreadAttempts.sourceKind, sourceId: requestThreadAttempts.sourceId,
  }).from(requestThreads)
    .innerJoinLateral(latest, sql`true`)
    .leftJoinLateral(incoming, sql`true`)
    .leftJoin(teams, and(eq(teams.id, requestThreads.teamId), eq(teams.companyId, requestThreads.companyId)))
    .leftJoin(requestThreadReaders, and(eq(requestThreadReaders.threadId, requestThreads.id), eq(requestThreadReaders.userId, actor.userId)))
    .leftJoin(requestThreadAttempts, and(eq(requestThreadAttempts.threadId, requestThreads.id), eq(requestThreadAttempts.status, "open")))
    .where(and(visible(actor), id ? eq(requestThreads.id, id) : undefined))
    .orderBy(desc(latest.at), asc(requestThreads.id));
  return Promise.all(rows.map(async ({ at, incoming, read, actions, currentAttemptId, sourceKind, sourceId, ...rest }) => {
    const feedbackOpen = sourceKind !== "interaction" || !sourceId || !actions?.some((action) => action.optional) ||
      await isRequestFeedbackOpen(tx, actor.companyId, actor.userId, sourceId);
    const authorized = (feedbackOpen ? actions ?? [] : []).filter((action) => can(actor.role, action.capability));
    const summary: RequestThreadSummary = {
      kind: "request", ...rest, updatedAt: at.toISOString(),
      unread: incoming !== null && incoming > (read ?? 0), needsAction: authorized.some((action) => !action.optional),
    };
    return { summary, currentAttemptId: feedbackOpen ? currentAttemptId : null, actions: authorized, source: feedbackOpen && sourceKind && sourceId ? { kind: sourceKind, id: sourceId } : null };
  }));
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
    .where(and(eq(requestThreads.id, threadId), visible(actor), attachmentId ? eq(requestThreadAttachments.id, attachmentId) : undefined))
    .orderBy(asc(requestThreadAttachments.id));
}

function attachmentMetadata(companyId: string, threadId: string, { id, assetId, filename, contentType }: RequestThreadAttachmentFields): RequestThreadAttachment {
  return { id, assetId, filename, contentType, contentUrl: `/api/v1/companies/${companyId}/mailbox/conversations/${threadId}/attachments/${id}/content` };
}

type RequestThreadAttachmentFields = { id: string; assetId: string; filename: string | null; contentType: string };

export function createRequestThreadReads(db: Database) {
  return {
    async list(actor: RequestThreadActor) {
      return (await summaries(db, actor)).map(({ summary }) => summary);
    },
    async detail(actor: RequestThreadActor, id: string): Promise<RequestThreadDetail | null> {
      return db.transaction(async (tx) => {
        const [result] = await summaries(tx, actor, id);
        if (!result) return null;
        const messages = await tx.select({
          id: requestThreadMessages.id, sender: requestThreadMessages.sender, body: requestThreadMessages.body, createdAt: requestThreadMessages.createdAt,
          review: requestThreadAttempts.review, markdown: documentRevisions.body,
          attempt: { id: requestThreadAttempts.id, status: requestThreadAttempts.status, outcome: requestThreadAttempts.outcome },
        }).from(requestThreadMessages)
          .leftJoin(requestThreadAttempts, eq(requestThreadAttempts.messageId, requestThreadMessages.id))
          .leftJoin(documentRevisions, and(eq(documentRevisions.companyId, requestThreadMessages.companyId),
            sql`${documentRevisions.id}::text = ${requestThreadAttempts.review}->>'revisionId'`))
          .where(and(eq(requestThreadMessages.companyId, actor.companyId), eq(requestThreadMessages.threadId, id)))
          .orderBy(asc(requestThreadMessages.sequence));
        const byMessage = new Map<string, RequestThreadAttachment[]>();
        for (const { messageId, ...value } of await attachmentsFor(tx, actor, id)) {
          const bucket = byMessage.get(messageId) ?? [];
          bucket.push(attachmentMetadata(actor.companyId, id, value));
          byMessage.set(messageId, bucket);
        }
        const [interaction] = result.source?.kind === "interaction" ? await tx.select().from(taskInteractions)
          .where(and(eq(taskInteractions.companyId, actor.companyId), eq(taskInteractions.id, result.source.id))) : [];
        return {
          ...result.summary, source: result.source, interaction: interaction ? toTaskInteraction(interaction) : null, currentAttemptId: result.currentAttemptId, actions: result.actions,
          messages: messages.map(({ review, markdown, ...message }) => ({
            ...message, review: review ? { ...review, markdown } : null, createdAt: message.createdAt.toISOString(), attachments: byMessage.get(message.id) ?? [],
          })),
        };
      }, { isolationLevel: "repeatable read", accessMode: "read only" });
    },
    async attachment(actor: RequestThreadActor, threadId: string, id: string) {
      const [row] = await attachmentsFor(db, actor, threadId, id);
      if (!row) throw new NotFoundError("Attachment not found");
      return { assetId: row.assetId, metadata: attachmentMetadata(actor.companyId, threadId, row) };
    },
    async markRead(actor: RequestThreadActor, threadId: string, messageId: string) {
      await db.transaction(async (tx) => {
        const [message] = await tx.select({ sequence: requestThreadMessages.sequence }).from(requestThreadMessages)
          .innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
          .where(and(eq(requestThreadMessages.threadId, threadId), eq(requestThreadMessages.id, messageId), visible(actor)));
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

export async function getOpenRequestAttempt(tx: Executor, threadId: string) {
  const [row] = await tx.select().from(requestThreadAttempts)
    .where(and(eq(requestThreadAttempts.threadId, threadId), eq(requestThreadAttempts.status, "open")));
  return row;
}

/** A source can still owe structured input after its conversation turn closed. */
export async function assertRequestAttemptOpenForSource(tx: Executor, companyId: string, source: NewRequestThread["source"]) {
  const [latest] = await tx.select({ status: requestThreadAttempts.status })
    .from(requestThreadAttempts)
    .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
    .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadAttempts.sourceKind, source.kind),
      eq(requestThreadAttempts.sourceId, source.id)))
    .orderBy(desc(requestThreadMessages.sequence)).limit(1);
  if (latest && latest.status !== "open") throw new ConflictError("The conversation has already moved on", { status: latest.status });
}


export async function requestContextForSource(tx: Executor, companyId: string, source: NewRequestThread["source"]) {
  const [context] = await tx.select({
    threadId: requestThreadMessages.threadId, attemptId: requestThreadAttempts.id, subject: requestThreads.subject,
    sourceTaskId: requestThreads.sourceTaskId, ownerAgentId: requestThreads.ownerAgentId,
  }).from(requestThreadAttempts)
    .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
    .innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
    .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadAttempts.sourceKind, source.kind), eq(requestThreadAttempts.sourceId, source.id)))
    .orderBy(desc(requestThreadMessages.sequence)).limit(1);
  return context;
}
