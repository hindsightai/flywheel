import { newId, type Database } from "@hindsight-os/db";
import type { BlockedReasonCode, BlockedReasonParams, SupervisorActionKind, SupervisorActionList } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { listHeldForTerminalRuns, releaseForRun } from "../repos/budget-reservations";
import { findRunById } from "../repos/runs";
import * as repo from "../repos/supervisor-actions";
import { insertActivity } from "../repos/task-activity";
import { listOpenBlockersByCause, type BlockerRow } from "../repos/task-blockers";
import { findTask } from "../repos/tasks";
import { detailParam } from "../runtime/detail";
import type { Executor as RunExecutor } from "../runtime/executor";
import type { Recovery } from "../runtime/recovery";
import type { RunService } from "../runtime/runs";
import type { AgentApiService } from "./agent-api";
import type { BlockerService } from "./blockers";
import type { WakeService } from "./wakes";

/** Bounds from the plan's Decisions. Each one is the point at which waiting longer tells the operator nothing new. */
export const RETRY_COOLDOWN_MS = 10 * 60_000;
export const QUOTA_GRACE_MS = 10 * 60_000;
/** Per run for a retry, per task for a release: the supervisor acts once and then the operator is asked. */
export const MAX_RETRIES_PER_RUN = 1;
export const MAX_RELEASES_PER_TASK = 1;

export interface SupervisorServiceDeps {
  db: Database;
  log: Logger;
  blockers: BlockerService;
  runs: Pick<RunService, "retryNow">;
  recovery: Pick<Recovery, "reconcileOrphans">;
  executor: Pick<RunExecutor, "isInflight">;
  agentApi: Pick<AgentApiService, "forceRelease">;
  /** The stranded release hands the task back and asks the agent to pick it up again; without the wake, "started again" would be a lie. */
  wakes: Pick<WakeService, "enqueue">;
}

/** The four causes the supervisor owns. Everything else on a task is the operator's or the runtime's own. */
const HANDLED: readonly BlockedReasonCode[] = ["retry_exhausted", "orphaned", "stranded", "provider_quota"];

