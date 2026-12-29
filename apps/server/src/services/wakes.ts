import { ConflictError } from "../errors";
import { newId, type Database, type Executor } from "@hindsightai/db";
import type { Actor, AgentHarness, BlockedReason, BlockedReasonCode, WakeReason, WakeupRequest } from "@hindsightai/shared";
import type { Logger } from "../log";
import { findAgent, type AgentRow } from "../repos/agents";
import { insertActivity } from "../repos/task-activity";
import { findRunningRunForTask } from "../repos/runs";
import { findTask, isAgentCapacityWait, lockTask, type TaskRow } from "../repos/tasks";
import { heldReminder, bumpCoalesced, findPendingWakeForTask, insertWake, listWakesForAgent, listDeferredForTask, lockBookedWakesForTask, refusedKey, toWakeupRequest, updateWake, type WakeRow } from "../repos/wakes";
import type { BlockerService } from "./blockers";
import { OPERATOR_OWED_CODES } from "./governance-blockers";

export interface WakeServiceDeps {
  db: Database;
  log: Logger;
  blockers: BlockerService;
  /** Called after a wake becomes pending so an assignment starts within a second (the product passes `scheduler.kick`); the harness passes a no-op. */
  onEnqueued: () => void;
  /** Whether the agent's harness can run at all (Task 8: `registry.get(kind)?.isConfigured(config)`); until then `(h) => h !== null`. */
  harnessConfigured: (harness: AgentHarness | null) => boolean;
}

export interface EnqueueInput {
  companyId: string;
  agentId: string;
  taskId: string | null;
  reason: WakeReason;
  /** What makes this cause distinct (Decisions: idempotency). */
  detail: string;
  requestedBy: Actor | null;
  payload?: Record<string, unknown> | undefined;
  notBefore?: Date | undefined;
  forceFreshSession?: boolean | undefined;
}

export type EnqueueOutcome =
  | { kind: "enqueued"; wake: WakeupRequest }
  | { kind: "coalesced"; into: WakeupRequest }
  | { kind: "deferred"; wake: WakeupRequest }
  | { kind: "duplicate" }
  | { kind: "refused"; code: BlockedReasonCode; reason: BlockedReason | null; wake: WakeupRequest | null }
  /** Recorded for the diagnostics, explains nothing: a mention of a non-assignee. */
  | { kind: "ignored"; why: "mention_only"; wake: WakeupRequest | null };

/** A timed wake (schedule_wake) is keyed on its minute too, like the timer: the same run may ask for several wake times, and asking twice for the same one is one wake. */
export const idempotencyKey = (input: Pick<EnqueueInput, "reason" | "agentId" | "taskId" | "detail" | "notBefore">): string =>
  `${input.reason}:${input.agentId}:${input.taskId ?? "-"}:${input.detail}${input.notBefore ? `@${input.notBefore.toISOString().slice(0, 16)}` : ""}`;

/**
 * The wake queue. Admission (concurrency, caps, locks) is the scheduler's job in Task 6; this service decides only
 * what to do at enqueue time: refuse for a paused/retired/disabled agent, coalesce into a pending wake
 * on the same task, defer behind a running run on the same task, otherwise insert pending.
 */
