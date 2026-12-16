import { agentWakeupRequests, browserIdentities, companySecretBindings, companySecrets, connectionGrants, toolApplications, toolConnections, requestThreads, runs, type Database, type Tx } from "@hindsightai/db";
import { connectorIdentity } from "@hindsightai/shared";
import { effectiveProfilesFor } from "./tool-profiles";
import { connectorReach } from "./connection-reach";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { DELIVERY_MAX_ATTEMPTS, DELIVERY_RETRY_AFTER_MS } from "./interactions";
import { retryOnLockConflict } from "../db/errors";
import { resolveRequestOwner } from "./request-thread-authorship";
import type { WakeService } from "./wakes";
import { lockAccessRequest, updateAccessRequest, type AccessRequestRow } from "../repos/access-requests";
import { getOpenRequestAttempt, requestContextForSource } from "../repos/request-threads";
import { findTask } from "../repos/tasks";

type Thread = typeof requestThreads.$inferSelect;

export async function currentAccessDelivery(tx: Tx, thread: Thread, attemptId: string, requestId: string) {
  const row = await lockAccessRequest(tx, thread.companyId, requestId);
  if (row?.status !== "pending" || (row.teamId && row.teamId !== thread.teamId)) return null;
  const context = await requestContextForSource(tx, thread.companyId, { kind: "access_request", id: requestId });
  if (context?.threadId !== thread.id || context.attemptId !== attemptId || context.attemptStatus !== "answered" ||
    await getOpenRequestAttempt(tx, thread.id)) return null;
  if (thread.sourceTaskId && (await findTask(tx, thread.companyId, thread.sourceTaskId))?.status === "cancelled") return null;
  return row;
}

/** Only changes that can affect access should resume a previously exhausted verifier. */
type BlockReason = NonNullable<AccessRequestRow["verificationBlock"]>["reason"];

export async function accessVerificationGeneration(tx: Tx, thread: Thread, row: AccessRequestRow, reason: BlockReason) {
  const owner = await resolveRequestOwner(tx, row.companyId, thread.sourceTaskId, thread.ownerAgentId, thread);
  const [healthyRun] = owner && reason === "verifier_unavailable" ? await tx.select({ id: runs.id }).from(runs)
    .where(and(eq(runs.companyId, row.companyId), eq(runs.agentId, owner.id), eq(runs.status, "completed")))
    .orderBy(desc(runs.finishedAt), desc(runs.id)).limit(1) : [];
  const grants = await tx.select({ id: connectionGrants.id, connection: toolConnections.id, enabled: toolConnections.enabled,
    status: toolConnections.status }).from(connectionGrants)
    .innerJoin(toolConnections, eq(toolConnections.id, connectionGrants.connectionId))
    .where(and(eq(connectionGrants.companyId, row.companyId), eq(connectionGrants.status, "active"),
      or(isNull(connectionGrants.agentId), owner ? eq(connectionGrants.agentId, owner.id) : undefined))).orderBy(connectionGrants.id);
  const profiles = owner ? await effectiveProfilesFor(tx, row.companyId, owner.id) : [];
  const reach = owner && await connectorReach(tx, row.companyId, owner.id);
  const available = await tx.select({ id: toolConnections.id, key: toolApplications.key, health: toolConnections.health,
    generation: sql<string | null>`${toolConnections.config}->>'oauthGeneration'` }).from(toolConnections)
    .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(eq(toolConnections.companyId, row.companyId), eq(toolConnections.enabled, true))).orderBy(toolConnections.id);
  const connections = available.filter(connection => reach?.reaches(connection.id,
    (connection.key === "arcade" || connection.key === "composio") && row.identity ? row.identity : connectorIdentity(connection.key)));
  const applicable = connections.map(connection => connection.id);
  const userId = row.handoff?.userId ?? thread.recipientUserId;
  const bindings = await tx.select({ id: companySecretBindings.id, updated: companySecretBindings.updatedAt,
    secret: companySecrets.id, version: companySecrets.latestVersion }).from(companySecretBindings)
    .leftJoin(companySecrets, and(eq(companySecrets.companyId, row.companyId), eq(companySecrets.key, companySecretBindings.key),
      eq(companySecrets.scope, companySecretBindings.scope),
      or(isNull(companySecrets.ownerUserId), userId ? eq(companySecrets.ownerUserId, userId) : undefined)))
    .where(and(eq(companySecretBindings.companyId, row.companyId), or(
      owner ? and(eq(companySecretBindings.targetType, "agent"), eq(companySecretBindings.targetId, owner.id)) : undefined,
      and(eq(companySecretBindings.targetType, "tool_connection"), inArray(companySecretBindings.targetId, applicable)))))
    .orderBy(companySecretBindings.id, companySecrets.id);
  const loginId = row.handoff?.identityId ?? row.target?.requiredAccount?.identityId ?? row.identityId;
  const [login] = loginId ? await tx.select({ status: browserIdentities.status, saved: browserIdentities.lastSavedAt }).from(browserIdentities)
    .where(and(eq(browserIdentities.companyId, row.companyId), eq(browserIdentities.id, loginId))) : [];
  return createHash("sha256").update(JSON.stringify([process.env.FLYWHEEL_VERSION ?? "development", owner?.id, healthyRun?.id, grants, profiles, connections, bindings,
    login, row.identity, row.target, row.handoff])).digest("hex");
}

