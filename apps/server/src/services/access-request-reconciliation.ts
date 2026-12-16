import { missingBankGrant, type GrantTeamBanks } from "./bank-access-grant";
import { accessRequests, agentWakeupRequests, companies, newId, requestThreadAttempts, requestThreadCommands, requestThreadMessages, tasks, requestThreads, type Database, type Tx } from "@hindsight-os/db";
import { declaredAccessNeed } from "@hindsight-os/shared";
import { and, asc, eq, gt, isNotNull, sql } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import type { ReuseAccessReceipt } from "./access-request-shared-receipts";
import { accessVerificationGeneration, blockAccessVerification } from "./access-check-retries";
import type { WakeService } from "./wakes";
import { lockAccessRequest, updateAccessRequest } from "../repos/access-requests";
import { findRequestThreadBySource, requestContextForSource, getOpenRequestAttempt } from "../repos/request-threads";
import { DELIVERY_RETRY_AFTER_MS } from "./interactions";
import { resolveRequestOwner } from "./request-thread-authorship";

type Options = { dryRun?: boolean; cursor?: string | null; limit?: number; blockedOnly?: boolean };
type Item = { id: string; reason: string; action: "none" | "classify" | "verify" | "reuse_receipt" | "repair_retry" };
type Deliver = (tx: Tx, thread: typeof requestThreads.$inferSelect, messageId: string, attemptId: string,
  body: string, by: { kind: "user"; id: string }, generation: number, fallback: boolean) => Promise<string | null>;