export function createWakeService(deps: WakeServiceDeps) {
  const { db, log, blockers } = deps;

  /** The sentence a refusal answers with: the task's own once written, else the agent's standing one for the same code, else built here. */
  function reasonFor(code: BlockedReasonCode, agent: Pick<AgentRow, "name" | "blockedReasonCode" | "blockedReasonParams" | "blockedSince"> | null, params: Record<string, string | number>): BlockedReason {
    if (agent && agent.blockedReasonCode === code) return { code, params: agent.blockedReasonParams ?? { agent: agent.name, ...params }, since: (agent.blockedSince ?? new Date()).toISOString() };
    return { code, params: { agent: agent?.name ?? "The agent", ...params }, since: new Date().toISOString() };
  }

  /** Why `enqueue` refuses a wake for this agent, or null when it does not. One check, so a caller can ask first. */
  function refusalFor(agent: AgentRow, reason: WakeReason): { code: BlockedReasonCode; params: Record<string, string | number> } | null {
    const policy = agent.heartbeat;
    if (agent.status === "paused" || agent.pausedAt) return { code: "agent_paused", params: {} };
    if (agent.lastError) return { code: "agent_error", params: { detail: agent.lastError } };
    if (!deps.harnessConfigured(agent.harness)) return { code: "no_harness", params: {} };
    if (reason === "timer" && !policy.enabled) return { code: "heartbeat_disabled", params: {} };
    if (reason !== "timer" && !policy.wakeOnDemand) return { code: "heartbeat_disabled", params: {} };
    return null;
  }

  async function refuse(tx: Executor, input: EnqueueInput, agent: AgentRow, code: BlockedReasonCode, params: Record<string, string | number>): Promise<EnqueueOutcome> {
    const base = baseRow(input, "refused");
    const row = await insertWake(tx, { ...base, idempotencyKey: refusedKey(base.idempotencyKey, base.id), refusedCode: code, resolvedAt: new Date() });
    let reason: BlockedReason | null = null;
    if (input.taskId) {
      await insertActivity(tx, { id: newId(), companyId: input.companyId, taskId: input.taskId, actorKind: null, actorId: null, kind: "wake_refused", data: { reason: input.reason, code, ...(row ? { wakeId: row.id } : {}) } });
      await blockers.block(tx, { companyId: input.companyId, taskId: input.taskId, cause: code, params: { agent: agent.name, ...params }, ...(row ? { wakeId: row.id } : {}) });
      const task = await findTask(tx, input.companyId, input.taskId);
      if (task?.blockedReasonCode === code) reason = { code, params: task.blockedReasonParams ?? {}, since: (task.blockedSince ?? new Date()).toISOString() };
    }
    // A company-scope refusal (no task) still answers the sentence, from the agent card when it already carries this code.
    return { kind: "refused", code, reason: reason ?? reasonFor(code, agent, params), wake: row ? toWakeupRequest(row) : null };
  }

  async function enqueue(executor: Executor | null, input: EnqueueInput): Promise<EnqueueOutcome> {
    const run = async (tx: Executor): Promise<EnqueueOutcome> => {
      const agent = await findAgent(tx, input.companyId, input.agentId);
      // A retired or missing agent has no code of its own (admission drops its wakes as `agent_gone`); `agent_paused` is the nearest sentence and no receipt is written.
      if (!agent || agent.status === "retired") return { kind: "refused", code: "agent_paused", reason: reasonFor("agent_paused", agent, {}), wake: null };
      // A mention is dropped before anything else; the receipt keeps it visible.
      if (input.reason === "mentioned") return ignore(tx, input, "mention_only");
      const task = input.taskId ? await lockTask(tx, input.companyId, input.taskId) : null;
      // Keep incoming replies and comments on the normal queue. Claim skips the task until the hold ends.
      const capacityWait = isAgentCapacityWait(task);
      const shellWait = task?.blockedReasonCode === "shell_unavailable";
      const refusal = capacityWait || shellWait ? null : refusalFor(agent, input.reason);
      if (refusal) return refuse(tx, input, agent, refusal.code, refusal.params);
      if (!input.taskId && (input.reason === "timer" || input.reason === "supervision")) {
        const waiting = await heldReminder(tx, agent.id, input.reason);
        if (waiting) return { kind: "coalesced", into: toWakeupRequest(waiting) };
      }
      // A done task carries no sentence. Nothing on it waits, so a sentence there tells the person nothing true.
      const taskIsOpen = input.taskId ? !isClosed(task) : false;
      // "Deferred" and "folded into the next run" are the runtime's own bookkeeping. Neither may replace a sentence the
      // person owes an answer to: the page hides both, so a pending question read as nothing at all until the run ended.
      // The active run can still need a watchdog decision or a browser slot while the next wake waits.
      const cause = task?.blockedReasonCode;
      const saysWhyItWaits = taskIsOpen && !capacityWait && cause !== "inactivity" && cause !== "browser_capacity" && !shellWait && !(cause && OPERATOR_OWED_CODES.includes(cause as BlockedReasonCode));

      let booked: WakeRow[] = [];
      const replaced: WakeRow[] = [];
      // A timed wake (schedule_wake's not_before) is admitted by the scheduler when it is due, not now: deferring it behind the
      // running run would drop its time and write a "deferred" sentence the agent never caused, and folding it into a pending
      // wake would run it at once.
      if (input.taskId && !input.notBefore) {
        const running = await findRunningRunForTask(tx, input.companyId, input.taskId);
        if (running && running.agentId === input.agentId) {
          const row = await insertWake(tx, baseRow(input, "deferred"));
          if (!row) return { kind: "duplicate" };
          if (saysWhyItWaits) await blockers.block(tx, { companyId: input.companyId, taskId: input.taskId, cause: "deferred", params: { agent: agent.name }, wakeId: row.id, runId: running.id });
          return { kind: "deferred", wake: toWakeupRequest(row) };
        }
        const now = new Date();
        const pending = await findPendingWakeForTask(tx, input.companyId, input.agentId, input.taskId, { lock: true, dueBy: now });
        // A wake the agent booked for later is its plan for when nothing new comes. This wake is something new, so it
        // runs now and each booked wake is folded into the wake that runs. Folded the other way, a person's answer waited a day.
        // Resuming an interrupted run or a coordination task does not supersede
        // a separately scheduled check, even after a crash and retry.
        const resuming = input.reason === "continuation" || input.reason === "retry" || input.reason === "recovery" ||
          input.reason === "children_completed" || (input.reason === "cancelled" && !!input.payload?.childTaskId) ||
          input.reason === "dependency_cleared" || input.payload?.mutation === "stage_entry";
        if (!resuming) booked = await lockBookedWakesForTask(tx, input.companyId, input.agentId, input.taskId, now);
        // A verification check carries no authority to move a separate publishing action to an earlier time.
        if (!input.payload?.evidenceVerification) booked = booked.filter(w => !w.payload.evidenceVerification);
        // A carry-on is the runtime's own nudge. Any other wake replaces it, so a person's answer or comment keeps its reason.
        const carryOn = pending?.reason === "continuation" && pending.payload.carryOn === true && input.reason !== "continuation";
        // Admission drops ordinary wakes on finished tasks. An earlier assignment must
        // not absorb the only wake that can deliver the person's answer.
        const lateAnswer = input.reason === "question_answered" && input.payload?.answeredAfterDone === true;
        if (pending && !carryOn && !(lateAnswer && pending.reason !== "question_answered")) {
          const row = await insertWake(tx, { ...baseRow(input, "coalesced"), coalescedIntoId: pending.id, resolvedAt: new Date() });
          if (!row) return { kind: "duplicate" };
          // The base row's payload, so a forced fresh session survives the fold.
          await bumpCoalesced(tx, pending.id, withBooked(mergePayload(pending.payload, row.payload), booked));
          await foldInto(tx, booked, pending.id);
          // A wake the scheduler parked (slot_full, throttled, a daily cap) keeps that sentence: it says why nothing moves; "folded into the next run" would not.
          if (!pending.refusedCode && saysWhyItWaits) await blockers.block(tx, { companyId: input.companyId, taskId: input.taskId, cause: "coalesced", params: { agent: agent.name }, wakeId: pending.id });
          return { kind: "coalesced", into: toWakeupRequest({ ...pending, coalescedCount: pending.coalescedCount + 1 }) };
        }
        if (pending) replaced.push(pending);
      }
      const base = baseRow(input, "pending");
      const row = await insertWake(tx, { ...base, payload: withBooked(base.payload, booked), notBefore: input.notBefore ?? null });
      if (!row) return { kind: "duplicate" };
      await foldInto(tx, [...replaced, ...booked], row.id);
      return { kind: "enqueued", wake: toWakeupRequest(row) };
    };
    const outcome = executor ? await run(executor) : await db.transaction(run);
    if (outcome.kind === "enqueued") {
      log.debug("wake enqueued", { agentId: input.agentId, taskId: input.taskId, reason: input.reason });
      deps.onEnqueued();
    }
    return outcome;
  }

  async function ignore(tx: Executor, input: EnqueueInput, why: "mention_only"): Promise<EnqueueOutcome> {
    const base = baseRow(input, "refused");
    const row = await insertWake(tx, { ...base, idempotencyKey: refusedKey(base.idempotencyKey, base.id), refusedCode: why, resolvedAt: new Date() });
    if (input.taskId) await insertActivity(tx, { id: newId(), companyId: input.companyId, taskId: input.taskId, actorKind: null, actorId: null, kind: "wake_refused", data: { reason: input.reason, code: why, ...(row ? { wakeId: row.id } : {}) } });
    return { kind: "ignored", why, wake: row ? toWakeupRequest(row) : null };
  }

  const baseRow = (input: EnqueueInput, status: WakeRow["status"]) => ({
    id: newId(),
    companyId: input.companyId,
    agentId: input.agentId,
    taskId: input.taskId,
    reason: input.reason,
    status,
    requestedByKind: input.requestedBy?.kind ?? null,
    requestedById: input.requestedBy?.id ?? null,
    payload: { ...(input.payload ?? {}), ...(input.forceFreshSession ? { forceFreshSession: true } : {}) },
    idempotencyKey: idempotencyKey(input),
  });

  /**
   * One group of deferred wakes becomes one pending wake. Oldest first: listDeferredForTask orders by created_at.
   * The oldest survives. The rest become `coalesced` rows that point at it. Answers 1, or 0 for an empty group.
   */
  async function promoteOne(tx: Executor, task: TaskRow | null, rows: WakeRow[]): Promise<number> {
    const oldest = rows[0];
    if (!oldest) return 0;
    // The run is already terminal. A new comment or a capacity wake may have arrived before its deferred replies are promoted.
    const pending = task ? await findPendingWakeForTask(tx, oldest.companyId, oldest.agentId, task.id, { lock: true, dueBy: new Date() }) : null;
    const intoPending = pending && (isAgentCapacityWait(task) || typeof pending.payload.capacityFunctionId === "string" ||
      pending.payload.confirmedNorthStarId || rows.some(row => row.payload.confirmedNorthStarId));
    const first = intoPending ? pending : oldest;
    let payload = first.payload;
    for (const row of intoPending ? rows : rows.slice(1)) {
      payload = mergePayload(payload, row.payload);
      await updateWake(tx, row.id, { status: "coalesced", coalescedIntoId: first.id, resolvedAt: new Date() });
      await bumpCoalesced(tx, first.id, payload);
    }
    if (!intoPending) await updateWake(tx, first.id, { status: "pending", notBefore: null, payload });
    return 1;
  }

  return {
    enqueue,
    refusalFor,
    idempotencyKey,
    async list(companyId: string, agentId: string) {
      return { items: (await listWakesForAgent(db, companyId, agentId)).map(toWakeupRequest) };
    },
    /** Deferred → pending once the run that held them ends. */
    /**
     * The run that was holding the task has ended, so what was waiting behind it can go — as **one** wake.
     *
     * Each of these used to be promoted to `pending` on its own, which meant one run each. A real company approved
     * three hires in two seconds: the first wake started a run, the other two were deferred behind it, and the task
     * then ran three times in twenty-six seconds. Every one of those runs resumes the same coding-tool session, so
     * each replayed the whole conversation — 363k, then 440k, then 522k cached tokens — and the fourth wake came
     * back `429 Too Many Requests`. One run would have done the work of all three and cost the first of those.
     *
     * This is the same folding `enqueue` already does when a pending wake is there to fold into, and it keeps the
     * same shape: the oldest survives, the rest become `coalesced` rows pointing at it, and the payloads merge so
     * the run's prompt still names every comment and approval that woke it. Nothing is dropped, and nothing that
     * was waiting is forgotten.
     */
    async promoteDeferred(tx: Executor, companyId: string, taskId: string): Promise<number> {
      const task = await lockTask(tx, companyId, taskId);
      if (await findRunningRunForTask(tx, companyId, taskId)) return 0;
      // A supervisor can recover the handoff concurrently with the finishing run. Read after locking.
      const promoted = await promoteOne(tx, task, await listDeferredForTask(tx, companyId, taskId));
      if (promoted) deps.onEnqueued();
      return promoted;
    },
  };

}

