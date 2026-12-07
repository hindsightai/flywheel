import { accessRequests, agents, agentWakeupRequests, browserCapacityWaits as waits, browserIdentities, browserSessions, browserSettings, newId, runs, taskActivity, taskBlockers, toolCatalogEntries, toolConnections, toolInvocations, type Database, type Executor } from "@hindsight-os/db";
import { decideToolAccess, NEEDS_YOU_CODES } from "@hindsight-os/shared";
import { and, asc, desc, eq, gt, inArray, isNotNull, like, ne, or, sql } from "drizzle-orm";
import { browserScopeOfCaller, loginInScope, resolveBrowserProfile } from "../repos/browser-scope";
import { lockCompany, settingsOf } from "../repos/companies";
import { agentWaitsOnPerson } from "../repos/interactions";
import { scopeOfCall } from "../repos/function-of-task";
import { listEnabledPolicyInputs } from "../repos/tool-policies";
import { effectiveProfilesFor } from "./tool-profiles";
import { grantedClaims } from "./trust";
import { offTools } from "./tool-permissions";
import { finalStageWaits } from "../repos/final-stage-waits";
import { publicationWaitsOf } from "../repos/publication-waits";
import { mergeMarks } from "../repos/runs";
import { findOpenBlocker, type BlockerRow } from "../repos/task-blockers";
import { findPendingForTask as pendingToolApproval } from "../repos/tool-action-requests";
import { lockTask } from "../repos/tasks";
import { clearTaskBlockersWithin, createBlockerService } from "./blockers";
import { probeBrowserProfiles } from "./browser-processes";
import { refusalOfCall } from "./connection-reach";
import type { WakeService } from "./wakes";

type Wait = typeof waits.$inferSelect;
type WaitInput = Pick<Wait, "companyId" | "taskId" | "agentId" | "runId" | "profileId" | "connectionId" | "scope" | "identityId">;
type Queue = Pick<WakeService, "enqueue">;
const CAPACITY_MESSAGE = "Waiting for a browser. The team will retry automatically.";

export class BrowserCapacityWait extends Error {
  constructor(readonly waitId: string) { super(CAPACITY_MESSAGE); }
}

/** Called under the same company lock as browser admission. */
export async function reservedBrowserProfiles(tx: Executor, companyId: string, now = new Date()): Promise<Set<string>> {
  const rows = await tx.selectDistinct({ id: waits.profileId }).from(waits).where(and(eq(waits.companyId, companyId), gt(waits.reservedUntil, now)));
  return new Set(rows.map(row => row.id));
}

/** Once the task's original run has obtained its browser, its standalone retry has no work left.
 * A wake that also carries another event stays in the queue. */
async function retireUnusedWake(tx: Executor, wait: Wait) {
  const key = `continuation:${wait.agentId}:${wait.taskId}:browser-capacity:${wait.id}`;
  await tx.update(agentWakeupRequests).set({ status: "done", resolvedAt: new Date() }).where(and(
    eq(agentWakeupRequests.companyId, wait.companyId), eq(agentWakeupRequests.taskId, wait.taskId),
    or(eq(agentWakeupRequests.idempotencyKey, key), like(agentWakeupRequests.idempotencyKey, `${key}@%`)),
    eq(agentWakeupRequests.coalescedCount, 0), inArray(agentWakeupRequests.status, ["pending", "deferred"])));
}

export async function consumeBrowserWait(tx: Executor, companyId: string, taskId: string, profileId: string, runId?: string | null) {
  const [removed] = await tx.delete(waits).where(and(eq(waits.companyId, companyId), eq(waits.taskId, taskId), eq(waits.profileId, profileId))).returning();
  if (!removed) return;
  await retireUnusedWake(tx, removed);
  const task = await lockTask(tx, companyId, taskId);
  if (task?.blockedReasonCode === "browser_capacity" && task.blockedReasonParams?.waitId === removed.id) await clearTaskBlockersWithin(tx, { companyId, taskId, resolvedBy: "wake_admitted" });
  if (runId === removed.runId) await tx.update(runs).set({ marks: sql`${runs.marks} - 'browserCapacityWaitId'` }).where(and(eq(runs.id, runId), eq(runs.status, "running"), sql`${runs.marks}->>'browserCapacityWaitId' = ${removed.id}`));
}

