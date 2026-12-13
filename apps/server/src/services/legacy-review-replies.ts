import { requestThreadAttempts, requestThreadCommands, requestThreadMessages, requestThreads, type Database } from "@hindsight-os/db";
import { ApprovePayload } from "@hindsight-os/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import { recordReviewHandoff } from "../repos/request-reviews";
import { getOpenRequestAttempt } from "../repos/request-threads";
import type { InteractionService } from "./interactions";
import { resolveRequestOwner } from "./request-thread-authorship";

/** Older clients kept the original approval open after recording a reply. Only repair a still-live attempt
 * identified by the command receipt. Historical message text carries no authority to reopen or approve work. */
export async function repairLegacyReviewReplies(db: Database, interactions: Pick<InteractionService, "lockSourceForThread" | "answerByThreadReplyWithin">) {
  const c = requestThreadCommands;
  const legacy = sql`${c.input} @> '{"kind":"reply","keepApprovalOpen":true}'::jsonb and ${c.result}->>'status' = 'open'`;
  const candidates = await db.selectDistinct({ threadId: c.threadId, companyId: c.companyId, attemptId: requestThreadAttempts.id, sourceId: requestThreadAttempts.sourceId })
    .from(c).innerJoin(requestThreadAttempts, and(eq(requestThreadAttempts.threadId, c.threadId), eq(requestThreadAttempts.status, "open"),
      eq(requestThreadAttempts.sourceKind, "interaction"), sql`${requestThreadAttempts.id}::text = ${c.result}->>'attemptId'`)).where(legacy);
  let repaired = 0;
  const ambiguous: string[] = [];
  for (const { threadId, companyId, attemptId, sourceId } of candidates) {
    if (!sourceId) continue;
    const result = await retryOnLockConflict(() => db.transaction(async tx => {
      const source = await interactions.lockSourceForThread(tx, companyId, sourceId, false);
      const [thread] = await tx.select().from(requestThreads).where(and(eq(requestThreads.companyId, companyId), eq(requestThreads.id, threadId))).for("update");
      const open = await getOpenRequestAttempt(tx, threadId);
      if (!thread || thread.handoff || open?.id !== attemptId || source?.status !== "pending") return "obsolete";
      const document = ApprovePayload.safeParse(source.payload);
      if (source.kind !== "approve" || !document.success) return "ambiguous";
      const owner = await resolveRequestOwner(tx, companyId, thread.sourceTaskId, thread.ownerAgentId, thread);
      const m = requestThreadMessages;
      const [reply] = await tx.select({ id: m.id, actor: c.actorUserId, at: m.createdAt }).from(c)
        .innerJoin(m, and(eq(m.threadId, c.threadId), eq(m.companyId, c.companyId), eq(m.deliveryKey, c.deliveryKey),
          sql`${m.id}::text = ${c.result}->>'messageId' and ${m.sender}->>'kind' = 'user' and ${m.sender}->>'id' = ${c.actorUserId}::text`))
        .where(and(legacy, eq(c.companyId, companyId), eq(c.threadId, threadId),
          sql`${c.result}->>'attemptId' = ${attemptId} and ${c.input}->>'expectedAttemptId' = ${attemptId}`))
        .orderBy(desc(m.sequence)).limit(1);
      if (!reply || !owner) return "ambiguous";
      await tx.update(requestThreadAttempts).set({ status: "answered", outcome: "answered", closedAt: reply.at }).where(eq(requestThreadAttempts.id, attemptId));
      await interactions.answerByThreadReplyWithin(tx, source, { kind: "user", id: reply.actor }, reply.id);
      await recordReviewHandoff(tx, { companyId, threadId, sourceId, ownerAgentId: owner.id,
        handoff: { attemptId, ownerMessageId: reply.id, intent: "question", payload: document.data } });
      return "repaired";
    }));
    if (result === "repaired") repaired++;
    if (result === "ambiguous") ambiguous.push(threadId);
  }
  return { repaired, ambiguous };
}
