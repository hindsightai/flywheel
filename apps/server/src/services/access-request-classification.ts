import { authorizeMutation } from "../auth/run-authority";
import { isDeepStrictEqual } from "node:util";
import { agentWakeupRequests, toolConnections, runs, type Database } from "@hindsightai/db";
import { AccessOperationId, type ClassifyAccessRequest } from "@hindsightai/shared";
import { and, eq } from "drizzle-orm";
import { ConflictError, NotFoundError } from "../errors";
import { lockCompany } from "../repos/companies";
import type { ReuseAccessReceipt } from "./access-request-shared-receipts";
import { lockAccessRequest, toAccessRequest, updateAccessRequest } from "../repos/access-requests";
import { findRequestThreadBySource, getOpenRequestAttempt, requestContextForSource } from "../repos/request-threads";
import { activeRequestOwner } from "./request-thread-authorship";

export function classifyAccessRequest(db: Database, reuse: ReuseAccessReceipt) {
  return async (companyId: string, id: string, agentId: string, runId: string | null | undefined, input: ClassifyAccessRequest) =>
    db.transaction(async tx => {
      await authorizeMutation(tx, { kind: "agent", id: agentId, runId: runId ?? undefined }, { companyId });
      await lockCompany(tx, companyId, "no key update");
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
        .where(and(eq(runs.id, runId), eq(runs.companyId, companyId), eq(runs.agentId, agentId))) : [];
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
      const oldOperation = row.target?.operation;
      const legacyDescription = oldOperation && !AccessOperationId.safeParse(oldOperation).success ? oldOperation : undefined;
      if (!AccessOperationId.safeParse(input.target.operation).success) throw new ConflictError("Identify the operation using a capability ID");
      if ((row.identity && row.identity !== input.identity) || (row.target && row.target.resourceId !== input.target.resourceId) ||
        (oldOperation && !legacyDescription && oldOperation !== input.target.operation)) throw new ConflictError("This request already identifies a different need");
      if (row.target && ((row.target.scope ?? "resource") !== (input.target.scope ?? "resource") ||
        !isDeepStrictEqual(row.target.requiredAccount ?? null, input.target.requiredAccount ?? null))) {
        throw new ConflictError("This request already identifies a different scope or required account");
      }
      if (row.target?.serviceOrigin && input.target.serviceOrigin && row.target.serviceOrigin !== input.target.serviceOrigin) {
        throw new ConflictError("This request already identifies a different service origin");
      }
      const connectionId = input.target.requiredAccount?.connectionId;
      if (connectionId) {
        const [account] = await tx.select({ id: toolConnections.id }).from(toolConnections)
          .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId)));
        if (!account) throw new NotFoundError("Connection not found");
      }
      const description = row.target?.operationDescription ?? legacyDescription;
      const target = { ...input.target, ...(row.target?.serviceOrigin && { serviceOrigin: row.target.serviceOrigin }), name: row.target?.name ?? input.target.name, ...(description && { operationDescription: description }) };
      const updated = await updateAccessRequest(tx, id, { identity: input.identity, target });
      const reused = updated && await reuse(tx, updated, false);
      const result = reused ? await lockAccessRequest(tx, companyId, id) : updated;
      return { ...toAccessRequest(result!), requestThreadId: thread.id };
    });
}
