import { bankSetupHints } from "./bank-setup-hints";
import { accessRequests, requestThreadAttempts, tasks, toolCallEvents, toolInvocations, type Tx } from "@hindsight-os/db";
import { and, asc, eq, gte, isNull, ne, sql } from "drizzle-orm";
import { lockAccessRequest, type AccessRequestRow } from "../repos/access-requests";
import { findRequestThreadBySource, getOpenRequestAttempt, requestContextForSource } from "../repos/request-threads";
import { findCompanyById } from "../repos/companies";
import type { TeamMemoryAccess } from "./access-team-memory";
import { activeRequestOwner } from "./request-thread-authorship";
import type { ToolInvocationsService } from "./tool-invocations";

function sameNeed(row: AccessRequestRow, status: "connected" | "pending") {
  return and(eq(accessRequests.companyId, row.companyId), eq(accessRequests.status, status), ne(accessRequests.id, row.id),
    eq(accessRequests.identity, row.identity!), row.teamId ? eq(accessRequests.teamId, row.teamId) : isNull(accessRequests.teamId),
    row.businessFunctionId ? eq(accessRequests.businessFunctionId, row.businessFunctionId) : isNull(accessRequests.businessFunctionId),
    sql`coalesce(${accessRequests.target}->>'scope', 'resource') = ${row.target!.scope ?? "resource"}`,
    sql`(${accessRequests.target}->'requiredAccount') is not distinct from ${row.target!.requiredAccount ? JSON.stringify(row.target!.requiredAccount) : null}::jsonb`,
    row.target!.scope === "account" ? undefined : sql`${accessRequests.target}->>'resourceId' = ${row.target!.resourceId}`, sql`${accessRequests.target}->>'operation' = ${row.target!.operation}`);
}

export type ReuseAccessReceipt = (tx: Tx, pending: AccessRequestRow, dryRun: boolean) => Promise<string | null>;