export function createAccessRequestReconciler(db: Database, deliver: Deliver, reuseReceipt: ReuseAccessReceipt, wakes: Pick<WakeService, "enqueue">, teamBanks: GrantTeamBanks) {
  async function reconcileAccessRequests(companyId: string, options: Options = {}) {
    const limit = options.limit ?? 50;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError("Batch size must be between 1 and 500");
    return retryOnLockConflict(() => db.transaction(async tx => {
      const where = eq(companies.id, companyId);
      const settings = tx.select({ cursor: sql<string | null>`${companies.settings}->>'accessRequestRepairCursor'` }).from(companies).where(where);
      const [saved] = options.dryRun ? await settings : await settings.for("no key update");
      const cursor = options.cursor === undefined ? (options.dryRun ? null : saved?.cursor) : options.cursor;
      const candidates = await tx.select({ id: accessRequests.id }).from(accessRequests)
        .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.status, "pending"), options.blockedOnly ? isNotNull(accessRequests.verificationBlock) : undefined, cursor ? gt(accessRequests.id, cursor) : undefined))
        .orderBy(asc(accessRequests.id)).limit(limit + 1);
      const items: Item[] = [];
      for (const { id } of candidates.slice(0, limit)) {
        items.push(await inspect(tx, companyId, id, !!options.dryRun));
      }
      const nextCursor = candidates.length > limit ? items.at(-1)!.id : null;
      if (!options.blockedOnly && !options.dryRun && saved && saved.cursor !== nextCursor) {
        await tx.update(companies).set({ settings: nextCursor
          ? sql`jsonb_set(${companies.settings}, '{accessRequestRepairCursor}', to_jsonb(${nextCursor}::text))`
          : sql`${companies.settings} - 'accessRequestRepairCursor'` }).where(where);
      }
      return { items, nextCursor };
    }));
  }

  async function inspect(tx: Tx, companyId: string, id: string, dryRun: boolean): Promise<Item> {
    const skip = (reason: string): Item => ({ id, reason, action: "none" });
    const source = { kind: "access_request", id };
    const row = await lockAccessRequest(tx, companyId, id);
    if (row?.status !== "pending") return skip("Request was decided");
    let context = await requestContextForSource(tx, companyId, source);
    const thread = await findRequestThreadBySource(tx, companyId, source);
    if (!context || !thread || thread.id !== context.threadId) return skip("Conversation changed");
    if (row.teamId && thread.teamId !== row.teamId) return skip("Team scope changed");
    let legacyRetry = context.attemptStatus === "open" && context.attemptOutcome === "retry_required";
    if (context.attemptStatus === "open" && !context.attemptOutcome && row.lastCheck?.status === "mismatch" && !row.lastCheck.observationRef) {
      // The old mismatch writer used the assigned handoff as the message delivery key.
      // Link that key to a real owner reply before retiring an owner-facing prompt.
      const [prior] = await tx.select({ id: requestThreadCommands.deliveryKey }).from(requestThreadAttempts)
        .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
        .innerJoin(requestThreadCommands, and(eq(requestThreadCommands.companyId, companyId), eq(requestThreadCommands.threadId, thread.id),
          sql`${requestThreadCommands.result}->>'attemptId' = ${requestThreadMessages.deliveryKey}::text`,
          sql`${requestThreadCommands.input}->>'kind' = 'reply'`))
        .where(and(eq(requestThreadAttempts.id, context.attemptId), sql`${requestThreadMessages.sender}->>'kind' = 'agent'`)).limit(1);
      legacyRetry = !!prior;
    }
    let currentRow = row;
    if (legacyRetry) {
      const attempt = await getOpenRequestAttempt(tx, thread.id);
      if (attempt?.id !== context.attemptId || (context.attemptOutcome === "retry_required" &&
        (attempt.actions.length !== 1 || attempt.actions[0]?.key !== "retry_access_check")))
        return skip("Conversation changed");
      if (dryRun) return { id, action: "repair_retry", reason: "Retire the internal retry and recover the original verification assignment" };
      await tx.update(requestThreadAttempts).set({ status: "superseded", outcome: "internal_retry_retired", closedAt: new Date() })
        .where(and(eq(requestThreadAttempts.threadId, thread.id), eq(requestThreadAttempts.id, attempt.id)));
      context = await requestContextForSource(tx, companyId, source);
      if (context && row.handoff?.attemptId === context.attemptId && !row.handoff.ready) {
        currentRow = (await updateAccessRequest(tx, id, { handoff: { ...row.handoff, ready: true } }))!;
      }
    }
    if (context?.attemptStatus !== "answered" || await getOpenRequestAttempt(tx, thread.id))
      return skip("No answered access attempt awaiting verification");
    if (thread.sourceTaskId) {
      const [task] = await tx.select({ status: tasks.status }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, thread.sourceTaskId)));
      if (!task || task.status === "cancelled") return skip("Source work was withdrawn");
    }
    const exact = await reuseReceipt(tx, row, dryRun);
    if (exact) return { id, action: "reuse_receipt", reason: `Revalidate and share the scoped observation from request ${exact}` };
    const grant = await missingBankGrant(tx, thread, currentRow, context.attemptId, dryRun, teamBanks);
    if (grant) return { id, action: grant === "offered" ? "verify" : "none", reason: grant === "offered" ?
      "Offer the team permission to use the saved key on the requested bank" : "An existing conversation owns the bank permission decision" };
    const blocked = currentRow.verificationBlock?.attemptId === context.attemptId ? currentRow.verificationBlock : null;
    if (blocked && blocked.generation === await accessVerificationGeneration(tx, thread, currentRow, blocked.reason))
      return skip("Verification is waiting for the verifier or its access configuration to change");
    const resume = legacyRetry || !!blocked;
    const owner = await resolveRequestOwner(tx, companyId, thread.sourceTaskId, thread.ownerAgentId, thread);
    if (resume && !owner) {
      if (!dryRun) await blockAccessVerification(tx, thread, currentRow, context.attemptId, "verifier_unavailable");
      return skip("No active scoped verifier");
    }
    if (resume && owner && (currentRow.handoff?.ready || context.attemptOutcome === "recheck_requested")) {
      const action = { id, action: legacyRetry ? "repair_retry" as const : "verify" as const, reason: "Resume the team's access check" };
      if (dryRun) return action;
      const handoff = currentRow.handoff;
      if (thread.ownerAgentId !== owner.id) await tx.update(requestThreads).set({ ownerAgentId: owner.id }).where(eq(requestThreads.id, thread.id));
      const cycle = newId();
      await wakes.enqueue(tx, { companyId, agentId: owner.id, taskId: null, requestedBy: null, reason: "question_answered",
        detail: `access-recovery:${id}:${context.attemptId}:${cycle}`,
        payload: { accessRecoveryCycle: cycle, accessVerifications: [{ requestId: id, threadId: thread.id, attemptId: context.attemptId,
          handoffId: handoff?.id ?? context.attemptId, target: currentRow.target, service: currentRow.identity,
          connectionId: handoff?.connectionId, identityId: handoff?.identityId, connector: handoff?.connector }] } });
      await updateAccessRequest(tx, id, { verificationBlock: null });
      return action;
    }
    if (!["answered", "reply_received"].includes(context.attemptOutcome ?? "")) return skip("No owner reply awaiting verification");
    const [reply] = await tx.select({ command: requestThreadCommands, message: requestThreadMessages }).from(requestThreadCommands)
      .innerJoin(requestThreadMessages, and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadMessages.threadId, thread.id),
        eq(requestThreadMessages.deliveryKey, requestThreadCommands.deliveryKey)))
      .where(and(eq(requestThreadCommands.companyId, companyId), eq(requestThreadCommands.threadId, thread.id),
        sql`${requestThreadCommands.result}->>'attemptId' = ${context.attemptId}`, sql`${requestThreadCommands.input}->>'kind' = 'reply'`))
      .orderBy(asc(requestThreadMessages.sequence)).limit(1);
    if (!reply || reply.command.result.messageId !== reply.message.id || reply.message.sender.kind !== "user" ||
      reply.message.sender.id !== reply.command.actorUserId || (thread.recipientUserId && thread.recipientUserId !== reply.command.actorUserId)) {
      return skip("Could not bind an owner reply to this attempt");
    }
    const { command, message } = reply;
    if (command.wakeId && !resume) {
      const [wake] = await tx.select({ payload: agentWakeupRequests.payload }).from(agentWakeupRequests)
        .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.id, command.wakeId)));
      const replies = wake?.payload.requestThreadReplies;
      if (Array.isArray(replies) && replies.some(r => r?.accessRequestId === id && r?.threadId === thread.id &&
        r?.attemptId === context.attemptId)) return skip("Scoped verification already assigned");
    }
    if (!owner) return skip("No active scoped verifier");
    const identified = declaredAccessNeed(row.identity, row.target);
    const item: Item = { id, action: legacyRetry ? "repair_retry" : identified ? "verify" : "classify", reason: identified
      ? "Check the requested operation on the exact resource" : "Resolve missing identity from this conversation and authorized inventory" };
    if (!dryRun) {
      if (blocked) await updateAccessRequest(tx, id, { verificationBlock: null });
      const generation = command.wakeAttempts + 1;
      const wakeId = await deliver(tx, thread, message.id, context.attemptId, message.body, { kind: "user", id: command.actorUserId }, generation, true);
      await tx.update(requestThreadCommands).set({ wakeAttempts: generation, wakeId, nextWakeAt: new Date(Date.now() + DELIVERY_RETRY_AFTER_MS) })
        .where(and(eq(requestThreadCommands.companyId, companyId), eq(requestThreadCommands.deliveryKey, command.deliveryKey)));
    }
    return item;
  }

  return reconcileAccessRequests;
}

export async function reconcileAccessRequestsOnBoot(db: Database, reconcile: ReturnType<typeof createAccessRequestReconciler>, blockedOnly = false) {
  const counts = { inspected: 0, classify: 0, verify: 0, reuse_receipt: 0, repair_retry: 0 };
  const organizations = blockedOnly ? await db.selectDistinct({ id: accessRequests.companyId }).from(accessRequests)
    .where(and(eq(accessRequests.status, "pending"), isNotNull(accessRequests.verificationBlock))) :
    await db.select({ id: companies.id }).from(companies);
  for (const { id } of organizations) {
    let page;
    let cursor: string | null = null;
    do {
      page = await reconcile(id, blockedOnly ? { blockedOnly, cursor } : {});
      cursor = page.nextCursor;
      counts.inspected += page.items.length;
      for (const { action } of page.items) if (action !== "none") counts[action]++;
    } while (page.nextCursor);
  }
  return counts;
}
