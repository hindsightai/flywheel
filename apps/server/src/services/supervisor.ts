import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { agents, businessFunctions, newId, runs, supervisorActions, taskActivity, taskBlockers, tasks, teams, type Database } from "@hindsight-os/db";
import { isRequestWait, NEEDS_YOU_CODES, type BlockedReasonCode, type BlockedReasonParams, type SupervisorActionKind } from "@hindsight-os/shared";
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

/** Three finished runs in a row that moved nothing: the executor's two continuations, then one more. */
export const UNPRODUCTIVE_RUNS = 3;
/** The codes of "Needs you" that the page reads. A finding of the removed agent is left out. */
const PAGED_NEEDS_YOU_CODES: BlockedReasonCode[] = NEEDS_YOU_CODES.filter((code) => code !== "supervisor_finding");

/** A page lists at most this many tasks. */
export const PAGE_STALLS = 20;
/** A stop this old, with no activity of a person since, pages the lead. */
export const PAGE_AFTER_MINUTES = 30;
/** The most pages that 1 lead gets in an hour. */
export const MAX_PAGES_PER_HOUR = 4;
/** A live run silent this long is worth a look. */
export const SILENT_RUN_MS = 10 * 60_000;

/** The four causes the supervisor owns. Everything else on a task is the operator's or the runtime's own. */
/**
 * `restart_stopped` sits beside `retry_exhausted` and is handled by the same branch. A restart that stopped a run
 * twice is the one stall the supervisor is most able to clear: nothing is wrong with the agent, and one more
 * attempt after the cool-down is the whole answer. Left out, it would page the Boss and wait for him.
 */
const HANDLED: readonly BlockedReasonCode[] = ["retry_exhausted", "restart_stopped", "orphaned", "stranded", "provider_quota"];

export function createSupervisorService(deps: SupervisorServiceDeps) {
  const { db } = deps;

  /** Of these tasks, the ones in the team: by the team of their business function, or by their assignee's when they have none. */
  async function tasksInTeam(companyId: string, teamId: string, taskIds: string[]): Promise<Set<string>> {
    if (taskIds.length === 0) return new Set();
    const rows = await db
      .select({ id: tasks.id })
      .from(tasks)
      .leftJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
      .leftJoin(agents, eq(agents.id, tasks.assigneeId))
      .where(and(eq(tasks.companyId, companyId), inArray(tasks.id, taskIds), sql`coalesce(${businessFunctions.teamId}, ${agents.teamId}) = ${teamId}`));
    return new Set(rows.map((row) => row.id));
  }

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
      await this.pageLeads(now);
      return { acted, reservationsReleased };
    },

    /**
     * The job pages the active lead of each team about the tasks of that team that do not move. A task is in a team
     * when its business function is, or, with no function, when its assignee is. The page lists 4 kinds of stop: a
     * "Needs you" stop older than `PAGE_AFTER_MINUTES` with no activity of a person since, 3 runs in a row with no
     * progress, a live run silent for 10 minutes, and an agent of the team in error that long. A lead gets at most
     * `MAX_PAGES_PER_HOUR` pages an hour, of at most `PAGE_STALLS` tasks, and a task is listed 1 time an hour. A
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
        // Needs-you stalls the operator has left alone.
        const aged = await db.select({ blocker: taskBlockers, identifier: tasks.identifier }).from(taskBlockers).innerJoin(tasks, eq(tasks.id, taskBlockers.taskId)).where(and(eq(taskBlockers.companyId, companyId), isNull(taskBlockers.resolvedAt), inArray(taskBlockers.cause, PAGED_NEEDS_YOU_CODES), lt(taskBlockers.since, threshold), isNull(tasks.conversationAgentId))).limit(100);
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
        const agentStalls: Array<{ agent: string; cause: string }> = [];
        for (const a of await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.status, "active"), eq(agents.teamId, teamId)))) {
          if (a.lastError && a.updatedAt < threshold) agentStalls.push({ agent: a.name, cause: "agent_error" });
        }
        for (const r of await db.select().from(runs).where(and(eq(runs.companyId, companyId), eq(runs.status, "running")))) {
          const last = r.lastOutputAt ?? r.startedAt ?? r.createdAt;
          if (now.getTime() - last.getTime() > SILENT_RUN_MS && r.taskId) {
            const [t] = await db.select({ identifier: tasks.identifier }).from(tasks).where(eq(tasks.id, r.taskId)).limit(1);
            if (t && !stalls.some((s) => s.taskId === r.taskId)) stalls.push({ taskId: r.taskId, taskIdentifier: t.identifier, cause: "silent_run", stoppedForMinutes: Math.floor((now.getTime() - last.getTime()) / 60_000) });
          }
        }
        // The newest time each task was listed, from the pages of the last hour.
        const lastListed = new Map<string, Date>();
        for (const row of await db.select({ taskIds: sql<string | null>`${supervisorActions.params}->>'taskIds'`, at: supervisorActions.createdAt }).from(supervisorActions).where(and(ownPages, gte(supervisorActions.createdAt, new Date(now.getTime() - 3_600_000))))) {
          for (const id of (row.taskIds ?? "").split(",")) if (id && (!lastListed.has(id) || lastListed.get(id)! < row.at)) lastListed.set(id, row.at);
        }
        const listedThisHour = (taskId: string) => (lastListed.get(taskId) ?? new Date(0)) >= new Date(now.getTime() - 3_600_000);
        const inTeam = await tasksInTeam(companyId, teamId, stalls.map((s) => s.taskId));
        // Only the person answers a request. A page to the lead about one wakes a lead that can do nothing.
        const fresh = stalls.filter((s) => inTeam.has(s.taskId) && !isRequestWait(s.cause as BlockedReasonCode) && !listedThisHour(s.taskId)).slice(0, PAGE_STALLS);
        if (fresh.length === 0 && agentStalls.length === 0) continue;
        const payload = { stalls: fresh.map((s) => ({ taskIdentifier: s.taskIdentifier, cause: s.cause, stoppedForMinutes: s.stoppedForMinutes })), agents: agentStalls };
        const outcome = await deps.wakes.enqueue(null, { companyId, agentId: lead.id, taskId: null, reason: "supervision", detail: `page:${now.toISOString()}`, requestedBy: null, payload });
        if (outcome.kind === "refused") {
          deps.log.info("supervisor could not page a lead", { companyId, lead: lead.id, code: outcome.code });
          continue;
        }
        await repo.insertAction(db, { id: newId(), companyId, taskId: null, runId: null, agentId: lead.id, cause: "supervisor_judgement", action: "paged", code: "supervisor_paged", params: { agent: lead.name, count: fresh.length, taskIds: fresh.map((s) => s.taskId).join(",") }, createdAt: now });
        paged += 1;
        deps.log.info("supervisor paged", { companyId, lead: lead.id, stalls: fresh.length });
      }
      return paged;
    },
  };
}

export type SupervisorService = ReturnType<typeof createSupervisorService>;
