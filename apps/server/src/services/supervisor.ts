import { reserveReviewRecovery } from "./review-handoff-recovery-budget";
import { and, desc, eq, gte, inArray, isNull, lt, ne, notExists, notInArray, sql } from "drizzle-orm";
import { agents, businessFunctions, newId, requestReviewObligations, requestThreads, runs, supervisorActions, taskActivity, taskBlockers, tasks, teams, workProducts, type Database, type Executor } from "@hindsightai/db";
import { isRequestWait, NEEDS_YOU_CODES, type BlockedReasonCode, type BlockedReasonParams, type SupervisorActionKind } from "@hindsightai/shared";
import { retryOnLockConflict } from "../db/errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { listHeldForTerminalRuns, releaseForRun } from "../repos/budget-reservations";
import { nextReviewHandoffStall } from "../repos/review-handoff-stalls";
import { findRunById } from "../repos/runs";
import { failedReviewPage, lastReviewReply, reviewEscalations, reviewRecoveryAttempts, scanStalledReviews, stalledReviews } from "../repos/stalled-reviews";
import * as repo from "../repos/supervisor-actions";
import { currentDeliverableRevisionOfTask } from "../repos/work-product-reads";
import { insertActivity } from "../repos/task-activity";
import { listOpenBlockersByCause, type BlockerRow } from "../repos/task-blockers";
import { findTask, lockTask, outsideAgentCapacityWait } from "../repos/tasks";
import { detailParam } from "../runtime/detail";
import type { Executor as RunExecutor } from "../runtime/executor";
import type { Recovery } from "../runtime/recovery";
import type { RunService } from "../runtime/runs";
import type { AgentApiService } from "./agent-api";
import type { BlockerService } from "./blockers";
import type { StageMoves } from "./stage-moves";
import type { TaskHoldSeam, TaskService } from "./tasks";
import { createCodexShellRecovery } from "./codex-shell-recovery";
import { repairStrandedBrowser } from "./browser-capacity";
import { recoverPlanContinuations } from "./getting-started";
import { recoverFinalStageChecks } from "./final-stage-recovery";
import type { WakeService } from "./wakes";

/** The bounds of the job. After each one, a longer wait tells the person nothing new. */
export const RETRY_COOLDOWN_MS = 10 * 60_000;
export const QUOTA_GRACE_MS = 10 * 60_000;
/** Per run for a retry, per task for a release: the job acts 1 time, and then the person decides. */
export const MAX_RETRIES_PER_RUN = 1;
export const MAX_RELEASES_PER_TASK = 1;

export interface SupervisorServiceDeps {
  holds?: TaskHoldSeam;
  db: Database;
  log: Logger;
  blockers: BlockerService;
  runs: Pick<RunService, "retryNow">;
  tasks: Pick<TaskService, "repairReciprocalRevisions" | "unblockStatus">;
  codexShellHealthy?(companyId: string, agentId: string, taskId: string): Promise<boolean>;
  stageMoves: Pick<StageMoves, "resumePreparedHandoff">;
  recovery: Pick<Recovery, "reconcileOrphans">;
  executor: Pick<RunExecutor, "isInflight">;
  agentApi: Pick<AgentApiService, "forceRelease">;
  /** The stranded release hands the task back and asks the agent to pick it up again; without the wake, "started again" would be a lie. */
  wakes: Pick<WakeService, "enqueue" | "promoteDeferred" | "refusalFor">;
}

/** Three finished runs in a row that moved nothing: the executor's two continuations, then one more. */
export const UNPRODUCTIVE_RUNS = 3;

/** A page lists at most this many tasks. */
export const PAGE_STALLS = 20;
/** A stop this old, with no activity of a person since, pages the lead. */
export const PAGE_AFTER_MINUTES = 30;
/** The most pages that 1 lead gets in an hour. */
export const MAX_PAGES_PER_HOUR = 4;
/** A live run silent this long is worth a look. */
export const SILENT_RUN_MS = 10 * 60_000;

/**
 * The 5 causes that the job clears. The person or the runtime clears each other cause of a task.
 *
 * The job handles `restart_stopped` as it handles `retry_exhausted`. A restart stopped the run 2 times, and nothing
 * is wrong with the agent. 1 more attempt after the cool-down clears it. Without this cause in the list, the task
 * waits for the person.
 */