export async function blockAccessVerification(tx: Tx, thread: Thread, row: AccessRequestRow, attemptId: string,
  reason: BlockReason, ownerGrantAttemptId?: string) {
  await updateAccessRequest(tx, row.id, { verificationBlock: { attemptId, reason,
    generation: await accessVerificationGeneration(tx, thread, row, reason), ...(ownerGrantAttemptId && { ownerGrantAttemptId }) } });
}

/** Sign-in and explicit rechecks do not have a user reply command. The original wake owns their retry generation. */
export async function recoverStandaloneAccessChecks(db: Database, wakes: Pick<WakeService, "enqueue">, now: Date) {
  const into = alias(agentWakeupRequests, "access_delivery_into");
  const status = sql`coalesce(${into.status}, ${agentWakeupRequests.status})`;
  const cutoff = new Date(now.getTime() - DELIVERY_RETRY_AFTER_MS);
  return retryOnLockConflict(() => db.transaction(async tx => {
    const due = tx.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests)
      .leftJoin(into, and(eq(into.companyId, agentWakeupRequests.companyId), eq(into.id, agentWakeupRequests.coalescedIntoId)))
      .leftJoin(runs, and(eq(runs.companyId, agentWakeupRequests.companyId), sql`${runs.id} = coalesce(${into.runId}, ${agentWakeupRequests.runId})`))
      .where(and(eq(agentWakeupRequests.reason, "question_answered"), lte(agentWakeupRequests.createdAt, cutoff),
        sql`jsonb_typeof(${agentWakeupRequests.payload}->'accessVerifications') = 'array'`,
        sql`${agentWakeupRequests.payload}->'accessRetryHandled' is null`,
        sql`(${agentWakeupRequests.idempotencyKey} like '%:access-dispatch:%' or ${agentWakeupRequests.idempotencyKey} like '%:access-request:%'
          or ${agentWakeupRequests.idempotencyKey} like '%:access-recovery:%' or ${agentWakeupRequests.idempotencyKey} like '%:access-retry:%')`,
        sql`(${status} = 'refused' or (${status} in ('claimed','done') and ${runs.status} in ('failed','cancelled','completed'))
          or (${status} = 'done' and ${runs.id} is null))`))
      .orderBy(asc(agentWakeupRequests.createdAt), asc(agentWakeupRequests.id)).limit(40);
    const deliveries = await tx.select().from(agentWakeupRequests).where(and(inArray(agentWakeupRequests.id, due),
      sql`${agentWakeupRequests.payload}->'accessRetryHandled' is null`)).orderBy(asc(agentWakeupRequests.id)).for("update", { skipLocked: true });
    for (const wake of deliveries) {
      const checks = wake.payload.accessVerifications;
      if (Array.isArray(checks)) for (const check of checks) {
        if (typeof check?.threadId !== "string" || typeof check.requestId !== "string" || typeof check.handoffId !== "string") continue;
        const [thread] = await tx.select().from(requestThreads).where(and(eq(requestThreads.companyId, wake.companyId), eq(requestThreads.id, check.threadId)));
        if (!thread) continue;
        const context = await requestContextForSource(tx, wake.companyId, { kind: "access_request", id: check.requestId });
        if (!context) continue;
        const row = await currentAccessDelivery(tx, thread, context.attemptId, check.requestId);
        if (!row || (row.handoff ? !row.handoff.ready || row.handoff.id !== check.handoffId || row.handoff.attemptId !== context.attemptId
          : context.attemptId !== check.handoffId)) continue;
        const generation = typeof wake.payload.accessRetryAttempt === "number" ? wake.payload.accessRetryAttempt : 1;
        const owner = await resolveRequestOwner(tx, wake.companyId, thread.sourceTaskId, thread.ownerAgentId, thread);
        if (!owner || (owner.id === wake.agentId && generation >= DELIVERY_MAX_ATTEMPTS)) {
          const runId = wake.coalescedIntoId ? (await tx.select({ id: agentWakeupRequests.runId }).from(agentWakeupRequests)
            .where(and(eq(agentWakeupRequests.companyId, wake.companyId), eq(agentWakeupRequests.id, wake.coalescedIntoId))))[0]?.id : wake.runId;
          const [finished] = owner && runId ? await tx.select({ status: runs.status }).from(runs)
            .where(and(eq(runs.companyId, wake.companyId), eq(runs.id, runId))) : [];
          await blockAccessVerification(tx, thread, row, context.attemptId, finished?.status === "completed" ? "check_incomplete" : "verifier_unavailable");
          continue;
        }
        if (thread.ownerAgentId !== owner.id) await tx.update(requestThreads).set({ ownerAgentId: owner.id }).where(eq(requestThreads.id, thread.id));
        const nextGeneration = owner.id === wake.agentId ? generation + 1 : 1;
        const cycle = typeof wake.payload.accessRecoveryCycle === "string" ? wake.payload.accessRecoveryCycle : null;
        await wakes.enqueue(tx, { companyId: wake.companyId, agentId: owner.id, taskId: null,
          reason: "question_answered", requestedBy: null, detail: `access-retry:${row.id}:${check.handoffId}:${nextGeneration}${cycle ? ":" + cycle : ""}`,
          payload: { ...(cycle && { accessRecoveryCycle: cycle }), accessRequestId: row.id, requestThread: context, accessVerifications: [check], accessRetryAttempt: nextGeneration } });
      }
      await tx.update(agentWakeupRequests).set({ payload: { ...wake.payload, accessRetryHandled: true } }).where(eq(agentWakeupRequests.id, wake.id));
    }
  }));
}
