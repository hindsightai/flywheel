import { sql } from "drizzle-orm";
import { packageRunRevisions, type Database, type Executor } from "@hindsightai/db";
import type { AgentHarness, UsageSlot, UsageVerdict, WakeReason } from "@hindsightai/shared";
import { utcDayWindow } from "../db/dates";
import { pgErrorCode } from "../db/errors";
import type { Logger } from "../log";
import { findAgent, listTimerCandidates, updateAgent, type AgentRow } from "../repos/agents";
import { undeliveredDocumentReview } from "../repos/request-reviews";
import { findLiveCheckout } from "../repos/checkouts";
import { countActiveForAgent, countRunsStartedInWindow, findRunningRunForTask, listDueRetries, listRecentRunsForTask } from "../repos/runs";
import { hasBlockingPath, listOpenBlockersForTask, referencedOpenTasks } from "../repos/task-relations";
import { countActionableTasksForAgent, countOpenChildren, isAgentCapacityWait, lockTask } from "../repos/tasks";
import { finalStageWaits } from "../repos/final-stage-waits";
import { claimDueWakes, claimDueWakesById, findWake, refuseWake, reviewAlreadyReturned, updateWake, type WakeRow } from "../repos/wakes";
import type { BlockerService } from "../services/blockers";
import type { BudgetService } from "../services/budgets";
import type { CostService } from "../services/costs";
import { RUN_RESOLVED_CODES, type GovernanceBlockers } from "../services/governance-blockers";
import type { TaskService } from "../services/tasks";
import { planContinuationAdmission } from "../services/getting-started";
import { waitsForStage } from "../services/stage-graph";
import type { WakeService } from "../services/wakes";
import { capturePackageInputs } from "../services/package-inputs";
import { functionIdOfTask } from "../repos/function-of-task";
import { activePackageRun, packageOperation, pinnedPackageRun } from "../services/package-run";
import { decideAdmission, usageRefusal } from "./admission";
import type { Executor as RunExecutor } from "./executor";
import { isTimerDue, parseHeartbeatPolicy } from "./policy";
import type { RunService } from "./runs";

export interface SchedulerDeps {
  harnessAccess?: { reconcile(now: Date): Promise<ReadonlySet<string>> };
  reconcilePackages?: (() => void) | undefined;
  db: Database;
  log: Logger;
  runs: RunService;
  wakes: WakeService;
  blockers: BlockerService;
  /** An admitted wake clears what the runtime had left on the task, and leaves whatever the operator still owes. */
  governance: Pick<GovernanceBlockers, "release">;
  /** The admission gate and the reservation: checked under the claim lock, held the moment the run row exists. */
  budgets: Pick<BudgetService, "checkAdmission" | "hold">;
  /** The daily cost cap reads the ledger, never `runs.cost_cents`. */
  costs: Pick<CostService, "spentCentsForAgentToday">;
  tasks: Pick<TaskService, "blockStatus">;
  /**
   * Whether the instance is draining. A function rather than a value because the drain is started and
   * stopped while the scheduler is running, and a value read at construction would be the answer from boot.
   */
  instanceDraining?: (() => Promise<boolean>) | undefined;
  executor: Pick<RunExecutor, "launch" | "sweep" | "drain">;
  harnessConfigured: (harness: AgentHarness | null) => boolean;
  /** FLYWHEEL_RUNTIME_TICK_MS; default 30 s, floor 10 s. */
  tickMs: number;
  claimLimit?: number;
  /** `SET LOCAL lock_timeout` for the claim transaction; a held row errors (55P03) instead of stalling the tick. Tests shorten it. */
  claimLockTimeoutMs?: number | undefined;
  /** Task 7.1: the USAGE slot, asked after every other gate admits. Absent, every run may start. */
  usage?: UsageSlot | undefined;
}

/** Periodic work that is not wake admission: the interaction delivery retry (Task 5) and the supervisor sweep (Task 9). */
export interface Phase {
  /** No more often than this; the tick runs every `tickMs`, and a kick can run it sooner. */
  everyMs: number;
  run(now: Date): Promise<void>;
}

export interface TickResult {
  timers: number;
  claimed: number;
  admitted: number;
  refused: number;
  dropped: number;
  retriesPromoted: number;
  /** Wakes whose claim hit a row lock this tick (55P03 / 40P01). */
  lockContention: number;
}