export async function registerBrowserWait(db: Database, input: WaitInput): Promise<string> {
  return db.transaction(async tx => {
    await lockCompany(tx, input.companyId, "no key update");
    const task = await lockTask(tx, input.companyId, input.taskId);
    if (!task || task.status === "done" || task.status === "cancelled") throw new Error("The task closed before its browser could start.");
    const [prior] = await tx.select().from(waits).where(and(eq(waits.taskId, task.id), eq(waits.profileId, input.profileId)));
    // A delivered wake that encountered capacity again starts a new wait with its own idempotency key.
    const retry = prior?.reservedUntil && (prior.runId !== input.runId || prior.reservedUntil <= new Date());
    if (retry) await tx.delete(waits).where(eq(waits.id, prior.id));
    const id = prior && !retry ? prior.id : newId();
    if (!prior || retry) await tx.insert(waits).values({ ...input, id });
    await mergeMarks(tx, input.runId, { browserCapacityWaitId: id });
    const replaceable = !task.blockedReasonCode || ["browser_capacity", "deferred", "coalesced", "completed_without_progress"].includes(task.blockedReasonCode);
    if (replaceable && !await humanHold(tx, input.companyId, task.id)) {
      await createBlockerService({ db }).block(tx, { ...input, cause: "browser_capacity", params: { waitId: id } });
    }
    return id;
  });
}

async function stillAuthorized(tx: Executor, w: Wait) {
  const { companyId, connectionId, agentId, identityId } = w;
  const [entry] = await tx.select({ id: toolCatalogEntries.id, riskLevel: toolCatalogEntries.riskLevel, versionHash: toolCatalogEntries.versionHash }).from(toolCatalogEntries)
    .innerJoin(toolConnections, eq(toolConnections.id, toolCatalogEntries.connectionId))
    .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId), eq(toolConnections.enabled, true),
      eq(toolCatalogEntries.toolName, "browser_start"), eq(toolCatalogEntries.status, "active")));
  if (!entry || await browserScopeOfCaller(tx, companyId, w) !== w.scope) return false;
  const [agent] = await tx.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
  if (!agent || agent.status === "retired" || !(await grantedClaims(tx, companyId, agent)).includes("tools:use")) return false;
  const decision = decideToolAccess({
    entry: { ...entry, connectionId, applicationKey: "hindsight_browser", toolName: "browser_start", status: "active" },
    agent: { id: agentId, preset: agent.permissions.preset, boundary: agent.permissions.boundary },
    profiles: await effectiveProfilesFor(tx, companyId, agentId), policies: await listEnabledPolicyInputs(tx, companyId), counters: {}, now: new Date(),
  });
  if (decision.decision === "deny") return false;
  if (await refusalOfCall(tx, companyId, agentId, { connectionId, applicationKey: "hindsight_browser", toolName: "browser_start" })) return false;
  const call = await scopeOfCall(tx, companyId, w);
  if ((await offTools(tx, { companyId, functionIds: call.functionIds, tools: [{ connectionId, toolName: "browser_start" }] })).size) return false;
  if (!identityId) return (await resolveBrowserProfile(tx, companyId, connectionId, null, w.scope)).profileId === w.profileId;
  const [identity] = await tx.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.connectionId, connectionId), eq(browserIdentities.id, identityId)));
  const [settings] = await tx.select().from(browserSettings).where(and(eq(browserSettings.companyId, companyId), eq(browserSettings.connectionId, connectionId)));
  return !!identity && loginInScope(identity, w.scope) && !!settings?.allowedProfileIds.includes(identityId) && (await resolveBrowserProfile(tx, companyId, connectionId, identity, w.scope)).profileId === w.profileId;
}

async function humanHold(tx: Executor, companyId: string, taskId: string) {
  if (await agentWaitsOnPerson(tx, companyId, taskId) || await pendingToolApproval(tx, companyId, taskId)) return true;
  const sourceRuns = tx.select({ id: runs.id }).from(runs).where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId)));
  const [access] = await tx.select({ id: accessRequests.id }).from(accessRequests).where(and(eq(accessRequests.companyId, companyId), or(eq(accessRequests.taskId, taskId), inArray(accessRequests.sourceRunId, sourceRuns)), eq(accessRequests.status, "pending"))).limit(1);
  return !!access;
}

async function recoveryWakeState(tx: Executor, w: Wait): Promise<"queued" | "delivered" | "missing"> {
  const receipts = await tx.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, w.companyId),
    eq(agentWakeupRequests.taskId, w.taskId), sql`${agentWakeupRequests.payload}->>'browserCapacityWaitId' = ${w.id}`));
  if (!receipts.length) return "missing";
  const destinations = receipts.flatMap(row => row.coalescedIntoId ? [row.coalescedIntoId] : []);
  const wakes = destinations.length ? [...receipts, ...await tx.select().from(agentWakeupRequests).where(inArray(agentWakeupRequests.id, destinations))] : receipts;
  if (wakes.some(row => row.status === "pending" || row.status === "deferred")) return "queued";
  const runIds = wakes.flatMap(row => row.runId ? [row.runId] : []);
  if (runIds.length) {
    const [active] = await tx.select({ id: runs.id }).from(runs).where(and(inArray(runs.id, runIds), inArray(runs.status, ["queued", "running", "scheduled_retry"]))).limit(1);
    if (active) return "queued";
  }
  return "delivered";
}