/** Only a verifier-generated receipt may stand for another request. Recheck the recipient's own grant on apply. */
export function createAccessReceiptReuse(
  deps: TeamMemoryAccess & { toolInvocations: Pick<ToolInvocationsService, "canUseObservation"> },
  accountStillAuthorized: (tx: Tx, match: AccessRequestRow, pending: AccessRequestRow, browserRead: boolean) => Promise<boolean>,
  apply: (tx: Tx, row: AccessRequestRow, check: NonNullable<AccessRequestRow["lastCheck"]>, agentId: string,
    threadId: string, attemptId: string, sourceId: string) => Promise<void>,
) {
  const reuse: ReuseAccessReceipt = async (tx, pending, dryRun) => {
    if (pending.status !== "pending" || !pending.identity || !pending.target?.operation || pending.handoff) return null;
    const candidates = await tx.select().from(accessRequests).where(and(sameNeed(pending, "connected"),
      sql`${accessRequests.lastCheck}->>'observationRef' is not null`)).orderBy(asc(accessRequests.id));
    if (!candidates.length) return null;
    const source = { kind: "access_request", id: pending.id };
    const context = await requestContextForSource(tx, pending.companyId, source);
    const thread = await findRequestThreadBySource(tx, pending.companyId, source);
    if (!context || !thread || context.threadId !== thread.id || !thread.ownerAgentId || context.attemptStatus !== "answered" ||
      !["answered", "reply_received"].includes(context.attemptOutcome ?? "") || await getOpenRequestAttempt(tx, thread.id)) return null;
    const agent = await activeRequestOwner(tx, pending.companyId, thread.ownerAgentId);
    if (!agent || (thread.teamId && thread.teamId !== agent.teamId)) return null;
    if (thread.sourceTaskId) {
      const [task] = await tx.select({ status: tasks.status }).from(tasks).where(and(eq(tasks.companyId, pending.companyId), eq(tasks.id, thread.sourceTaskId)));
      if (!task || task.status === "cancelled") return null;
    }
    const [attempt] = await tx.select({ closedAt: requestThreadAttempts.closedAt }).from(requestThreadAttempts)
      .where(eq(requestThreadAttempts.id, context.attemptId));
    if (!attempt?.closedAt) return null;
    const supplied = pending.identity === "hindsight" ? await bankSetupHints(tx, pending.companyId, thread.id, pending.target.resourceId) : undefined;
    const expectedOrigin = supplied?.endpoint ?? pending.target.serviceOrigin;
    for (const match of candidates) {
      const check = match.lastCheck;
      const required = pending.target.requiredAccount;
      if ((expectedOrigin && check?.serviceOrigin !== expectedOrigin) || check?.status !== "verified" || !check.observationRef || check.service !== pending.identity ||
        (check.scope ?? "resource") !== (pending.target.scope ?? "resource") ||
        (pending.target.scope !== "account" && check.observed !== pending.target.resourceId) || check.operation !== pending.target.operation ||
        (required?.connectionId && required.connectionId !== check.connectionId) || (required?.accountId && required.accountId !== check.accountId) ||
        (required?.identityId && required.identityId !== check.identityId)) continue;
      const original = await findRequestThreadBySource(tx, pending.companyId, { kind: "access_request", id: match.id });
      if (!original || original.recipientUserId !== thread.recipientUserId || original.teamId !== thread.teamId ||
        original.ownerAgentId !== agent.id || original.readCapability !== thread.readCapability) continue;
      const [read] = await tx.select({ id: toolInvocations.id, toolName: toolInvocations.toolName }).from(toolInvocations).where(and(eq(toolInvocations.companyId, pending.companyId),
        eq(toolInvocations.id, check.observationRef), eq(toolInvocations.agentId, agent.id), eq(toolInvocations.status, "succeeded"),
        check.connectionId ? eq(toolInvocations.connectionId, check.connectionId) : isNull(toolInvocations.connectionId), gte(toolInvocations.startedAt, attempt.closedAt)));
      if (!read) continue;
      if (check.connectionId) {
        const browserRead = !!check.identityId && read.toolName.endsWith("__browser_read");
        if (!await accountStillAuthorized(tx, match, pending, browserRead)) continue;
        if (!await deps.toolInvocations.canUseObservation({ companyId: pending.companyId, agentId: agent.id, taskId: thread.sourceTaskId,
          runId: null, invocationId: read.id, verifiedProviderAccount: !!match.handoff?.connector?.accountId, unboundService: match.handoff || browserRead ? null : pending.identity })) continue;
      } else {
        if (read.toolName !== "team_memory.recall" || check.accountId || check.identityId || !agent.teamId || (pending.teamId && pending.teamId !== agent.teamId) || check.service !== "hindsight" || check.operation !== "read" ||
          await deps.trust.sourceTrustFor(tx, pending.companyId, agent.id, null)) continue;
        const [event] = await tx.select({ data: toolCallEvents.data }).from(toolCallEvents).where(and(
          eq(toolCallEvents.companyId, pending.companyId), eq(toolCallEvents.invocationId, read.id), eq(toolCallEvents.kind, "upstream_finished")));
        const company = await findCompanyById(tx, pending.companyId);
        const bank = company && await deps.teamBanks.existing(company, agent.teamId);
        if (!bank || !event || event.data.teamId !== agent.teamId || event.data.providerFingerprint !== bank.providerFingerprint ||
          bank.bankId !== pending.target.resourceId) continue;
      }
      if (dryRun) return match.id;
      await apply(tx, pending, check, agent.id, thread.id, context.attemptId, match.id);
      return match.id;
    }
    return null;
  };

  async function share(tx: Tx, verified: AccessRequestRow) {
    if (!verified.identity || !verified.target?.operation || !verified.lastCheck?.observationRef) return;
    const others = await tx.select({ id: accessRequests.id }).from(accessRequests).where(sameNeed(verified, "pending")).orderBy(asc(accessRequests.id));
    for (const { id } of others) {
      const row = await lockAccessRequest(tx, verified.companyId, id);
      if (row) await reuse(tx, row, false);
    }
  }
  return { reuse, share };
}