/** Lock contention keeps the wake pending (and silent) for three ticks, then refuses it with admission_lock. */
export const MAX_CLAIM_ATTEMPTS = 3;
export const DEFAULT_CLAIM_LOCK_TIMEOUT_MS = 2000;
const LOCK_ERRORS = new Set(["55P03", "40P01"]);
/**
 * A kick usually comes from an enqueue inside its caller's still-open transaction (the task triggers, resume, clear-error),
 * so the tick it fires at once cannot see the row yet; these follow-ups run after the commit lands.
 */
const KICK_RETRY_DELAYS_MS = [250, 1000] as const;

export function createScheduler(deps: SchedulerDeps) {
  const { db, log } = deps;
  const lockTimeoutMs = Math.max(1, Math.trunc(deps.claimLockTimeoutMs ?? DEFAULT_CLAIM_LOCK_TIMEOUT_MS));
  let timer: NodeJS.Timeout | null = null;
  let ticking: Promise<TickResult> | null = null;
  let pendingKick = false;
  const followUps = new Map<number, NodeJS.Timeout>();
  const phases = new Map<string, { phase: Phase; lastAt: number }>();

  async function fireTimers(now: Date): Promise<number> {
    let n = 0;
    for (const agent of await listTimerCandidates(db)) {
      const policy = parseHeartbeatPolicy(agent.heartbeat);
      if (!isTimerDue(policy, agent.lastCheckInAt, agent.createdAt, now)) continue;
      // The conditional UPDATE is the claim; a second server instance loses it.
      const claimed = await updateAgent(db, agent.companyId, agent.id, { lastCheckInAt: now }, { onlyIfLastCheckInBefore: new Date(now.getTime() - policy.intervalSec * 1000) });
      if (!claimed) continue;
      const slot = new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString();
      await deps.wakes.enqueue(null, { companyId: agent.companyId, agentId: agent.id, taskId: null, reason: "timer", detail: slot, requestedBy: null });
      n += 1;
    }
    return n;
  }

  /**
   * The promise a `scheduled_retry` makes, kept. Every tick picks up the runs whose time has come, wakes the agent
   * with the attempt number, and closes the old row as `failed` with `retried: true` so the thread shows one run
   * per attempt rather than a row that silently changes its mind.
   *
   * The operator reads "Waiting to retry at …" and does nothing. That sentence is only true because of this, and
   * `scheduler.test.ts` holds it to it by moving the clock past the time and watching the run start on its own.
   */
  async function promoteRetries(now: Date): Promise<number> {
    let n = 0;
    for (const run of await listDueRetries(db, now)) {
      const previous = run.wakeId ? (await findWake(db, run.wakeId))?.payload : null;
      await deps.wakes.enqueue(null, { companyId: run.companyId, agentId: run.agentId, taskId: run.taskId, reason: "retry", detail: run.id, requestedBy: null, payload: {
        retryOfRunId: run.id, attempt: run.attempt + 1,
        ...(previous?.requestThreadReplies ? { requestThreadReplies: previous.requestThreadReplies } : {}),
        ...(previous?.reviewRecovery ? { reviewRecovery: previous.reviewRecovery } : {}),
        ...(run.failureCode === "runtime_fault" ? { forceFreshSession: true } : {}),
      } });
      await deps.runs.finish(run.id, { status: "failed", exitCode: run.exitCode, signal: run.signal, usage: run.usage, costCents: run.costCents, summary: run.summary, outcome: "failed", effects: run.effects, failureCode: run.failureCode as never, failureMessage: run.failureMessage, result: { ...(run.result ?? {}), retried: true } });
      n += 1;
    }
    return n;
  }

  async function snapshot(tx: Executor, wake: WakeRow, agent: AgentRow, now: Date) {
    const window = utcDayWindow(now);
    const task = wake.taskId ? await lockTask(tx, wake.companyId, wake.taskId) : null;
    let taskSnapshot = null;
    let noProgressStreak = 0;
    let lastRunFinishedAt: Date | null = null;
    if (task) {
      const checkout = await findLiveCheckout(tx, task.id);
      const other = checkout && checkout.agentId !== agent.id ? await findAgent(tx, wake.companyId, checkout.agentId) : null;
      taskSnapshot = {
        id: task.id,
        identifier: task.identifier,
        functionId: task.businessFunctionId, stageId: task.workProductStageId,
        status: task.status,
        assigneeAgentId: task.assigneeKind === "agent" ? task.assigneeId : null,
        authorAgentId: task.createdByKind === "agent" ? task.createdById : null,
        openBlockers: (await listOpenBlockersForTask(tx, wake.companyId, task.id)).map((b) => b.identifier),
        openChildren: await countOpenChildren(tx, wake.companyId, task.id),
        checkout: checkout ? { agentId: checkout.agentId, agentName: other?.name ?? agent.name, forced: checkout.forced } : null,
        runningRunId: (await findRunningRunForTask(tx, wake.companyId, task.id))?.id ?? null,
        waitsForStage: waitsForStage(task),
        capacityWait: isAgentCapacityWait(task),
        shellUnavailable: task.blockedReasonCode === "shell_unavailable",
      };
      const recent = await listRecentRunsForTask(tx, task.id);
      for (const run of recent) {
        if (run.status === "completed" && run.outcome === "no_progress") noProgressStreak += 1;
        else break;
      }
      lastRunFinishedAt = recent[0]?.finishedAt ?? null;
    }
    return {
      agent: { id: agent.id, name: agent.name, status: agent.status, pausedAt: agent.pausedAt, pauseReason: agent.pauseReason, lastError: agent.lastError, harness: agent.harness, heartbeat: parseHeartbeatPolicy(agent.heartbeat) },
      harnessConfigured: deps.harnessConfigured(agent.harness),
      wake: { reason: wake.reason, taskId: wake.taskId, answeredAfterDone: wake.reason === "question_answered" && wake.payload.answeredAfterDone === true },
      runningRuns: await countActiveForAgent(tx, agent.id),
      runsToday: await countRunsStartedInWindow(tx, agent.id, window.start, window.end),
      costTodayCents: await deps.costs.spentCentsForAgentToday(agent.id, now),
      budget: await deps.budgets.checkAdmission(tx, { companyId: wake.companyId, agentId: agent.id }),
      task: taskSnapshot,
      actionableTasks: wake.reason === "timer" ? await countActionableTasksForAgent(tx, wake.companyId, agent.id) : undefined,
      noProgressStreak,
      lastRunFinishedAt,
      now,
    };
  }

  /** A slot that throws refuses the run with 503 and its error. A run that nobody may pay for does not start. */
  async function askUsage(usage: UsageSlot, wake: WakeRow) {
    try {
      return await usage.beforeRun({ organizationId: wake.companyId, agentId: wake.agentId, taskId: wake.taskId, reason: wake.reason });
    } catch (err) {
      log.warn("the usage check failed", { wakeId: wake.id, error: err instanceof Error ? err.message : String(err) });
      return { allow: false as const, status: 503, message: `The usage check failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  /**
   * Everything one admitted or refused wake writes; runs inside the per-wake savepoint.
   *
   * `usage` holds the USAGE slot's answers for this tick. A wake that every other gate admits and that has no answer
   * yet writes nothing and comes back as `ask`: the tick asks the slot outside the transaction, then claims the
   * wake again.
   */
  async function admitOne(tx: Executor, wake: WakeRow, now: Date, usage: ReadonlyMap<string, UsageVerdict>): Promise<{ counter: "admitted" | "refused" | "dropped" | "ask"; runId: string | null }> {
    const agent = await findAgent(tx, wake.companyId, wake.agentId);
    if (!agent) {
      await refuseWake(tx, wake.id, "agent_gone", now);
      return { counter: "dropped", runId: null };
    }
    if (wake.payload.sentBack && await reviewAlreadyReturned(tx, wake)) {
      await refuseWake(tx, wake.id, "review_already_returned", now);
      return { counter: "dropped", runId: null };
    }
    const snap = await snapshot(tx, wake, agent, now);
    // Asked once per wake rather than once per tick: a drain started mid-tick stops the next wake, not the
    // one after. One indexed row, and only while there are wakes to admit at all.
    const pin = typeof wake.payload.retryOfRunId === "string" ? await pinnedPackageRun(tx, wake.payload.retryOfRunId) : await activePackageRun(tx, wake.companyId, snap.task?.functionId ?? (snap.task ? await functionIdOfTask(tx,wake.companyId,snap.task.id) : null) ?? agent.businessFunctionId, snap.task?.stageId ?? null);
    const operation = pin ? await packageOperation(tx, pin, agent.id) : null;
    const gates = decideAdmission({ ...snap, packageGap: operation?.gap, instanceDraining: (await deps.instanceDraining?.()) ?? false });
    if (gates.kind === "admit" && wake.payload.confirmedNorthStarId && wake.taskId) {
      const continuation = await planContinuationAdmission(tx, wake.taskId, wake.refusedCode, wake.coalescedCount > 0);
      if (continuation === "obsolete") {
        await refuseWake(tx, wake.id, "plan_continuation_obsolete", now);
        return { counter: "dropped", runId: null };
      }
      if (continuation === "wait") {
        await updateWake(tx, wake.id, { notBefore: new Date(now.getTime() + 60_000) });
        return { counter: "refused", runId: null };
      }
    }
    // The USAGE slot is asked last, only for a wake that every other gate admits, so a refused wake costs the
    // deployment no call. A refusal goes the same way as any other refusal below.
    let decision = gates;
    if (gates.kind === "admit" && deps.usage) {
      const verdict = usage.get(wake.id);
      if (!verdict) return { counter: "ask", runId: null };
      decision = usageRefusal(verdict, agent.name) ?? gates;
    }
    if (decision.kind === "drop") {
      await refuseWake(tx, wake.id, decision.why, now);
      return { counter: "dropped", runId: null };
    }
    if (decision.kind === "refuse") {
      if (decision.agentLevel) await deps.blockers.blockAgent(tx, { companyId: wake.companyId, agentId: agent.id, cause: decision.code, params: decision.params, mirrorToTasks: false });
      // A done task carries no sentence: nothing on it waits.
      const taskIsClosed = snap.task?.status === "done" || snap.task?.status === "cancelled";
      if (wake.taskId && !decision.silent && !taskIsClosed) {
        await deps.blockers.block(tx, { companyId: wake.companyId, taskId: wake.taskId, cause: decision.code, params: decision.params, wakeId: wake.id });
        if (decision.setStatus) await deps.tasks.blockStatus(tx, wake.companyId, wake.taskId, { kind: "agent", id: agent.id });
      }
      // A wait installed between claim and the task lock parks this wake in place. Future claims skip it.
      if (decision.code === "wip_cap") return { counter: "refused", runId: null };
      if (decision.keep) {
        // slot_full and a run still on the task wait for the finalizer's kick (no fixed delay); the daily caps wait for the next UTC day; throttle carries its own time.
        const notBefore = decision.notBefore ?? (decision.code === "daily_run_cap" || decision.code === "daily_cost_cap" ? utcDayWindow(now).end : null);
        await updateWake(tx, wake.id, { refusedCode: decision.code, notBefore });
      } else {
        await refuseWake(tx, wake.id, decision.code, now);
      }
      return { counter: "refused", runId: null };
    }
    if (wake.payload.evidenceVerification && wake.taskId) {
      const [current] = await finalStageWaits(tx, { companyId: wake.companyId, ids: [wake.taskId] });
      const subject = wake.payload.evidenceVerification as Record<string, unknown>;
      if (!current || current.accepted || Object.entries(current.subject).some(([key, value]) => value !== subject[key])) {
        if (wake.coalescedCount === 0 && wake.reason === "scheduled" && !wake.requestedByKind) {
          await refuseWake(tx, wake.id, "evidence_superseded", now);
          return { counter: "dropped", runId: null };
        }
        // Other events may share this wake. Preserve their payload and remove only the stale verification.
        const { evidenceVerification: _obsolete, ...remaining } = wake.payload;
        wake.payload = remaining;
        await updateWake(tx, wake.id, { payload: remaining });
      }
    }
    // Timers saved before task targets were recorded can already form a loop. Let the runnable side
    // proceed, but keep the obsolete instruction out of its prompt. Preserve the original note for audit.
    if (wake.taskId && wake.reason === "scheduled" && wake.requestedByKind === "agent" &&
      !Array.isArray(wake.payload.waitForTaskIds) && typeof wake.payload.note === "string") {
      const targets = await referencedOpenTasks(tx, wake.companyId, wake.taskId, wake.payload.note);
      const circularWaitTasks: string[] = [];
      for (const target of targets) {
        if (await hasBlockingPath(tx, wake.companyId, wake.taskId, target.id)) circularWaitTasks.push(target.identifier);
      }
      if (circularWaitTasks.length) {
        wake.payload = { ...wake.payload, circularWaitTasks };
        await updateWake(tx, wake.id, { payload: wake.payload });
      }
    }
    if (wake.taskId && snap.task?.assigneeAgentId === agent.id && !wake.payload.sentBack) {
      const sentBack = await undeliveredDocumentReview(tx, wake.companyId, wake.taskId, agent.id);
      if (sentBack) {
        wake.payload = { ...wake.payload, sentBack };
        await updateWake(tx, wake.id, { payload: wake.payload });
      }
    }
    const payload = wake.payload as { retryOfRunId?: string; attempt?: number; forceFreshSession?: boolean };
    const run = await deps.runs.create(tx, {
      companyId: wake.companyId,
      agentId: agent.id,
      taskId: wake.taskId,
      wakeId: wake.id,
      invocationSource: wake.reason as WakeReason,
      harness: agent.harness!.kind,
      attempt: payload.attempt,
      retryOfRunId: payload.retryOfRunId ?? null,
      forceFreshSession: payload.forceFreshSession,
    });
    if (pin) {
      const input = pin.input !== undefined ? pin.input : operation?.job && wake.taskId
        ? await capturePackageInputs(tx, operation.job, wake.taskId) : null;
      await tx.insert(packageRunRevisions).values({ runId:run.id, revisionId:pin.revisionId, stageKey:pin.stageKey, input });
    }
    // The reservation exists before the process does, so two wakes admitted in the same tick cannot both fit in the last of the budget.
    await deps.budgets.hold(tx, run.id, { companyId: wake.companyId, agentId: agent.id });
    await updateWake(tx, wake.id, { status: "claimed", claimedAt: now, runId: run.id });
    // The task is moving again, so the runtime's own sentence goes; a governance cause the operator has not answered stays,
    // because a run starting is not an answer, and the recompute restates the oldest one still open.
    if (wake.taskId) await deps.governance.release(tx, { companyId: wake.companyId, taskId: wake.taskId, codes: RUN_RESOLVED_CODES, resolvedBy: "wake_admitted", runId: run.id });
    if (agent.blockedReasonCode) await deps.blockers.clearAgent(tx, { companyId: wake.companyId, agentId: agent.id, resolvedBy: "wake_admitted" });
    await updateAgent(tx, wake.companyId, agent.id, { lastRunAt: now });
    return { counter: "admitted", runId: run.id };
  }

  /**
   * One claim transaction. `only` is null on the first pass, which claims every due wake. On the second pass it names
   * the wakes the USAGE slot has answered. Returns the wakes that still need an answer.
   */
  async function claimPass(now: Date, usage: ReadonlyMap<string, UsageVerdict>, result: TickResult, launches: { runId: string }[], only: readonly string[] | null, checked?: ReadonlySet<string>): Promise<WakeRow[]> {
    const ask: WakeRow[] = [];
    await db.transaction(async (tx) => {
      // A held row lock errors instead of waiting, so one stuck row never stalls the tick (Decisions: admission_lock).
      await tx.execute(sql.raw(`set local lock_timeout = '${lockTimeoutMs}ms'`));
      const wakes = only === null ? await claimDueWakes(tx, deps.claimLimit ?? 50, now) : await claimDueWakesById(tx, only, now);
      if (only === null) result.claimed = wakes.length;
      for (const wake of wakes) {
        if (checked && !checked.has(wake.id)) continue;
        try {
          // One savepoint per wake: a lock error rolls back this wake's writes only, never the whole claim.
          await tx.transaction(async (sp) => {
            const outcome = await admitOne(sp, wake, now, usage);
            if (outcome.counter === "ask") {
              ask.push(wake);
              return;
            }
            result[outcome.counter] += 1;
            if (outcome.runId) launches.push({ runId: outcome.runId });
          });
        } catch (err) {
          const code = pgErrorCode(err);
          if (!code || !LOCK_ERRORS.has(code)) throw err;
          result.lockContention += 1;
          const attempts = wake.claimAttempts + 1;
          const exhausted = attempts >= MAX_CLAIM_ATTEMPTS;
          if (exhausted) {
            // Only now is the work parked: the wake is refused and nothing re-wakes it, so the sentence asks the operator to start it.
            await refuseWake(tx, wake.id, "admission_lock", now, { claimAttempts: attempts });
            if (wake.taskId) {
              const agent = await findAgent(tx, wake.companyId, wake.agentId);
              await deps.blockers.block(tx, { companyId: wake.companyId, taskId: wake.taskId, cause: "admission_lock", params: { agent: agent?.name ?? "The agent", attempts }, wakeId: wake.id });
            }
          } else {
            // The wake stays pending and the next tick claims it again: nothing for the operator to see or do, so no sentence
            // is written (the same silence a `deferred` wake keeps while it waits for the run ahead of it).
            await updateWake(tx, wake.id, { claimAttempts: attempts, notBefore: null });
          }
          log.warn("wake claim hit a lock", { wakeId: wake.id, code, attempts, exhausted });
        }
      }
    });
    return ask;
  }

  async function tick(now = new Date(), checkLeader?: () => Promise<void>): Promise<TickResult> {
    if (ticking) {
      pendingKick = true;
      return ticking;
    }
    const result: TickResult = { timers: 0, claimed: 0, admitted: 0, refused: 0, dropped: 0, retriesPromoted: 0, lockContention: 0 };
    ticking = (async () => {
      try {
        await checkLeader?.();
        deps.reconcilePackages?.();
        result.timers = await fireTimers(now);
        await checkLeader?.();
        result.retriesPromoted = await promoteRetries(now);
        const checked = await deps.harnessAccess?.reconcile(now);
        const launches: { runId: string }[] = [];
        const usage = new Map<string, UsageVerdict>();
        await checkLeader?.();
        const ask = await claimPass(now, usage, result, launches, null, checked);
        if (ask.length > 0 && deps.usage) {
          // The slot may be slow: it is a network call in the cloud. It runs here, with no transaction open and no row
          // locked. The second pass claims each wake again with FOR UPDATE SKIP LOCKED and runs every gate again, so a
          // wake that another tick or another server admitted in between is not pending and is not admitted twice.
          for (const wake of ask) usage.set(wake.id, await askUsage(deps.usage, wake));
          await checkLeader?.();
          await claimPass(now, usage, result, launches, ask.map((wake) => wake.id));
        }
        // Outside the claim transaction: starting a process must never hold row locks. Each launch resolves once its run
        // is `running` (the adapter keeps going in the background), so a caller that ticked sees the runs it admitted.
        await Promise.all(launches.map((launch) => deps.executor.launch(launch.runId)));
        await checkLeader?.();
        await deps.executor.sweep(now); // deadlines and watchdog (Tasks 9 and 10)
        // Periodic work that is not wake admission: the interaction delivery retry (Task 5) and the supervisor sweep (Task 9).
        for (const [name, entry] of phases) {
          if (now.getTime() - entry.lastAt < entry.phase.everyMs) continue;
          await checkLeader?.();
          entry.lastAt = now.getTime();
          try {
            await entry.phase.run(now);
          } catch (err) {
            log.error("runtime phase failed", { phase: name, error: err instanceof Error ? err.message : String(err) });
          }
        }
      } catch (err) {
        log.error("scheduler tick failed", { error: err instanceof Error ? err.message : String(err) });
      }
      return result;
    })();
    try {
      return await ticking;
    } finally {
      ticking = null;
      if (pendingKick) {
        pendingKick = false;
        void tick();
      }
    }
  }

  return {
    tick,
    /** Registering the same name twice replaces it, so a re-created service never doubles its sweep. */
    registerPhase(name: string, phase: Phase): void {
      phases.set(name, { phase, lastAt: 0 });
    },
    /** Enqueue and the run finalizer call this so an assignment starts now, not at the next interval. */
    kick(): void {
      void tick();
      for (const delay of KICK_RETRY_DELAYS_MS) {
        if (followUps.has(delay)) continue; // one follow-up per delay at a time: a burst of kicks is one retry
        const t = setTimeout(() => {
          followUps.delete(delay);
          void tick();
        }, delay);
        t.unref();
        followUps.set(delay, t);
      }
    },
    start(): void {
      if (timer) return;
      timer = setInterval(() => void tick(), deps.tickMs);
      timer.unref();
      void tick();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = null;
      for (const t of followUps.values()) clearTimeout(t);
      followUps.clear();
    },
    /** Tests: wait for every launched run to settle. */
    drain: () => deps.executor.drain(),
  };
}