const HANDLED: readonly BlockedReasonCode[] = ["retry_exhausted", "restart_stopped", "orphaned", "stranded", "provider_quota"];

export function createSupervisorService(deps: SupervisorServiceDeps) {
  const { db } = deps;
  const recoverShellTasks = createCodexShellRecovery(deps);

  /** Of these tasks, the ones in the team: by the team of their business function, or by their assignee's when they have none. */
  async function tasksInTeam(companyId: string, teamId: string, taskIds: string[]): Promise<Set<string>> {
    if (taskIds.length === 0) return new Set();
    const rows = await db
      .select({ id: tasks.id })
      .from(tasks)
      .leftJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
      .leftJoin(agents, eq(agents.id, tasks.assigneeId))
      .where(and(eq(tasks.companyId, companyId), inArray(tasks.id, taskIds), outsideAgentCapacityWait, sql`coalesce(${businessFunctions.teamId}, ${tasks.teamId}, ${agents.teamId}) = ${teamId}`));
    return new Set(rows.map((row) => row.id));
  }

  /**
   * The agent of the stall: the agent of the run when the stall has a run, or the assignee of the task. The job
   * cannot act on a stall that has neither.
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
      // The task's sentence becomes what the job did. The person reads the outcome in place of the stall.
      await deps.blockers.block(null, { companyId: input.companyId, taskId: input.taskId, cause: input.code, params: input.params, ...(input.runId ? { runId: input.runId } : {}) });
      await insertActivity(db, { id: newId(), companyId: input.companyId, taskId: input.taskId, actorKind: null, actorId: null, kind: "supervisor_action", data: { cause: input.cause, action: input.action, code: input.code, params: input.params, ...(input.runId ? { runId: input.runId } : {}) } });
    }
    deps.log.info("supervisor acted", { companyId: input.companyId, taskId: input.taskId, cause: input.cause, action: input.action, code: input.code });
  }

  /**
   * The queue refuses a wake when the agent is paused, has an error or has no harness. The job then did not act.
   * The refusal wrote the true sentence on the task. The job records nothing, so the record holds no act that did
   * not happen.
   */
  function unableToAct(blocker: BlockerRow, refusedCode: BlockedReasonCode | null): boolean {
    if (refusedCode === null) return false;
    deps.log.info("supervisor could not act: the wake was refused", { companyId: blocker.companyId, taskId: blocker.taskId, cause: blocker.cause, refused: refusedCode });
    return true;
  }

  async function pageLead(tx: Executor, lead: { companyId: string; id: string }, now: Date,
    detail: string, payload: Record<string, unknown>, params: BlockedReasonParams, taskId: string | null = null,
  ): Promise<boolean> {
    // Both general pages and review escalation use the same lead's allotment.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`supervisor-page:${lead.id}`}, 0))`);
    const [last] = await tx.select({ at: supervisorActions.createdAt }).from(supervisorActions).where(and(
      eq(supervisorActions.companyId, lead.companyId), eq(supervisorActions.agentId, lead.id), eq(supervisorActions.action, "paged"),
    )).orderBy(desc(supervisorActions.createdAt)).limit(1);
    if (last && now.getTime() - last.at.getTime() < 3_600_000 / MAX_PAGES_PER_HOUR) return false;
    const outcome = await deps.wakes.enqueue(tx, {
      companyId: lead.companyId, agentId: lead.id, taskId: null, reason: "supervision", detail, requestedBy: null, payload,
    });
    if (outcome.kind === "refused") {
      deps.log.info("supervisor could not page a lead", { companyId: lead.companyId, lead: lead.id, code: outcome.code });
      if (!taskId) return false;
    } else if (outcome.kind !== "enqueued") return false;
    await repo.insertAction(tx, {
      id: newId(), companyId: lead.companyId, taskId, runId: null, agentId: lead.id, cause: "supervisor_judgement",
      action: "paged", code: outcome.kind === "enqueued" ? "supervisor_paged" : "supervisor_retried_failed",
      params: { ...params, ...(taskId && outcome.wake ? { pageWakeId: outcome.wake.id } : {}) }, createdAt: now,
    });
    return outcome.kind === "enqueued";
  }

  async function recoverStalledReviews(now: Date): Promise<number> {
    const retryBefore = new Date(now.getTime() - RETRY_COOLDOWN_MS);
    let acted = 0;
    for await (const candidate of scanStalledReviews(db, retryBefore)) {
      const count = await retryOnLockConflict(() => db.transaction(async (tx) => {
        // Match the approval writer's lock order. The thread lock also serializes replies and concurrent scans.
        const revision = await currentDeliverableRevisionOfTask(tx, candidate.companyId, candidate.taskId, { lock: true });
        if (revision?.revisionId !== candidate.revisionId || revision.workProductId !== candidate.workProductId) return 0;
        if (!(await lockTask(tx, candidate.companyId, candidate.taskId))) return 0;
        await tx.select({ id: requestThreads.id }).from(requestThreads)
          .where(and(eq(requestThreads.companyId, candidate.companyId), eq(requestThreads.id, candidate.threadId))).for("update");
        await tx.select({ id: requestReviewObligations.threadId }).from(requestReviewObligations)
          .where(eq(requestReviewObligations.threadId, candidate.threadId)).for("update");
        const [review] = await stalledReviews(tx, retryBefore, { threadId: candidate.threadId });
        if (!review || review.episode !== candidate.episode) return 0;
        const attempts = await reviewRecoveryAttempts(tx, review.companyId, review.taskId, review.episode);
        const params = { reviewEpisode: review.episode, threadId: review.threadId, revisionId: review.revisionId };
        const context = {
          threadId: review.threadId, workProductId: review.workProductId, stageId: review.stageId, revisionId: review.revisionId, ...(review.handoff && { intent: review.handoff.intent, expectedAttemptId: review.handoff.attemptId, expectedOwnerMessageId: review.handoff.ownerMessageId }), subject: review.subject, taskIdentifier: review.identifier,
        };

        const handoffReservation = review.handoff ? await reserveReviewRecovery(tx, {
          companyId: review.companyId, id: review.threadId, ownerAgentId: review.ownerAgentId, handoff: review.handoff,
        }, deps.wakes, now) : null;
        if (review.handoff && !handoffReservation) return 0;
        if (!review.handoff && attempts > MAX_RETRIES_PER_RUN) {
          if (!review.teamId) return 0;
          const pages = await reviewEscalations(tx, review.companyId, review.taskId, review.episode);
          if (pages.length > MAX_RETRIES_PER_RUN) return 0;
          const [lastPage] = pages;
          if (lastPage && lastPage.code !== "supervisor_retried_failed" &&
            (!lastPage.wakeId || !(await failedReviewPage(tx, review.companyId, lastPage.wakeId)))) return 0;
          const [lead] = await tx.select({ id: agents.id, companyId: agents.companyId, name: agents.name }).from(teams)
            .innerJoin(agents, and(eq(agents.id, teams.leadAgentId), eq(agents.companyId, teams.companyId), eq(agents.status, "active")))
            .where(and(eq(teams.companyId, review.companyId), eq(teams.id, review.teamId)));
          if (!lead) return 0;
          return Number(await pageLead(tx, lead, now, `review:${review.threadId}:${review.episode}:page:${pages.length + 1}`, {
            stalls: [{ taskIdentifier: review.identifier, cause: "missing_review_approval" }],
            reviewRecovery: { ...context, subject: review.recipientUserId ? null : review.subject, escalated: true },
          }, { ...params, agent: lead.name, count: 1, taskIds: review.taskId }, review.taskId));
        }

        const lastReply = await lastReviewReply(tx, review.companyId, review.threadId);
        const wake = await deps.wakes.enqueue(tx, {
          companyId: review.companyId, agentId: review.ownerAgentId, taskId: review.taskId, reason: "continuation",
          detail: `review:${review.threadId}:${review.revisionId}:${review.episode}:${attempts + 1}${handoffReservation?.generation ? ":" + handoffReservation.generation : ""}`,
          requestedBy: null, payload: { reviewRecovery: { ...context, lastReply, ...(review.handoff?.documentReview && { documentReviewInteractionId: review.interactionId }) } },
        });
        if (wake.kind === "duplicate" || wake.kind === "ignored") return 0;
        // A refused wake still spends an attempt. A paused or misconfigured agent should page the lead eventually.
        await repo.insertAction(tx, {
          id: newId(), companyId: review.companyId, taskId: review.taskId, runId: null, agentId: review.ownerAgentId,
          cause: "supervisor_judgement", action: "retried", code: wake.kind === "refused" ? "supervisor_retried_failed" : "supervisor_retried",
          params, createdAt: now,
        });
        return wake.kind === "refused" ? 0 : 1;
      }));
      acted += count;
    }
    return acted;
  }

  return {
    recoverShellTasks,
    /** Registered as a 60 s runtime phase. One pass over the open blockers it owns, plus the held-reservation drain. */
    async sweep(now = new Date()): Promise<{ acted: number; reservationsReleased: number }> {
      let acted = await recoverShellTasks(now);
      for (const blocker of await listOpenBlockersByCause(db, HANDLED, 100)) {
        const { agentId, params } = await subject(blocker);
        const base = { companyId: blocker.companyId, taskId: blocker.taskId, runId: blocker.runId, agentId };

        if (blocker.cause === "retry_exhausted" || blocker.cause === "restart_stopped") {
          // One more attempt after a cool-down, once per run; if that one failed too, say so and stop. The count is
          // kept under the stall's own cause, so a restart and an exhausted retry chain hold separate budgets.
          const cause = blocker.cause;
          if (now.getTime() - blocker.since.getTime() < RETRY_COOLDOWN_MS) continue;
          if (!blocker.runId) continue;
          if ((await repo.countActionsForRun(db, blocker.runId, cause)) >= MAX_RETRIES_PER_RUN) continue;
          if ((await repo.countActionsForTask(db, blocker.taskId, cause)) >= MAX_RETRIES_PER_RUN) {
            // The detail is passed only when there is a readable clause to pass; en.json's fallback owns the rest.
            await record({ ...base, cause, action: "retried", code: "supervisor_retried_failed", params: { ...params, ...detailParam(typeof blocker.params.detail === "string" ? blocker.params.detail : null) } });
            acted += 1;
            continue;
          }
          const retry = await deps.runs.retryNow(blocker.companyId, blocker.runId, null);
          if (unableToAct(blocker, retry.refused?.code ?? null)) continue;
          await record({ ...base, cause, action: "retried", code: "supervisor_retried", params });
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
          if (await repairStrandedBrowser(db, deps.wakes, blocker)) continue;
          // Clear the lock and ask the agent to pick it up once more; a second stranding is a question for the person.
          if ((await repo.countActionsForTask(db, blocker.taskId, "stranded")) >= MAX_RELEASES_PER_TASK) continue;
          if (!agentId) continue; // nothing to hand the task back to
          await deps.agentApi.forceRelease(blocker.companyId, blocker.taskId, null, false);
          // The reason is `continuation`, because nobody woke the agent by hand. The fact of that reason says that the
          // last run ended and did not change the task. It counts as a continuation run too, so the executor's own
          // no-progress bound stays the bound.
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
      acted += await deps.tasks.repairReciprocalRevisions();
      acted += await recoverStalledReviews(now);
      acted += await recoverPlanContinuations(db, deps.wakes);
      const waiting = await db.selectDistinct({ companyId: workProducts.companyId, id: workProducts.id })
        .from(workProducts).innerJoin(tasks, eq(tasks.workProductId, workProducts.id))
        .innerJoin(businessFunctions, eq(businessFunctions.id, workProducts.businessFunctionId))
        .where(and(isNull(workProducts.sentOutAt), isNull(workProducts.closedAt),
          ne(businessFunctions.status, "paused"), eq(tasks.waitsForStage, true), eq(tasks.status, "backlog"),
          notExists(db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.workProductId, workProducts.id),
            eq(tasks.waitsForStage, false), notInArray(tasks.status, ["done", "cancelled"]))))));
      for (const work of waiting) {
        if (await retryOnLockConflict(() => db.transaction(tx => deps.stageMoves.resumePreparedHandoff(tx, work.companyId, work.id)))) acted++;
      }
      acted += await recoverFinalStageChecks(db, deps.wakes, deps.blockers, now, deps.holds);
      await this.pageLeads(now);
      return { acted, reservationsReleased };
    },

    /**
     * The job pages the active lead of each team about the tasks of that team that do not move. A task is in a team
     * when its business function is, or, with no function, when its assignee is. The page lists 4 kinds of stop: a
     * "Needs you" stop older than `PAGE_AFTER_MINUTES` with no activity of a person since, 3 runs in a row with no
     * progress, a live run silent for 10 minutes, and an agent of the team in error that long. A lead gets at most
     * `MAX_PAGES_PER_HOUR` pages an hour, of at most `PAGE_STALLS` tasks. A task or an agent is listed 1 time an hour. A
     * conversation task and a request that waits on the person are never listed: only the person answers them.
     * Six battlecards went out while the three tasks that tracked them sat open, and no agent was ever woken to close them.
     */
    async pageLeads(now = new Date()): Promise<number> {
      const leads = await db.select({ agent: agents, teamId: teams.id }).from(teams).innerJoin(agents, eq(agents.id, teams.leadAgentId)).where(eq(agents.status, "active"));
      let paged = 0;
      for (const { agent: lead, teamId } of leads) {
        const companyId = lead.companyId;
        const gapMs = Math.floor(3_600_000 / MAX_PAGES_PER_HOUR);
        // A lead's bound is its own: the lead of one team does not wait on a page another lead got.
        const ownPages = and(eq(supervisorActions.companyId, companyId), eq(supervisorActions.action, "paged"), eq(supervisorActions.agentId, lead.id));
        const [lastPage] = await db.select({ at: supervisorActions.createdAt, params: supervisorActions.params }).from(supervisorActions).where(ownPages).orderBy(desc(supervisorActions.createdAt)).limit(1);
        if (lastPage && now.getTime() - lastPage.at.getTime() < gapMs) continue;
        const stalls: Array<{ taskId: string; taskIdentifier: string; cause: string; stoppedForMinutes: number }> = [];
        const threshold = new Date(now.getTime() - PAGE_AFTER_MINUTES * 60_000);
        const handoff = await retryOnLockConflict(() => db.transaction(async tx => {
          // Read the evidence and enqueue together so a concurrent send-back or sweep has a serial order.
          const stall = await nextReviewHandoffStall(tx, companyId, teamId, threshold, UNPRODUCTIVE_RUNS);
          if (!stall) return null;
          const { episode, ...evidence } = stall;
          return pageLead(tx, lead, now, `handoff:${episode}`, {
            stalls: [{ ...evidence, cause: "stalled_review_handoff" }],
          }, { handoffEpisode: episode, agent: lead.name, count: 1, taskIds: [evidence.taskId, evidence.blockedTaskId].join(",") }, evidence.taskId);
        }, { isolationLevel: "serializable" }));
        if (handoff !== null) {
          if (handoff) paged += 1;
          continue;
        }
        // An exhausted continuation has no outstanding request, but the lead should still investigate it.
        const aged = await db.select({ blocker: taskBlockers, identifier: tasks.identifier }).from(taskBlockers).innerJoin(tasks, eq(tasks.id, taskBlockers.taskId)).where(and(eq(taskBlockers.companyId, companyId), isNull(taskBlockers.resolvedAt), inArray(taskBlockers.cause, [...NEEDS_YOU_CODES, "awaiting_reply"]), lt(taskBlockers.since, threshold), notInArray(tasks.status, ["done", "cancelled"]), isNull(tasks.conversationAgentId))).limit(100);
        for (const { blocker, identifier } of aged) {
          const [touched] = await db.select({ n: sql<number>`count(*)` }).from(taskActivity).where(and(eq(taskActivity.taskId, blocker.taskId), eq(taskActivity.actorKind, "user"), gte(taskActivity.createdAt, blocker.since)));
          if (Number(touched?.n ?? 0) > 0) continue;
          stalls.push({ taskId: blocker.taskId, taskIdentifier: identifier, cause: blocker.cause, stoppedForMinutes: Math.floor((now.getTime() - blocker.since.getTime()) / 60_000) });
        }
        // Three no-progress runs in a row on an open task.
        const streaks = await db
          .select({ taskId: runs.taskId, identifier: tasks.identifier, outcomes: sql<string[]>`(array_agg(${runs.outcome} order by ${runs.createdAt} desc))[1:${UNPRODUCTIVE_RUNS}]` })
          .from(runs)
          .innerJoin(tasks, eq(tasks.id, runs.taskId))
          .where(and(eq(runs.companyId, companyId), inArray(runs.status, ["completed", "failed"]), inArray(tasks.status, ["todo", "in_progress", "blocked", "in_review", "triage", "backlog"]), isNull(tasks.conversationAgentId)))
          .groupBy(runs.taskId, tasks.identifier);
        for (const row of streaks) {
          if (!row.taskId || row.outcomes.length < UNPRODUCTIVE_RUNS || !row.outcomes.every((o) => o === "no_progress")) continue;
          if (stalls.some((s) => s.taskId === row.taskId)) continue;
          stalls.push({ taskId: row.taskId, taskIdentifier: row.identifier, cause: "unproductive_streak", stoppedForMinutes: 0 });
        }
        // Agents in error that long, and live runs silent that long.
        const agentStalls: Array<{ agentId: string; agent: string; cause: string }> = [];
        for (const a of await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.status, "active"), eq(agents.teamId, teamId)))) {
          if (a.lastError && a.updatedAt < threshold) agentStalls.push({ agentId: a.id, agent: a.name, cause: "agent_error" });
        }
        for (const r of await db.select().from(runs).where(and(eq(runs.companyId, companyId), eq(runs.status, "running")))) {
          const last = r.lastOutputAt ?? r.startedAt ?? r.createdAt;
          if (now.getTime() - last.getTime() > SILENT_RUN_MS && r.taskId) {
            const [t] = await db.select({ identifier: tasks.identifier }).from(tasks).where(and(eq(tasks.id, r.taskId), notInArray(tasks.status, ["done", "cancelled"]))).limit(1);
            if (t && !stalls.some((s) => s.taskId === r.taskId)) stalls.push({ taskId: r.taskId, taskIdentifier: t.identifier, cause: "silent_run", stoppedForMinutes: Math.floor((now.getTime() - last.getTime()) / 60_000) });
          }
        }
        // Each task and each agent that a page of the last hour listed.
        const listedThisHour = new Set<string>();
        for (const row of await db.select({ taskIds: sql<string | null>`${supervisorActions.params}->>'taskIds'`, agentIds: sql<string | null>`${supervisorActions.params}->>'agentIds'` }).from(supervisorActions).where(and(ownPages, gte(supervisorActions.createdAt, new Date(now.getTime() - 3_600_000))))) {
          for (const id of [...(row.taskIds ?? "").split(","), ...(row.agentIds ?? "").split(",")]) if (id) listedThisHour.add(id);
        }
        const inTeam = await tasksInTeam(companyId, teamId, stalls.map((s) => s.taskId));
        // Only the person answers a request. A page to the lead about one wakes a lead that can do nothing.
        const fresh = stalls.filter((s) => inTeam.has(s.taskId) && !isRequestWait(s.cause as BlockedReasonCode) && !listedThisHour.has(s.taskId)).slice(0, PAGE_STALLS);
        const freshAgents = agentStalls.filter((a) => !listedThisHour.has(a.agentId));
        if (fresh.length === 0 && freshAgents.length === 0) continue;
        const payload = { stalls: fresh.map((s) => ({ taskIdentifier: s.taskIdentifier, cause: s.cause, stoppedForMinutes: s.stoppedForMinutes })), agents: freshAgents.map((a) => ({ agent: a.agent, cause: a.cause })) };
        const sent = await db.transaction((tx) => pageLead(tx, lead, now, `page:${now.toISOString()}`, payload, {
          agent: lead.name, count: fresh.length, taskIds: fresh.map((s) => s.taskId).join(","), agentIds: freshAgents.map((a) => a.agentId).join(","),
        }));
        if (!sent) continue;
        paged += 1;
        deps.log.info("supervisor paged", { companyId, lead: lead.id, stalls: fresh.length });
      }
      return paged;
    },
  };
}

export type SupervisorService = ReturnType<typeof createSupervisorService>;
