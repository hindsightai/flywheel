import { agentWakeupRequests, runs, type Database } from "@hindsight-os/db";
import type { ClassifyAccessRequest } from "@hindsight-os/shared";
import { and, eq } from "drizzle-orm";
import { ConflictError, NotFoundError } from "../errors";
import { lockAccessRequest, toAccessRequest, updateAccessRequest } from "../repos/access-requests";
import { findRequestThreadBySource, getOpenRequestAttempt, requestContextForSource } from "../repos/request-threads";
import { activeRequestOwner } from "./request-thread-authorship";

export function classifyAccessRequest(db: Database) {
  return async (companyId: string, id: string, agentId: string, runId: string | null | undefined, input: ClassifyAccessRequest) =>
    db.transaction(async tx => {
      const source = { kind: "access_request", id };
      const row = await lockAccessRequest(tx, companyId, id);
      const thread = await findRequestThreadBySource(tx, companyId, source);
      const owner = await activeRequestOwner(tx, companyId, agentId);
      if (!row || !thread || !owner || thread.ownerAgentId !== owner.id ||
        (thread.teamId && thread.teamId !== owner.teamId) || (row.teamId && row.teamId !== owner.teamId)) {
        throw new NotFoundError("Access assignment unavailable");
      }
      const [wake] = runId ? await tx.select({ payload: agentWakeupRequests.payload }).from(runs)
        .innerJoin(agentWakeupRequests, and(eq(agentWakeupRequests.id, runs.wakeId), eq(agentWakeupRequests.companyId, companyId),
          eq(agentWakeupRequests.agentId, agentId), eq(agentWakeupRequests.reason, "question_answered")))
        .where(and(eq(runs.id, runId), eq(runs.companyId, companyId), eq(runs.agentId, agentId), eq(runs.status, "running"))) : [];
      const replies = wake?.payload.requestThreadReplies;
      const checks = wake?.payload.accessVerifications;
      if (!(Array.isArray(replies) && replies.some(r => r?.accessRequestId === id && r?.threadId === thread.id && r?.attemptId === input.attemptId)) &&
        !(Array.isArray(checks) && checks.some(r => r?.requestId === id && r?.threadId === thread.id &&
          (row.handoff ? row.handoff.ready && row.handoff.attemptId === input.attemptId && r?.handoffId === row.handoff.id
            : r?.handoffId === input.attemptId && r?.attemptId === input.attemptId)))) {
        throw new NotFoundError("Access assignment unavailable");
      }
      const context = await requestContextForSource(tx, companyId, source);
      if (row.status !== "pending" || context?.threadId !== thread.id || context.attemptId !== input.attemptId ||
        context.attemptStatus !== "answered" || await getOpenRequestAttempt(tx, thread.id)) throw new ConflictError("Request changed");
      if ((row.identity && row.identity !== input.identity) || (row.target && row.target.resourceId !== input.target.resourceId) ||
        (row.target?.operation && row.target.operation !== input.target.operation)) throw new ConflictError("This request already identifies a different need");
      const target = { ...input.target, name: row.target?.name ?? input.target.name };
      const updated = await updateAccessRequest(tx, id, { identity: input.identity, target });
      return { ...toAccessRequest(updated!), requestThreadId: thread.id };
    });
}