export function createSupervisorService(deps: SupervisorServiceDeps) {
  const { db } = deps;

  /**
   * The agent the stall belongs to: the run's when a run is named, else the task's assignee. Nothing is invented —
   * a stall with neither is one the supervisor cannot act on.
   */
  async function subject(blocker: BlockerRow): Promise<{ agentId: string | null; params: BlockedReasonParams }> {
    const run = blocker.runId ? await findRunById(db, blocker.runId) : null;
    let agentId = run?.agentId ?? null;
    if (!agentId) {
      const task = await findTask(db, blocker.companyId, blocker.taskId);
      agentId = task?.assigneeKind === "agent" ? task.assigneeId : null;
    }
    const agent = agentId ? await findAgent(db, blocker.companyId, agentId) : null;
    // One param, and only when there is a name to pass: `blockedFallback.agent` in en.json owns the words for "no name".
    const name = agent?.name ?? (typeof blocker.params.agent === "string" ? blocker.params.agent : null);
    return { agentId, params: name ? { agent: name } : {} };
  }

  /** One record per action: the cause, what was done, and the code and params the task's new sentence renders from. */
  async function record(input: { companyId: string; taskId: string | null; runId: string | null; agentId: string | null; cause: BlockedReasonCode; action: SupervisorActionKind; code: BlockedReasonCode; params: BlockedReasonParams }): Promise<void> {
    await repo.insertAction(db, { id: newId(), companyId: input.companyId, taskId: input.taskId, runId: input.runId, agentId: input.agentId, cause: input.cause, action: input.action, code: input.code, params: input.params });
    if (input.taskId) {
      // The task's sentence becomes what the supervisor did, so the operator reads the outcome rather than the stall.
      await deps.blockers.block(null, { companyId: input.companyId, taskId: input.taskId, cause: input.code, params: input.params, ...(input.runId ? { runId: input.runId } : {}) });
      await insertActivity(db, { id: newId(), companyId: input.companyId, taskId: input.taskId, actorKind: null, actorId: null, kind: "supervisor_action", data: { cause: input.cause, action: input.action, code: input.code, params: input.params, ...(input.runId ? { runId: input.runId } : {}) } });
    }
    deps.log.info("supervisor acted", { companyId: input.companyId, taskId: input.taskId, cause: input.cause, action: input.action, code: input.code });
  }

  /**
   * A wake the queue refused (the agent is paused, has an error, has no harness) means the supervisor could not act
   * after all. The refusal has already written the true sentence on the task; claiming a retry on top of it would be
   * the one thing a stall sentence must never be — a promise that is not kept. Nothing is recorded, so nothing in the
   * ledger says the system did something it did not do.
   */
  function unableToAct(blocker: BlockerRow, refusedCode: BlockedReasonCode | null): boolean {
    if (refusedCode === null) return false;
    deps.log.info("supervisor could not act: the wake was refused", { companyId: blocker.companyId, taskId: blocker.taskId, cause: blocker.cause, refused: refusedCode });
    return true;
  }

  return {
    /** Registered as a 60 s runtime phase. One pass over the open blockers it owns, plus the held-reservation drain. */
    async sweep(now = new Date()): Promise<{ acted: number; reservationsReleased: number }> {
      let acted = 0;
      for (const blocker of await listOpenBlockersByCause(db, HANDLED, 100)) {
        const { agentId, params } = await subject(blocker);
        const base = { companyId: blocker.companyId, taskId: blocker.taskId, runId: blocker.runId, agentId };

        if (blocker.cause === "retry_exhausted") {
          // One more attempt after a cool-down, once per run; if that one failed too, say so and stop.
          if (now.getTime() - blocker.since.getTime() < RETRY_COOLDOWN_MS) continue;
          if (!blocker.runId) continue;
          if ((await repo.countActionsForRun(db, blocker.runId, "retry_exhausted")) >= MAX_RETRIES_PER_RUN) continue;
          if ((await repo.countActionsForTask(db, blocker.taskId, "retry_exhausted")) >= MAX_RETRIES_PER_RUN) {
            // The detail is passed only when there is a readable clause to pass; en.json's fallback owns the rest.
            await record({ ...base, cause: "retry_exhausted", action: "retried", code: "supervisor_retried_failed", params: { ...params, ...detailParam(typeof blocker.params.detail === "string" ? blocker.params.detail : null) } });
            acted += 1;
            continue;
          }
          const retry = await deps.runs.retryNow(blocker.companyId, blocker.runId, null);
          if (unableToAct(blocker, retry.refused?.code ?? null)) continue;
          await record({ ...base, cause: "retry_exhausted", action: "retried", code: "supervisor_retried", params });
          acted += 1;
          continue;
        }

        if (blocker.cause === "orphaned") {
          // A run row that says running with no process in this server. One that is really in flight is left alone.
          if (!blocker.runId) continue;
          const run = await findRunById(db, blocker.runId);
          if (!run || (run.status !== "running" && run.status !== "queued")) continue;
          if (deps.executor.isInflight(blocker.runId)) continue;
          const { retried } = await deps.recovery.reconcileOrphans(blocker.runId);
          // An orphan is retried once; past that the finalizer has already written the true stall and the retry policy owns it.
          if (retried === 0) {
            deps.log.info("supervisor reconciled an orphan that cannot be retried again", { companyId: blocker.companyId, taskId: blocker.taskId, runId: blocker.runId });
            continue;
          }
          await record({ ...base, cause: "orphaned", action: "reconciled", code: "supervisor_reconciled", params });
          acted += 1;
          continue;
        }

        if (blocker.cause === "stranded") {
          // Clear the lock and ask the agent to pick it up once more; a second stranding is a question for the operator.
          if ((await repo.countActionsForTask(db, blocker.taskId, "stranded")) >= MAX_RELEASES_PER_TASK) continue;
          if (!agentId) continue; // nothing to hand the task back to
          await deps.agentApi.forceRelease(blocker.companyId, blocker.taskId, null, false);
          // `continuation` and not `manual`: "The operator woke you" would be false, and the continuation wake word says
          // exactly what this is — finish what you started or say what blocks you. It counts as a continuation run too,
          // so the executor's own no-progress bound stays the bound.
          const woke = await deps.wakes.enqueue(null, { companyId: blocker.companyId, agentId, taskId: blocker.taskId, reason: "continuation", detail: `supervisor:${blocker.id}`, requestedBy: null, payload: { supervisorReleasedBlockerId: blocker.id } });
          if (unableToAct(blocker, woke.kind === "refused" ? woke.code : null)) continue;
          await record({ ...base, agentId, cause: "stranded", action: "released_and_rewoke", code: "supervisor_released", params });
          acted += 1;
          continue;
        }

        if (blocker.cause === "provider_quota") {
          // The predicate: a run still `scheduled_retry` whose `retryAt` is more than the grace period in the past.
          // That is a promotion the scheduler lost; a retry time still ahead (or a run already promoted, retried or
          // failed) is the runtime's own business, and retrying it here would double-retry work already in hand.
          if (!blocker.runId) continue;
          const run = await findRunById(db, blocker.runId);
          if (!run || run.status !== "scheduled_retry" || !run.retryAt) continue;
          if (now.getTime() - run.retryAt.getTime() <= QUOTA_GRACE_MS) continue;
          const retry = await deps.runs.retryNow(blocker.companyId, blocker.runId, null);
          if (unableToAct(blocker, retry.refused?.code ?? null)) continue;
          await record({ ...base, cause: "provider_quota", action: "waited_and_rewoke", code: "supervisor_quota_cleared", params });
          acted += 1;
        }
      }
      // A reservation whose run is terminal holds budget nothing will ever spend: the one case the finish hook cannot
      // cover, because the process died between the terminal status and the hook that settles it.
      let reservationsReleased = 0;
      for (const row of await listHeldForTerminalRuns(db, 100)) {
        reservationsReleased += await releaseForRun(db, row.runId);
      }
      if (reservationsReleased > 0) deps.log.info("supervisor released budget held by terminal runs", { reservationsReleased });
      return { acted, reservationsReleased };
    },

    async list(companyId: string): Promise<SupervisorActionList> {
      return { items: (await repo.listActions(db, companyId)).map(repo.toSupervisorAction) };
    },
  };
}

export type SupervisorService = ReturnType<typeof createSupervisorService>;
