import { assets, requestThreadAttachments, documentRevisions, documents, requestThreadAttempts, requestThreadMessages, requestThreads, taskInteractions, tasks, type Executor, type workProductLookbacks } from "@hindsight-os/db";
import { ApprovalSubject, type LookbackThread } from "@hindsight-os/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { NotFoundError } from "../errors";
import { mailRecipient } from "../repos/mail-recipient";
import { lookbackThreadScope } from "./lookback-thread-scope";

export async function readLookbackThread(tx: Executor, receipt: typeof workProductLookbacks.$inferSelect, threadId: string): Promise<LookbackThread> {
  const [thread] = await tx.select({ id: requestThreads.id, subject: requestThreads.subject }).from(requestThreads)
    .where(and(eq(requestThreads.id, threadId), lookbackThreadScope(receipt)));
  if (!thread) throw new NotFoundError("Request thread not found in this review.");

  // Resolve the original wording only through a product-owned revision or a public task on this product.
  const rows = await tx.select({
    id: requestThreadMessages.id, sender: requestThreadMessages.sender, body: requestThreadMessages.body, createdAt: requestThreadMessages.createdAt,
    attempt: { id: requestThreadAttempts.id, status: requestThreadAttempts.status, actions: requestThreadAttempts.actions, outcome: requestThreadAttempts.outcome, closedAt: requestThreadAttempts.closedAt },
    revisionId: documentRevisions.id, revisionBody: documentRevisions.body, title: documents.title, subjectPayload: taskInteractions.payload,
  }).from(requestThreadMessages)
    .leftJoin(requestThreadAttempts, eq(requestThreadAttempts.messageId, requestThreadMessages.id))
    .leftJoin(documentRevisions, and(eq(documentRevisions.companyId, receipt.companyId),
      sql`${documentRevisions.id}::text = ${requestThreadAttempts.review}->>'revisionId'`,
      sql`${requestThreadAttempts.review}->>'workProductId' = ${receipt.workProductId}`))
    .leftJoin(documents, and(eq(documents.id, documentRevisions.documentId), eq(documents.companyId, receipt.companyId),
      eq(documents.ownerKind, "work_product"), eq(documents.ownerId, receipt.workProductId)))
    .leftJoin(taskInteractions, and(eq(taskInteractions.companyId, receipt.companyId), eq(taskInteractions.kind, "approve"),
      eq(requestThreadAttempts.sourceKind, "interaction"), sql`${taskInteractions.id}::text = ${requestThreadAttempts.sourceId}`,
      sql`exists (select 1 from ${tasks} where ${tasks.companyId} = ${receipt.companyId} and ${tasks.id} = ${taskInteractions.taskId}
        and ${tasks.workProductId} = ${receipt.workProductId} and ${isNull(tasks.conversationAgentId)} and ${isNull(mailRecipient)})`))
    .where(and(eq(requestThreadMessages.companyId, receipt.companyId), eq(requestThreadMessages.threadId, threadId)))
    .orderBy(requestThreadMessages.sequence);
  const attachments = await tx.select({ messageId: requestThreadMessages.id, id: requestThreadAttachments.id, filename: assets.originalFilename, contentType: assets.contentType })
    .from(requestThreadAttachments)
    .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttachments.messageId))
    .innerJoin(assets, and(eq(assets.id, requestThreadAttachments.assetId), eq(assets.companyId, receipt.companyId)))
    .where(and(eq(requestThreadMessages.companyId, receipt.companyId), eq(requestThreadMessages.threadId, threadId)));
  const attachmentsByMessage = new Map<string, LookbackThread["messages"][number]["attachments"]>();
  for (const { messageId, ...file } of attachments) {
    const files = attachmentsByMessage.get(messageId) ?? [];
    files.push(file);
    attachmentsByMessage.set(messageId, files);
  }
  return { ...thread, messages: rows.map(({ createdAt, attempt, title, revisionBody, subjectPayload, ...message }) => {
    const subject = ApprovalSubject.safeParse(subjectPayload?.subject).data;
    const reviewText = title && revisionBody !== null ? { title, body: revisionBody, previousBody: null }
      : subject && (subject.kind === "document" || subject.kind === "plan") ? { title: subject.title, body: subject.body, previousBody: subject.previousBody } : null;
    return { ...message, revisionId: title ? message.revisionId : null, createdAt: createdAt.toISOString(), reviewText, attachments: attachmentsByMessage.get(message.id) ?? [],
      attempt: attempt && { ...attempt, closedAt: attempt.closedAt?.toISOString() ?? null } };
  }) };
}