/** Re-read capacity after a release. The company lock serializes this choice with starts on every worker. */
export async function wakeBrowserWaiters(db: Database, queue: Queue, companyId?: string, now = new Date()) {
  const companies = await db.selectDistinct({ id: waits.companyId }).from(waits).where(companyId ? eq(waits.companyId, companyId) : undefined);
  for (const { id } of companies) await db.transaction(async tx => {
    const company = await lockCompany(tx, id, "no key update");
    if (!company) return;
    const rows = await tx.select().from(waits).where(eq(waits.companyId, id)).orderBy(asc(waits.createdAt), asc(waits.id));
    const live = await tx.selectDistinct({ status: browserSessions.status, profile: sql<string>`coalesce(${browserSessions.processProfileId}, ${browserSessions.id}::text)` }).from(browserSessions)
      .where(and(eq(browserSessions.companyId, id), eq(browserSessions.provider, "self_hosted"), inArray(browserSessions.status, ["starting", "running", "idle", "stopping"])));
    const profiles = new Set(live.map(s => s.profile));
    const attaching = new Set(live.filter(row => row.status === "starting" || row.status === "stopping").map(row => row.profile));
    const probes = await probeBrowserProfiles(tx, id);
    const occupied = new Set([...profiles, ...probes, ...await reservedBrowserProfiles(tx, id, now)]);
    const { maxOpen } = settingsOf(company).browsers;
    const blockers = createBlockerService({ db });
    for (const w of rows) {
      const task = await lockTask(tx, id, w.taskId);
      const expired = w.reservedUntil && w.reservedUntil <= now;
      if (!task || ["done", "cancelled"].includes(task.status) || task.assigneeKind !== "agent" || task.assigneeId !== w.agentId || !await stillAuthorized(tx, w)) {
        await tx.delete(waits).where(eq(waits.id, w.id));
        await retireUnusedWake(tx, w);
        if (task?.blockedReasonCode === "browser_capacity" && task.blockedReasonParams?.waitId === w.id) await blockers.clear(tx, { companyId: id, taskId: task.id, resolvedBy: "superseded" });
        continue;
      }
      if (expired) {
        const state = await recoveryWakeState(tx, w);
        // The pending wake lives past its process reservation. A missing wake gets its original place back.
        if (state === "queued") continue;
        if (state === "delivered") {
          await tx.delete(waits).where(eq(waits.id, w.id));
          continue;
        }
        await tx.update(waits).set({ reservedUntil: null }).where(eq(waits.id, w.id));
      }
      if (attaching.has(w.profileId) || (probes.has(w.profileId) && !profiles.has(w.profileId))) continue;
      if ((w.reservedUntil && !expired) || !maxOpen || (!occupied.has(w.profileId) && occupied.size >= maxOpen)) continue;
      if (task.waitsForStage || (task.blockedReasonCode && !["browser_capacity", "deferred", "coalesced"].includes(task.blockedReasonCode)) || await humanHold(tx, id, w.taskId)) continue;
      const [agent] = await tx.select().from(agents).where(and(eq(agents.companyId, id), eq(agents.id, w.agentId)));
      if (agent?.status !== "active" || agent.pausedAt || agent.lastError || !agent.heartbeat.wakeOnDemand) continue;
      // A previously booked action keeps both its time and its instructions.
      const [scheduled] = await tx.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests)
        .where(and(eq(agentWakeupRequests.taskId, w.taskId), eq(agentWakeupRequests.status, "pending"), eq(agentWakeupRequests.reason, "scheduled"), isNotNull(agentWakeupRequests.notBefore))).limit(1);
      if (scheduled) {
        const [current] = await finalStageWaits(tx, { companyId:id, ids:[w.taskId] });
        if (current?.checkAt || (await publicationWaitsOf(tx, id, [w.taskId])).has(w.taskId)) continue;
      }
      const [origin] = await tx.select({ marks: runs.marks }).from(runs).where(eq(runs.id, w.runId));
      const verifyOnly = origin?.marks.runtimeFault?.kind === "browser_limit" && !origin.marks.browserCapacityWaitId;
      const result = await queue.enqueue(tx, { companyId: id, taskId: w.taskId, agentId: w.agentId, reason: "continuation", detail: `browser-capacity:${w.id}`, requestedBy: null,
        ...(verifyOnly ? { notBefore: now } : {}),
        payload: { browserCapacityWaitId: w.id, ...(verifyOnly ? { browserVerificationOnly: true } : {}) } });
      if (result.kind === "refused" || result.kind === "ignored") continue;
      await tx.update(waits).set({ reservedUntil: new Date(+now + 5 * 60_000) }).where(eq(waits.id, w.id));
      if ((await findOpenBlocker(tx, id, w.taskId))?.cause === "browser_capacity") await blockers.clear(tx, { companyId: id, taskId: w.taskId, resolvedBy: "wake_admitted" });
      occupied.add(w.profileId);
    }
  });
}

