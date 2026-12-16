import { and, eq, inArray } from "drizzle-orm";
import { accessRequests, agentWakeupRequests, runs, type Database } from "@hindsight-os/db";
import type { AccessRequestVerification } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";

export interface AssignedRead {
  companyId: string;
  agentId: string;
  runId: string;
  invocationId: string;
  resourceId: string;
}

type Verify = (companyId: string, requestId: string, agentId: string, taskId: null, input: AccessRequestVerification, runId: string) => Promise<unknown>;

export async function assignedAccessChecks(db: Database, read: Pick<AssignedRead, "companyId" | "agentId" | "runId">) {
  const checks = new Map<string, { threadId: string; handoffId: string }>();
  const [wake] = await db.select({ payload: agentWakeupRequests.payload }).from(runs)
    .innerJoin(agentWakeupRequests, eq(runs.wakeId, agentWakeupRequests.id))
    .where(and(eq(runs.companyId, read.companyId), eq(runs.id, read.runId), eq(runs.agentId, read.agentId), eq(runs.status, "running"),
      eq(agentWakeupRequests.companyId, read.companyId), eq(agentWakeupRequests.agentId, read.agentId),
      eq(agentWakeupRequests.reason, "question_answered")));
  if (!wake) return checks;
  const { requestThreadReplies, accessVerifications } = wake.payload;
  if (Array.isArray(requestThreadReplies)) for (const reply of requestThreadReplies) {
    if (typeof reply?.accessRequestId === "string" && typeof reply.attemptId === "string" && typeof reply.threadId === "string") checks.set(reply.accessRequestId, { threadId: reply.threadId, handoffId: reply.attemptId });
  }
  if (Array.isArray(accessVerifications)) for (const check of accessVerifications) {
    if (typeof check?.requestId === "string" && typeof check.handoffId === "string" && typeof check.threadId === "string") checks.set(check.requestId, { threadId: check.threadId, handoffId: check.handoffId });
  }
  return checks;
}

/** Consume a receipt only for checks explicitly assigned to this wake. verify rechecks the thread,
 * handoff, receipt provenance, permissions and requested capability under the company lock. */
export async function settleAssignedAccessRead(db: Database, read: AssignedRead, verify: Verify) {
  const checks = await assignedAccessChecks(db, read);
  if (checks.size === 0) return;
  const requests = await db.select({ id: accessRequests.id, target: accessRequests.target }).from(accessRequests)
    .where(and(eq(accessRequests.companyId, read.companyId), eq(accessRequests.status, "pending"), inArray(accessRequests.id, [...checks.keys()])));
  for (const { id: requestId, target } of requests) {
    if (target?.operation !== "read" || target.resourceId !== read.resourceId) continue;
    const { handoffId } = checks.get(requestId)!;
    try {
      await verify(read.companyId, requestId, read.agentId, null, {
        status: "verified", operation: "read", observed: read.resourceId, handoffId,
        observationRef: read.invocationId, evidence: "The assigned verifier read the resource.",
      }, read.runId);
    } catch (error) {
      // An unrelated or stale receipt leaves the assignment pending.
      if (!(error instanceof ConflictError || error instanceof NotFoundError || error instanceof ValidationError)) throw error;
    }
  }
}
