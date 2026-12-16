import { accessRequests, agentWakeupRequests, companies, requestThreadCommands, requestThreadMessages, tasks, type requestThreads, type Database, type Tx } from "@hindsight-os/db";
import { declaredAccessNeed } from "@hindsight-os/shared";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import type { ReuseAccessReceipt } from "./access-request-shared-receipts";
import { lockAccessRequest } from "../repos/access-requests";
import { findRequestThreadBySource, requestContextForSource, getOpenRequestAttempt } from "../repos/request-threads";
import { DELIVERY_RETRY_AFTER_MS } from "./interactions";
import { resolveRequestOwner } from "./request-thread-authorship";

type Options = { dryRun?: boolean; cursor?: string | null; limit?: number };
type Item = { id: string; reason: string; action: "none" | "classify" | "verify" | "reuse_receipt" };
type Deliver = (tx: Tx, thread: typeof requestThreads.$inferSelect, messageId: string, attemptId: string,
  body: string, by: { kind: "user"; id: string }, generation: number, fallback: boolean) => Promise<string | null>;

export function createAccessRequestReconciler(db: Database, deliver: Deliver, reuseReceipt: ReuseAccessReceipt) {
  async function reconcileAccessRequests(companyId: string, options: Options = {}) {
    const limit = options.limit ?? 50;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError("Batch size must be between 1 and 500");
    return retryOnLockConflict(() => db.transaction(async tx => {
      const where = eq(companies.id, companyId);
      const settings = tx.select({ cursor: sql<string | null>`${companies.settings}->>'accessRequestRepairCursor'` }).from(companies).where(where);
      const [saved] = options.dryRun ? await settings : await settings.for("no key update");
      const cursor = options.cursor === undefined ? (options.dryRun ? null : saved?.cursor) : options.cursor;
      const candidates = await tx.select({ id: accessRequests.id }).from(accessRequests)
        .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.status, "pending"), cursor ? gt(accessRequests.id, cursor) : undefined))
        .orderBy(asc(accessRequests.id)).limit(limit + 1);
      const items: Item[] = [];
      for (const { id } of candidates.slice(0, limit)) {
        items.push(await inspect(tx, companyId, id, !!options.dryRun));
      }
      const nextCursor = candidates.length > limit ? items.at(-1)!.id : null;
      if (!options.dryRun && saved && saved.cursor !== nextCursor) {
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
    const context = await requestContextForSource(tx, companyId, source);
    if (context?.attemptStatus !== "answered" || !["answered", "reply_received"].includes(context.attemptOutcome ?? "")) {
      return skip("No answered access attempt awaiting verification");
    }
    const thread = await findRequestThreadBySource(tx, companyId, source);
    if (!thread || thread.id !== context.threadId || await getOpenRequestAttempt(tx, thread.id)) return skip("Conversation changed");
    if (row.teamId && thread.teamId !== row.teamId) return skip("Team scope changed");
    if (thread.sourceTaskId) {
      const [task] = await tx.select({ status: tasks.status }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, thread.sourceTaskId)));
      if (!task || task.status === "cancelled") return skip("Source work was withdrawn");
    }
    const exact = await reuseReceipt(tx, row, dryRun);
    if (exact) return { id, action: "reuse_receipt", reason: `Revalidate and share the scoped observation from request ${exact}` };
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
    if (command.wakeId) {
      const [wake] = await tx.select({ payload: agentWakeupRequests.payload }).from(agentWakeupRequests)
        .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.id, command.wakeId)));
      const replies = wake?.payload.requestThreadReplies;
      if (Array.isArray(replies) && replies.some(r => r?.accessRequestId === id && r?.threadId === thread.id &&
        r?.attemptId === context.attemptId)) return skip("Scoped verification already assigned");
    }
    if (!await resolveRequestOwner(tx, companyId, thread.sourceTaskId, thread.ownerAgentId, thread)) return skip("No active scoped verifier");
    const identified = declaredAccessNeed(row.identity, row.target);
    const item: Item = { id, action: identified ? "verify" : "classify", reason: identified
      ? "Check the requested operation on the exact resource" : "Resolve missing identity from this conversation and authorized inventory" };
    if (!dryRun) {
      const generation = command.wakeAttempts + 1;
      const wakeId = await deliver(tx, thread, message.id, context.attemptId, message.body, { kind: "user", id: command.actorUserId }, generation, true);
      await tx.update(requestThreadCommands).set({ wakeAttempts: generation, wakeId, nextWakeAt: new Date(Date.now() + DELIVERY_RETRY_AFTER_MS) })
        .where(and(eq(requestThreadCommands.companyId, companyId), eq(requestThreadCommands.deliveryKey, command.deliveryKey)));
    }
    return item;
  }

  return reconcileAccessRequests;
}

export async function reconcileAccessRequestsOnBoot(db: Database, reconcile: ReturnType<typeof createAccessRequestReconciler>) {
  const counts = { inspected: 0, classify: 0, verify: 0, reuse_receipt: 0 };
  for (const { id } of await db.select({ id: companies.id }).from(companies)) {
    let page;
    do {
      page = await reconcile(id);
      counts.inspected += page.items.length;
      for (const { action } of page.items) if (action !== "none") counts[action]++;
    } while (page.nextCursor);
  }
  return counts;
}