/** A historical limit mark proves the cause only for the run named by the open stranded blocker. */
export async function repairStrandedBrowser(db: Database, queue: Queue, blocker: BlockerRow): Promise<boolean> {
  const { companyId, taskId, runId } = blocker;
  if (!runId) return false;
  const matched = await db.transaction(async tx => {
    const [run] = await tx.select().from(runs).where(and(eq(runs.id, runId), eq(runs.companyId, companyId), eq(runs.taskId, taskId)));
    if (run?.marks.runtimeFault?.kind !== "browser_limit") return false;
    // Serialize with browser admission while allowing concurrent task activity to reference the company.
    await lockCompany(tx, companyId, "no key update");
    const task = await lockTask(tx, companyId, taskId);
    // A matching fault with insufficient evidence stays out of generic force-release.
    if (!task || task.status === "done" || task.status === "cancelled" || task.assigneeKind !== "agent" || task.assigneeId !== run.agentId ||
      task.blockedReasonCode !== "stranded" || (await findOpenBlocker(tx, companyId, taskId))?.id !== blocker.id || task.waitsForStage || await humanHold(tx, companyId, taskId)) return true;
    const [later] = await tx.select({ id: runs.id }).from(runs).where(and(eq(runs.taskId, taskId), ne(runs.id, runId), gt(runs.createdAt, run.createdAt),
      or(inArray(runs.status, ["running", "queued", "scheduled_retry"]), inArray(runs.outcome, ["advanced", "completed", "needs_followup"])))).limit(1);
    const since = new Date(run.marks.runtimeFault.at);
    const [human] = await tx.select({ id: taskActivity.id }).from(taskActivity).where(and(eq(taskActivity.taskId, taskId), gt(taskActivity.createdAt, since), eq(taskActivity.actorKind, "user"))).limit(1);
    const [hold] = await tx.select({ id: taskBlockers.id }).from(taskBlockers).where(and(eq(taskBlockers.taskId, taskId), gt(taskBlockers.since, since), inArray(taskBlockers.cause, NEEDS_YOU_CODES.filter(c => c !== "stranded")))).limit(1);
    if (later || human || hold) return true;
    const [recovered] = await tx.select({ id: toolInvocations.id }).from(toolInvocations).where(and(eq(toolInvocations.companyId, companyId),
      eq(toolInvocations.taskId, taskId), eq(toolInvocations.toolName, "hindsight_browser__browser_start"), eq(toolInvocations.status, "succeeded"),
      gt(toolInvocations.completedAt, since))).limit(1);
    if (recovered) return true;
    const [call] = await tx.select().from(toolInvocations).where(and(eq(toolInvocations.companyId, companyId), eq(toolInvocations.runId, runId), eq(toolInvocations.taskId, taskId),
      eq(toolInvocations.toolName, "hindsight_browser__browser_start"))).orderBy(desc(toolInvocations.createdAt)).limit(1);
    // Argument values were never retained. An identity-specific start cannot safely be reconstructed.
    if (!call?.connectionId || call.status !== "failed" || !call.argumentsSummary || call.argumentsSummary.keys.some(k => k === "identityId" || k === "profileId")) return true;
    const scope = await browserScopeOfCaller(tx, companyId, { taskId, agentId: run.agentId });
    const { profileId } = await resolveBrowserProfile(tx, companyId, call.connectionId, null, scope);
    await tx.insert(waits).values({ id: blocker.id, companyId, taskId, agentId: run.agentId, runId, connectionId: call.connectionId, scope, profileId }).onConflictDoNothing();
    await createBlockerService({ db }).block(tx, { companyId, taskId, runId, cause: "browser_capacity", params: { waitId: blocker.id } });
    return true;
  });
  if (matched) await wakeBrowserWaiters(db, queue, companyId);
  return matched;
}