const isClosed = (task: { status: string } | null | undefined): boolean => task?.status === "done" || task?.status === "cancelled";

/** Each of these wakes ends here: the wake `intoId` runs for it. */
async function foldInto(tx: Executor, rows: readonly WakeRow[], intoId: string): Promise<void> {
  for (const row of rows) await updateWake(tx, row.id, { status: "coalesced", coalescedIntoId: intoId, resolvedAt: new Date() });
}

/** The payload of the wake that runs names each booked wake it replaced, with the note the agent booked it with, so the run reads that the booked wake is gone. */
function withBooked(payload: Record<string, unknown>, booked: readonly WakeRow[]): Record<string, unknown> {
  if (booked.length === 0) return payload;
  const earlier = Array.isArray(payload.bookedWakes) ? (payload.bookedWakes as unknown[]) : [];
  return { ...payload, bookedWakes: [...earlier, ...booked.map((wake) => ({ at: wake.notBefore?.toISOString() ?? null, note: typeof wake.payload.note === "string" ? wake.payload.note : null }))] };
}

/** Comment ids accumulate so the run prompt can show every comment that woke it. */
function mergePayload(existing: Record<string, unknown>, incoming: Record<string, unknown> | undefined): Record<string, unknown> {
  const ids = new Set<string>([...(Array.isArray(existing.commentIds) ? (existing.commentIds as string[]) : []), ...(Array.isArray(incoming?.commentIds) ? (incoming.commentIds as string[]) : [])]);
  const delivered = [
    ...(Array.isArray(existing.requestThreadReplies) ? existing.requestThreadReplies : []),
    ...(Array.isArray(incoming?.requestThreadReplies) ? incoming.requestThreadReplies : []),
  ];
  // Rework can start while the delivery wake is still pending. Keep the latest state for each owner message.
  const replies = [...new Map(delivered.map(reply => [reply?.messageId ?? Symbol(), reply])).values()];
  const legacy = [
    ...(Array.isArray(existing.legacyRequests) ? existing.legacyRequests : []),
    ...(Array.isArray(incoming?.legacyRequests) ? incoming.legacyRequests : []),
  ];
  const access = [
    ...(Array.isArray(existing.accessVerifications) ? existing.accessVerifications : []),
    ...(Array.isArray(incoming?.accessVerifications) ? incoming.accessVerifications : []),
  ];
  return {
    ...existing, ...(incoming ?? {}),
    ...(ids.size ? { commentIds: [...ids] } : {}),
    ...(replies.length ? { requestThreadReplies: replies } : {}),
    ...(legacy.length ? { legacyRequests: legacy } : {}),
    ...(access.length ? { accessVerifications: access } : {}),
  };
}

export type WakeService = ReturnType<typeof createWakeService>;

// Call under the task lock. A duplicate key can refer to a consumed wake.
// Only a queued comment can cover another comment before admission.
export async function ensureTaskWake(tx: Executor, queue: Pick<WakeService, "enqueue">,
  {required, ...input}: EnqueueInput & {taskId: string; required: boolean}) {
  const commented = input.reason === "commented";
  const covered = () => findPendingWakeForTask(tx, input.companyId, input.agentId, input.taskId,
    { lock: true, coverage: { reason: input.reason, fresh: !!input.forceFreshSession } });
  const pending = commented && await covered();
  if (pending) {
    // Recovery locates the saved run by its original comment IDs.
    await bumpCoalesced(tx, pending.id, mergePayload(pending.payload, input.payload));
    return;
  }
  const outcome = await queue.enqueue(tx, input);
  if (required && (outcome.kind === "refused" || (outcome.kind === "duplicate" && !await covered())))
    throw new ConflictError("Could not resume assignment: " + (outcome.kind === "refused" ? outcome.code : "no active wake"));
}
