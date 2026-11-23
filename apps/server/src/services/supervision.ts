import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { holdsTaskSql } from "../repos/interactions";
import { agentWakeupRequests, agents, newId, projects, runEvents, runs, supervisorActions, supervisorFindings, supervisorLimits, taskActivity, taskBlockers, taskComments, taskInteractions, tasks, type Database } from "@hindsight-os/db";
import { NEEDS_YOU_CODES, type AgentRole, type BlockedReason, type CompanySupervisionView, type LearningEvent, type LearningEventList, type PlanNode, type PlanTree, type RecordFinding, type RunOutcome, type RunStatus, type RunTranscript, type SourceTrust, type SupervisionLog, type SupervisorAction, type SupervisorActionKind, type SupervisorFinding, type SupervisorLimits, type TaskHistory, type TaskMonitor, type TaskStatus, type WakeAgentBody } from "@hindsight-os/shared";
import type { AgentPrincipal } from "../auth/current-actor";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent, listAgents, type AgentRow } from "../repos/agents";
import { findIncident } from "../repos/budget-incidents";
import { findPolicy } from "../repos/budget-policies";
import { listDocumentsByOwner } from "../repos/documents";
import { listAllChunks } from "../repos/run-logs";
import { findRun, type RunRow } from "../repos/runs";
import { insertAction, listActions, toSupervisorAction } from "../repos/supervisor-actions";
import { findTask, type TaskRow } from "../repos/tasks";
import type { RunService } from "../runtime/runs";
import type { AgentApiService } from "./agent-api";
import type { AgentService } from "./agents";
import type { BlockerService } from "./blockers";
import type { BudgetService } from "./budgets";
import type { MemoryService } from "./memory";
import { bodyForAgent } from "./trust";
import type { WakeService } from "./wakes";
import { findCompanyById } from "../repos/companies";

/** This service reads for a supervisor, who wrote none of the text. So a quarantined text stays hidden, and an outside text keeps its sentence. */
const READER_IS_NO_AUTHOR = "";

/**
 * P7: what the supervisor agent sees.
 *
 * The supervisor is an agent on the operator's harness; its judgement is the model's. What the server owes it
 * is the company in a handful of calls, sized for a model to read and bounded so a big company does not become a
 * prompt that cannot be sent: every open task with its stall and the tail of its thread, a task's whole history,
 * a run's transcript without its raw log, and the plan tree with what each part was asked and produced. Every
 * run lookup is company-scoped; nothing here reaches another company's rows.
 */
export interface SupervisionServiceDeps {
  db: Database;
  log: Logger;
  /** The acts, each an existing service call made with the supervisor as actor. Optional so the read side can be built first and tested alone. */
  agents?: Pick<AgentService, "pause" | "resume" | "clearError"> | undefined;
  runs?: Pick<RunService, "requestCancel" | "retryNow"> | undefined;
  agentApi?: Pick<AgentApiService, "forceRelease" | "reassign"> | undefined;
  budgets?: Pick<BudgetService, "resolveIncident" | "raiseAgentWithinCompany"> | undefined;
  wakes?: Pick<WakeService, "enqueue"> | undefined;
  blockers?: Pick<BlockerService, "block" | "clear"> | undefined;
  memory?: Pick<MemoryService, "retainFinding"> | undefined;
}

/** Everything the operator chose by hand holds for this long; the supervisor does not redo it. */
export const OPERATOR_CHOICE_MS = 7 * 24 * 3600_000;
/** One instruction wake per agent and task per hour, so the supervisor cannot nag. */
export const WAKE_BOUND_MS = 3600_000;
/** The roles the supervisor machinery pages. */
export const SUPERVISING_ROLES = ["supervisor"] as const satisfies readonly AgentRole[];

/**
 * The work the supervisor watches. `scheduled` is open and not started (PRD 4.4): it waits for its time, so it is not
 * stalled, and the supervisor leaves it out.
 */
const OPEN_STATUSES: TaskStatus[] = ["triage", "backlog", "todo", "in_progress", "in_review", "blocked"];
const MAX_TASKS = 200;
const THREAD_TAIL = 3;
const TAIL_CHARS = 300;
const HISTORY_RUNS = 50;
const HISTORY_THREAD = 500;
const TRANSCRIPT_EVENT_CHARS = 2000;
const TRANSCRIPT_MAX = 500;
const LOG_TAIL_BYTES = 8 * 1024;
/** The event kinds a model may read; `log` and `stderr` are the raw output and stay the operator's. */
const TRANSCRIPT_KINDS = ["status", "assistant", "tool_use", "tool_result", "usage"] as const;
const PLAN_DEPTH = 6;
const PLAN_NODES = 300;
const ASKED_CHARS = 500;

const trim = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const minutesSince = (d: Date | null, now: Date) => (d ? Math.max(0, Math.floor((now.getTime() - d.getTime()) / 60_000)) : null);

export function createSupervisionService(deps: SupervisionServiceDeps) {
  const { db } = deps;

  const nameOf = (byId: Map<string, AgentRow>, kind: string | null, id: string | null): string => {
    if (!id) return "system";
    if (kind === "user") return "operator";
    return byId.get(id)?.name ?? "an agent";
  };
  const blockedOf = (t: TaskRow): BlockedReason | null => (t.blockedReasonCode ? { code: t.blockedReasonCode as BlockedReason["code"], params: t.blockedReasonParams ?? {}, since: (t.blockedSince ?? t.updatedAt).toISOString() } : null);
  const historyRun = (r: RunRow) => ({ id: r.id, status: r.status as RunStatus, outcome: (r.outcome as RunOutcome | null) ?? null, summary: r.summary, failureCode: r.failureCode, startedAt: iso(r.startedAt), finishedAt: iso(r.finishedAt), costCents: r.costCents });

  /** The text a model reads for one event: the assistant's words, a tool call's name and arguments' keys, a tool result's shape, a status. */
  function eventText(kind: string, data: Record<string, unknown>): string {
    if (kind === "assistant") return trim(String(data.text ?? data.content ?? ""), TRANSCRIPT_EVENT_CHARS);
    if (kind === "tool_use") return trim(`${String(data.name ?? data.tool ?? "tool")}(${JSON.stringify(data.input ?? data.arguments ?? {})})`, TRANSCRIPT_EVENT_CHARS);
    if (kind === "tool_result") return trim(typeof data.text === "string" ? data.text : JSON.stringify(data.result ?? data.content ?? data), TRANSCRIPT_EVENT_CHARS);
    if (kind === "status") return trim(String(data.status ?? data.message ?? JSON.stringify(data)), 200);
    return trim(JSON.stringify(data), 200);
  }

  async function taskView(t: TaskRow, byId: Map<string, AgentRow>, projectKeys: Map<string, string>, now: Date, extras: { lastRun: RunRow | null; lastActivity: { at: Date; kind: string } | null; openQuestion: boolean; childrenOpen: number; tail: Array<{ at: Date; authorKind: string | null; authorId: string | null; body: string; sourceTrust: SourceTrust | null }> }) {
    const assignee = t.assigneeKind && t.assigneeId ? { kind: t.assigneeKind as "agent" | "user", id: t.assigneeId } : null;
    return {
      id: t.id,
      identifier: t.identifier,
      title: t.title,
      status: t.status as TaskStatus,
      assignee,
      assigneeName: assignee ? nameOf(byId, assignee.kind, assignee.id) : null,
      projectKey: t.projectId ? (projectKeys.get(t.projectId) ?? null) : null,
      parentId: t.parentTaskId,
      blockedReason: blockedOf(t),
      stoppedForMinutes: t.blockedReasonCode ? minutesSince(t.blockedSince ?? t.updatedAt, now) : null,
      lastActivityAt: iso(extras.lastActivity?.at ?? null),
      lastActivityKind: extras.lastActivity?.kind ?? null,
      lastRun: extras.lastRun ? { id: extras.lastRun.id, status: extras.lastRun.status as RunStatus, outcome: (extras.lastRun.outcome as RunOutcome | null) ?? null, summary: extras.lastRun.summary ? trim(extras.lastRun.summary, TAIL_CHARS) : null, finishedAt: iso(extras.lastRun.finishedAt) } : null,
      openQuestion: extras.openQuestion,
      childrenOpen: extras.childrenOpen,
      threadTail: extras.tail.slice(-THREAD_TAIL).map((c) => ({ at: c.at.toISOString(), author: nameOf(byId, c.authorKind, c.authorId), text: trim(bodyForAgent(c.body, c.sourceTrust, READER_IS_NO_AUTHOR), TAIL_CHARS) })),
    };
  }

  /** The last `n` comments per task, in one query, instead of one per task. */
  async function tailsFor(companyId: string, taskIds: string[]): Promise<Map<string, Array<{ at: Date; authorKind: string | null; authorId: string | null; body: string; sourceTrust: SourceTrust | null }>>> {
    const out = new Map<string, Array<{ at: Date; authorKind: string | null; authorId: string | null; body: string; sourceTrust: SourceTrust | null }>>();
    if (taskIds.length === 0) return out;
    const rows = await db
      .select({ taskId: taskComments.taskId, at: taskComments.createdAt, authorKind: taskComments.authorKind, authorId: taskComments.authorId, body: taskComments.body, sourceTrust: taskComments.sourceTrust, rank: sql<number>`row_number() over (partition by ${taskComments.taskId} order by ${taskComments.createdAt} desc)` })
      .from(taskComments)
      .where(and(eq(taskComments.companyId, companyId), inArray(taskComments.taskId, taskIds)));
    for (const r of rows) {
      if (Number(r.rank) > THREAD_TAIL) continue;
      if (!out.has(r.taskId)) out.set(r.taskId, []);
      out.get(r.taskId)!.push({ at: r.at, authorKind: r.authorKind, authorId: r.authorId, body: r.body, sourceTrust: r.sourceTrust ?? null });
    }
    for (const list of out.values()) list.sort((a, b) => a.at.getTime() - b.at.getTime());
    return out;
  }


  const DEFAULT_LIMITS: SupervisorLimits = { mayReassign: true, mayWakeWithInstructions: true, mayPauseAgents: true, mayCancelRuns: true, mayForceRelease: true, maxBudgetRaisePercent: 0, maxRunsPerHour: 4, pageAfterMinutes: 30 };
  const limitsView = (row: typeof supervisorLimits.$inferSelect): SupervisorLimits => ({ mayReassign: row.mayReassign, mayWakeWithInstructions: row.mayWakeWithInstructions, mayPauseAgents: row.mayPauseAgents, mayCancelRuns: row.mayCancelRuns, mayForceRelease: row.mayForceRelease, maxBudgetRaisePercent: row.maxBudgetRaisePercent, maxRunsPerHour: row.maxRunsPerHour, pageAfterMinutes: row.pageAfterMinutes });
  const findingView = (row: typeof supervisorFindings.$inferSelect): SupervisorFinding => ({ id: row.id, supervisorAgentId: row.supervisorAgentId, runId: row.runId, taskId: row.taskId, subjectAgentId: row.subjectAgentId, summary: row.summary, cause: row.cause, severity: row.severity as SupervisorFinding["severity"], resolution: row.resolution, resolvedByActionId: row.resolvedByActionId, createdAt: row.createdAt.toISOString() });
  const limit = (what: string) => new ForbiddenError(`The operator has not allowed the supervisor to ${what}`, { code: "supervisor_limit" });
  const operatorDecided = (why: string) => new ConflictError(`Not done: ${why}. The operator's choice stands.`, { code: "operator_decided" });
  const needs = <T>(dep: T | undefined, name: string): T => {
    if (!dep) throw new ConflictError(`This instance cannot act for the supervisor: ${name} is not wired`);
    return dep;
  };
  async function requireAgent(companyId: string, agentId: string): Promise<AgentRow> {
    const agent = await findAgent(db, companyId, agentId);
    if (!agent) throw new NotFoundError("Agent not found", { agentId });
    return agent;
  }
  /** The supervisor's own recorder: a row in the log with the supervisor as actor, and no blocker touched (`supervisor.record()` always re-blocks the task). */
  async function record(p: AgentPrincipal, input: { taskId?: string | null | undefined; runId?: string | null | undefined; agentId?: string | null | undefined; action: SupervisorActionKind; params: Record<string, string | number>; findingId?: string | null | undefined }): Promise<SupervisorAction> {
    // `agentId` is the subject of the act; the supervisor who acted rides in the params, so the feed can name both.
    const row = await insertAction(db, { id: newId(), companyId: p.companyId, taskId: input.taskId ?? null, runId: input.runId ?? null, agentId: input.agentId ?? p.agentId, cause: "supervisor_judgement", action: input.action, code: input.action, params: { ...input.params, supervisorId: p.agentId }, findingId: input.findingId ?? null });
    deps.log.info("supervisor acted", { companyId: p.companyId, supervisor: p.agentId, action: input.action, taskId: input.taskId ?? null });
    return toSupervisorAction(row);
  }

  return {
    /** The company in one call: agents, open tasks oldest-stall first, live runs, what the rules already did. */
    async companyView(companyId: string, now = new Date()): Promise<CompanySupervisionView> {
      const [agentRows, taskRows, projectRows, liveRows, actions] = await Promise.all([
        listAgents(db, companyId),
        db.select().from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.status, OPEN_STATUSES))).orderBy(tasks.blockedSince, tasks.updatedAt).limit(MAX_TASKS * 2),
        db.select({ id: projects.id, key: projects.key }).from(projects).where(eq(projects.companyId, companyId)),
        db.select().from(runs).where(and(eq(runs.companyId, companyId), inArray(runs.status, ["queued", "running"]))).limit(100),
        listActions(db, companyId, 20),
      ]);
      const byId = new Map(agentRows.map((a) => [a.id, a]));
      const projectKeys = new Map(projectRows.map((p) => [p.id, p.key]));
      const taskIds = taskRows.map((t) => t.id);
      const dayStart = new Date(now);
      dayStart.setUTCHours(0, 0, 0, 0);

      const [lastRuns, lastActivities, pendingQuestions, childCounts, tails, today, openDecisionRows] = await Promise.all([
        taskIds.length
          ? db.select({ taskId: runs.taskId, id: runs.id, status: runs.status, outcome: runs.outcome, summary: runs.summary, finishedAt: runs.finishedAt, rank: sql<number>`row_number() over (partition by ${runs.taskId} order by ${runs.createdAt} desc)` }).from(runs).where(and(eq(runs.companyId, companyId), inArray(runs.taskId, taskIds)))
          : Promise.resolve([]),
        taskIds.length
          ? db.select({ taskId: taskActivity.taskId, at: sql<Date>`max(${taskActivity.createdAt})`, kind: sql<string>`(array_agg(${taskActivity.kind} order by ${taskActivity.createdAt} desc))[1]` }).from(taskActivity).where(and(eq(taskActivity.companyId, companyId), inArray(taskActivity.taskId, taskIds))).groupBy(taskActivity.taskId)
          : Promise.resolve([]),
        taskIds.length ? db.select({ taskId: taskInteractions.taskId }).from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), inArray(taskInteractions.taskId, taskIds), eq(taskInteractions.status, "pending"), holdsTaskSql)) : Promise.resolve([]),
        taskIds.length ? db.select({ parentId: tasks.parentTaskId, n: sql<number>`count(*)` }).from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.parentTaskId, taskIds), inArray(tasks.status, OPEN_STATUSES))).groupBy(tasks.parentTaskId) : Promise.resolve([]),
        tailsFor(companyId, taskIds),
        db.select({ agentId: runs.agentId, n: sql<number>`count(*)`, cents: sql<number>`coalesce(sum(${runs.costCents}), 0)`, lastOutcome: sql<string | null>`(array_agg(${runs.outcome} order by ${runs.createdAt} desc))[1]` }).from(runs).where(and(eq(runs.companyId, companyId), gte(runs.createdAt, dayStart))).groupBy(runs.agentId),
        // Task 3.18: what waits on the person is a pending request on a task.
        db.select({ n: sql<number>`count(*)` }).from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.status, "pending"))),
      ]);
      const lastRunByTask = new Map<string, RunRow>();
      for (const r of lastRuns) if (Number(r.rank) === 1 && r.taskId) lastRunByTask.set(r.taskId, r as unknown as RunRow);
      const lastActivityByTask = new Map(lastActivities.map((a) => [a.taskId, { at: new Date(a.at), kind: String(a.kind) }]));
      const questionTasks = new Set(pendingQuestions.map((q) => q.taskId));
      const childrenByParent = new Map(childCounts.map((c) => [c.parentId, Number(c.n)]));
      const todayByAgent = new Map(today.map((t) => [t.agentId, t]));
      const openByAgent = new Map<string, number>();
      for (const t of taskRows) if (t.assigneeKind === "agent" && t.assigneeId) openByAgent.set(t.assigneeId, (openByAgent.get(t.assigneeId) ?? 0) + 1);

      // Stalled first, longest first; then everything else by staleness.
      const ordered = [...taskRows].sort((a, b) => {
        const sa = a.blockedSince?.getTime() ?? Infinity;
        const sb = b.blockedSince?.getTime() ?? Infinity;
        if (sa !== sb) return sa - sb;
        return a.updatedAt.getTime() - b.updatedAt.getTime();
      }).slice(0, MAX_TASKS);

      return {
        asOf: now.toISOString(),
        agents: agentRows.filter((a) => a.status !== "retired").map((a) => {
          const t = todayByAgent.get(a.id);
          const lastOutcome = (t?.lastOutcome as RunOutcome | null) ?? null;
          return { id: a.id, name: a.name, role: a.role, status: a.status as CompanySupervisionView["agents"][number]["status"], pauseReason: a.pauseReason, lastError: a.lastError, openTasks: openByAgent.get(a.id) ?? 0, lastRunAt: iso(a.lastRunAt), lastRunOutcome: lastOutcome, runsToday: Number(t?.n ?? 0), costTodayCents: Number(t?.cents ?? 0) };
        }),
        tasks: await Promise.all(ordered.map((t) => taskView(t, byId, projectKeys, now, { lastRun: lastRunByTask.get(t.id) ?? null, lastActivity: lastActivityByTask.get(t.id) ?? null, openQuestion: questionTasks.has(t.id), childrenOpen: childrenByParent.get(t.id) ?? 0, tail: tails.get(t.id) ?? [] }))),
        liveRuns: liveRows.map((r) => ({ id: r.id, agentId: r.agentId, agentName: byId.get(r.agentId)?.name ?? "an agent", taskId: r.taskId, startedAt: iso(r.startedAt), silentForSeconds: Math.max(0, Math.floor((now.getTime() - (r.lastOutputAt ?? r.startedAt ?? r.createdAt).getTime()) / 1000)) })),
        systemActions: actions.map(toSupervisorAction),
        openDecisions: Number(openDecisionRows[0]?.n ?? 0),
      };
    },

    /** Everything that happened on one task, oldest first; capped, and saying when it was cut. */
    async taskHistory(companyId: string, taskId: string, now = new Date()): Promise<TaskHistory> {
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      const [agentRows, projectRows, comments, activity, runRows, blockers, wakes, interactions, actions, childCount] = await Promise.all([
        listAgents(db, companyId),
        db.select({ id: projects.id, key: projects.key }).from(projects).where(eq(projects.companyId, companyId)),
        db.select().from(taskComments).where(and(eq(taskComments.companyId, companyId), eq(taskComments.taskId, taskId))).orderBy(taskComments.createdAt),
        db.select().from(taskActivity).where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId))).orderBy(taskActivity.createdAt),
        db.select().from(runs).where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId))).orderBy(desc(runs.createdAt)).limit(HISTORY_RUNS + 1),
        db.select().from(taskBlockers).where(and(eq(taskBlockers.companyId, companyId), eq(taskBlockers.taskId, taskId))).orderBy(taskBlockers.since),
        db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.taskId, taskId))).orderBy(desc(agentWakeupRequests.createdAt)).limit(50),
        db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId))).orderBy(taskInteractions.createdAt),
        listActions(db, companyId, 200),
        db.select({ n: sql<number>`count(*)` }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.parentTaskId, taskId), inArray(tasks.status, OPEN_STATUSES))),
      ]);
      const byId = new Map(agentRows.map((a) => [a.id, a]));
      const projectKeys = new Map(projectRows.map((p) => [p.id, p.key]));
      const thread = [
        ...comments.map((c) => ({ at: c.createdAt, kind: "comment" as const, author: nameOf(byId, c.authorKind, c.authorId), text: bodyForAgent(c.body, c.sourceTrust ?? null, READER_IS_NO_AUTHOR) })),
        ...activity.map((a) => ({ at: a.createdAt, kind: "activity" as const, author: nameOf(byId, a.actorKind, a.actorId), text: `${a.kind}${Object.keys(a.data).length ? ` ${JSON.stringify(a.data)}` : ""}` })),
      ].sort((a, b) => a.at.getTime() - b.at.getTime());
      const truncated = thread.length > HISTORY_THREAD || runRows.length > HISTORY_RUNS;
      const lastRun = runRows[0] ?? null;
      const pending = interactions.some((i) => i.status === "pending");
      const tail = comments.slice(-THREAD_TAIL).map((c) => ({ at: c.createdAt, authorKind: c.authorKind, authorId: c.authorId, body: c.body, sourceTrust: c.sourceTrust ?? null }));
      const lastAct = activity.at(-1) ?? null;
      return {
        task: await taskView(task, byId, projectKeys, now, { lastRun, lastActivity: lastAct ? { at: lastAct.createdAt, kind: lastAct.kind } : null, openQuestion: pending, childrenOpen: Number(childCount[0]?.n ?? 0), tail }),
        description: task.description,
        thread: thread.slice(-HISTORY_THREAD).map((l) => ({ at: l.at.toISOString(), kind: l.kind, author: l.author, text: trim(l.text, TRANSCRIPT_EVENT_CHARS) })),
        runs: runRows.slice(0, HISTORY_RUNS).reverse().map(historyRun),
        blockers: blockers.map((b) => ({ cause: b.cause, params: b.params, since: b.since.toISOString(), resolvedAt: iso(b.resolvedAt), resolvedBy: b.resolvedBy })),
        wakes: wakes.reverse().map((w) => ({ reason: w.reason, status: w.status, refusedCode: w.refusedCode, at: w.createdAt.toISOString() })),
        questions: interactions.map((i) => ({ kind: i.kind, status: i.status, askedAt: i.createdAt.toISOString() })),
        systemActions: actions.filter((a) => a.taskId === taskId).map(toSupervisorAction),
        truncated,
      };
    },

    /** A run as a model reads it. Only the conversation kinds; `log` and `stderr` are never selected. */
    async runTranscript(companyId: string, runId: string, from = 0, limit = TRANSCRIPT_MAX): Promise<RunTranscript> {
      const run = await findRun(db, companyId, runId);
      if (!run) throw new NotFoundError("Run not found", { runId });
      const take = Math.min(Math.max(1, limit), TRANSCRIPT_MAX);
      const [events, chunks] = await Promise.all([
        db.select().from(runEvents).where(and(eq(runEvents.runId, runId), inArray(runEvents.kind, [...TRANSCRIPT_KINDS]), sql`${runEvents.seq} > ${from}`)).orderBy(runEvents.seq).limit(take + 1),
        listAllChunks(db, runId),
      ]);
      const page = events.slice(0, take);
      const whole = chunks.map((c) => c.chunk).join("");
      return {
        run: { ...historyRun(run), agentId: run.agentId, taskId: run.taskId },
        events: page.map((e) => ({ seq: e.seq, kind: e.kind as RunTranscript["events"][number]["kind"], at: e.createdAt.toISOString(), text: eventText(e.kind, e.data) })),
        nextFrom: events.length > take ? page.at(-1)!.seq : null,
        logBytes: Buffer.byteLength(whole, "utf8"),
        logTail: whole.length > LOG_TAIL_BYTES ? whole.slice(-LOG_TAIL_BYTES) : whole,
      };
    },

    /** What each part of a plan was asked and what it produced, down from a task. */
    async planTree(companyId: string, root: { taskId?: string | undefined }): Promise<PlanTree> {
      const agentRows = await listAgents(db, companyId);
      const byId = new Map(agentRows.map((a) => [a.id, a]));
      let count = 0;
      let truncated = false;
      const node = async (t: TaskRow, depth: number): Promise<PlanNode> => {
        count += 1;
        const [docs, lastRun, children] = await Promise.all([
          listDocumentsByOwner(db, companyId, "task", t.id),
          db.select().from(runs).where(and(eq(runs.companyId, companyId), eq(runs.taskId, t.id))).orderBy(desc(runs.createdAt)).limit(1),
          depth < PLAN_DEPTH ? db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.parentTaskId, t.id))).orderBy(tasks.createdAt) : Promise.resolve([] as TaskRow[]),
        ]);
        const kids: PlanNode[] = [];
        for (const child of children) {
          if (count >= PLAN_NODES) {
            truncated = true;
            break;
          }
          kids.push(await node(child, depth + 1));
        }
        if (depth >= PLAN_DEPTH && (await db.select({ n: sql<number>`count(*)` }).from(tasks).where(eq(tasks.parentTaskId, t.id)))[0]!.n > 0) truncated = true;
        const produced = lastRun[0]?.summary ?? (t.status === "done" ? "done" : null);
        return { id: t.id, identifier: t.identifier, title: t.title, status: t.status as TaskStatus, assigneeName: t.assigneeKind && t.assigneeId ? nameOf(byId, t.assigneeKind, t.assigneeId) : null, asked: trim(t.description, ASKED_CHARS), produced: produced ? trim(produced, ASKED_CHARS) : null, documents: docs.map((d) => d.title), blockedReason: blockedOf(t), children: kids };
      };
      if (root.taskId) {
        const t = await findTask(db, companyId, root.taskId);
        if (!t) throw new NotFoundError("Task not found", { taskId: root.taskId });
        const tree = await node(t, 0);
        return { root: tree, nodes: count, truncated };
      }
      throw new NotFoundError("Name a task", {});
    },


    // ---- limits ----

    async limits(companyId: string): Promise<SupervisorLimits> {
      const [row] = await db.select().from(supervisorLimits).where(eq(supervisorLimits.companyId, companyId)).limit(1);
      return row ? limitsView(row) : DEFAULT_LIMITS;
    },
    async saveLimits(companyId: string, input: SupervisorLimits): Promise<SupervisorLimits> {
      const values = { companyId, mayReassign: input.mayReassign, mayWakeWithInstructions: input.mayWakeWithInstructions, mayPauseAgents: input.mayPauseAgents, mayCancelRuns: input.mayCancelRuns, mayForceRelease: input.mayForceRelease, maxBudgetRaisePercent: input.maxBudgetRaisePercent, maxRunsPerHour: input.maxRunsPerHour, pageAfterMinutes: input.pageAfterMinutes, updatedAt: new Date() };
      await db.insert(supervisorLimits).values(values).onConflictDoUpdate({ target: supervisorLimits.companyId, set: values });
      return this.limits(companyId);
    },

    // ---- the acts: each an existing call, made by the supervisor, within a limit, never against the operator's own choice ----

    async wakeAgent(p: AgentPrincipal, input: WakeAgentBody): Promise<SupervisorAction> {
      const limits = await this.limits(p.companyId);
      if (!limits.mayWakeWithInstructions) throw limit("wake an agent with instructions");
      const target = await requireAgent(p.companyId, input.agentId);
      const since = new Date(Date.now() - WAKE_BOUND_MS);
      const [recent] = await db.select({ n: sql<number>`count(*)` }).from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, p.companyId), eq(agentWakeupRequests.agentId, input.agentId), eq(agentWakeupRequests.reason, "supervision"), input.taskId ? eq(agentWakeupRequests.taskId, input.taskId) : isNull(agentWakeupRequests.taskId), gte(agentWakeupRequests.createdAt, since)));
      if (Number(recent?.n ?? 0) > 0) throw new ConflictError(`${target.name} was already woken by the supervisor in the last hour; wait for that run`, { code: "supervisor_wake_bound" });
      const outcome = await needs(deps.wakes, "wakes").enqueue(null, { companyId: p.companyId, agentId: input.agentId, taskId: input.taskId ?? null, reason: "supervision", detail: `supervisor:${p.agentId}`, requestedBy: { kind: "agent", id: p.agentId }, payload: { supervisorInstructions: input.instructions, supervisorAgentId: p.agentId } });
      if (outcome.kind === "refused") throw new ConflictError(`${target.name} cannot be woken right now: ${outcome.code}. Resume it or clear its error first.`, { code: outcome.code });
      return record(p, { taskId: input.taskId ?? null, agentId: input.agentId, action: "woke_with_instructions", params: { agent: target.name } });
    },

    async pauseAgent(p: AgentPrincipal, agentId: string, reason: string): Promise<SupervisorAction> {
      if (!(await this.limits(p.companyId)).mayPauseAgents) throw limit("pause an agent");
      const target = await requireAgent(p.companyId, agentId);
      if (target.id === p.agentId) throw new ConflictError("A supervisor does not pause itself");
      if (target.status === "paused" && target.pauseReason !== "supervisor") throw operatorDecided(`${target.name} is paused by the operator`);
      await needs(deps.agents, "agents").pause(p.companyId, agentId, "supervisor");
      return record(p, { agentId, action: "paused", params: { agent: target.name, detail: reason } });
    },
    /** Resumes only a pause the supervisor made: the operator's `manual` pause is out of reach by construction. */
    async resumeAgent(p: AgentPrincipal, agentId: string): Promise<SupervisorAction> {
      if (!(await this.limits(p.companyId)).mayPauseAgents) throw limit("resume an agent");
      const target = await requireAgent(p.companyId, agentId);
      if (target.status === "paused" && target.pauseReason !== "supervisor") throw operatorDecided(`${target.name} is paused ${target.pauseReason === "budget" ? "by a budget hard stop; raise the budget instead" : "by the operator"}`);
      await needs(deps.agents, "agents").resume(p.companyId, agentId, { onlyPauseReason: "supervisor" });
      return record(p, { agentId, action: "resumed", params: { agent: target.name } });
    },
    async clearAgentError(p: AgentPrincipal, agentId: string): Promise<SupervisorAction> {
      const target = await requireAgent(p.companyId, agentId);
      await needs(deps.agents, "agents").clearError(p.companyId, agentId);
      return record(p, { agentId, action: "cleared_error", params: { agent: target.name } });
    },

    async cancelRun(p: AgentPrincipal, runId: string, reason: string): Promise<SupervisorAction> {
      if (!(await this.limits(p.companyId)).mayCancelRuns) throw limit("cancel a run");
      const run = await findRun(db, p.companyId, runId);
      if (!run) throw new NotFoundError("Run not found", { runId });
      await needs(deps.runs, "runs").requestCancel(p.companyId, runId, reason, "supervisor");
      return record(p, { taskId: run.taskId, runId, agentId: run.agentId, action: "cancelled_run", params: { detail: reason } });
    },
    async retryRun(p: AgentPrincipal, runId: string): Promise<SupervisorAction> {
      if (!(await this.limits(p.companyId)).mayCancelRuns) throw limit("retry a run");
      const run = await findRun(db, p.companyId, runId);
      if (!run) throw new NotFoundError("Run not found", { runId });
      // A run the operator cancelled stays cancelled; one the supervisor cancelled may be retried once.
      if (run.failureCode === "cancelled" && (run.result as { cancelledBy?: string } | null)?.cancelledBy !== "supervisor") throw operatorDecided("the operator cancelled this run");
      const [already] = await db.select({ n: sql<number>`count(*)` }).from(supervisorActions).where(and(eq(supervisorActions.runId, runId), eq(supervisorActions.action, "retried_run")));
      if (Number(already?.n ?? 0) > 0) throw new ConflictError("This run was already retried by the supervisor once", { code: "supervisor_retry_bound" });
      const result = await needs(deps.runs, "runs").retryNow(p.companyId, runId, { kind: "agent", id: p.agentId });
      if (result.refused) throw new ConflictError(`The retry was refused: ${result.refused.code}`, { code: result.refused.code });
      return record(p, { taskId: run.taskId, runId, agentId: run.agentId, action: "retried_run", params: {} });
    },

    async forceRelease(p: AgentPrincipal, taskId: string): Promise<SupervisorAction> {
      if (!(await this.limits(p.companyId)).mayForceRelease) throw limit("force-release a task");
      const task = await findTask(db, p.companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      await needs(deps.agentApi, "agentApi").forceRelease(p.companyId, taskId, { kind: "agent", id: p.agentId }, false);
      return record(p, { taskId, agentId: task.assigneeKind === "agent" ? task.assigneeId : null, action: "force_released", params: {} });
    },

    /** Reassign any task, through the agent API's own path, within `mayReassign` and never over a hand reassignment of the last seven days. */
    async reassign(p: AgentPrincipal & { runId: string }, taskId: string, agentId: string, reason: string): Promise<SupervisorAction> {
      if (!(await this.limits(p.companyId)).mayReassign) throw limit("reassign a task");
      const since = new Date(Date.now() - OPERATOR_CHOICE_MS);
      const [byHand] = await db.select({ n: sql<number>`count(*)` }).from(taskActivity).where(and(eq(taskActivity.companyId, p.companyId), eq(taskActivity.taskId, taskId), eq(taskActivity.kind, "assigned"), eq(taskActivity.actorKind, "user"), gte(taskActivity.createdAt, since)));
      if (Number(byHand?.n ?? 0) > 0) throw operatorDecided("the operator assigned this task by hand in the last seven days");
      const target = await requireAgent(p.companyId, agentId);
      await needs(deps.agentApi, "agentApi").reassign(p, taskId, agentId, reason);
      return record(p, { taskId, agentId, action: "reassigned", params: { agent: target.name, detail: reason } });
    },

    /** Raise the policy behind the open incident covering an agent, by at most the operator's percent, once per window. */
    /**
     * One agent's limit, set to what the company budget still has room for.
     *
     * `raiseBudget` could never do this: it is a percentage, bounded by a supervisor limit that defaults to zero,
     * allowed once per budget window, and only against an incident that is already open. So on every company as
     * shipped, an agent-level budget that stopped the work could be lifted by nobody but the Boss, however many
     * thousands the company had left.
     *
     * The bound is the company's own money, which is the number the Boss set and the only one he should have to
     * think about. It needs no supervisor percent and no incident: the budget service refuses anything the
     * company has no room for.
     */
    async raiseAgentBudget(p: AgentPrincipal, agentId: string, amountCents: number, reason: string): Promise<SupervisorAction> {
      const policy = await needs(deps.budgets, "budgets").raiseAgentWithinCompany(p.companyId, agentId, amountCents);
      return record(p, { agentId, action: "raised_budget", params: { amountCents: policy.amountCents, scopeId: agentId, reason } });
    },

    async raiseBudget(p: AgentPrincipal, incidentId: string, percent: number): Promise<SupervisorAction> {
      const limits = await this.limits(p.companyId);
      if (limits.maxBudgetRaisePercent === 0) throw limit("raise a budget");
      if (percent > limits.maxBudgetRaisePercent) throw new ForbiddenError(`The supervisor may raise a budget by at most ${limits.maxBudgetRaisePercent}%`, { code: "supervisor_limit", limit: "maxBudgetRaisePercent" });
      const incident = await findIncident(db, p.companyId, incidentId);
      if (!incident) throw new NotFoundError("Budget incident not found", { incidentId });
      if (incident.status !== "open") throw new ConflictError(`That incident was already ${incident.status}`);
      const policy = await findPolicy(db, p.companyId, incident.policyId);
      if (!policy) throw new NotFoundError("Budget policy not found", { policyId: incident.policyId });
      // Once per budget window: the policy's own window, not the incident's age (a second incident in the same month is the same budget).
      const windowStart = new Date();
      windowStart.setUTCHours(0, 0, 0, 0);
      if (policy.windowKind === "month") windowStart.setUTCDate(1);
      else if (policy.windowKind !== "day") windowStart.setUTCDate(windowStart.getUTCDate() - 30);
      const [already] = await db.select({ n: sql<number>`count(*)` }).from(supervisorActions).where(and(eq(supervisorActions.companyId, p.companyId), eq(supervisorActions.action, "raised_budget"), sql`${supervisorActions.params}->>'scopeId' = ${policy.scopeId}`, gte(supervisorActions.createdAt, windowStart)));
      if (Number(already?.n ?? 0) > 0) throw new ConflictError("This budget was already raised by the supervisor in this window; the incident is the operator's now", { code: "supervisor_raise_bound" });
      const amountCents = Math.ceil(policy.amountCents * (1 + percent / 100));
      await needs(deps.budgets, "budgets").resolveIncident(p.companyId, incidentId, { action: "raise_budget_and_resume", amountCents });
      return record(p, { agentId: policy.scopeKind === "agent" ? policy.scopeId : null, action: "raised_budget", params: { amountCents, previousAmountCents: policy.amountCents, percent, scopeId: policy.scopeId } });
    },

    // ---- findings ----

    async recordFinding(p: AgentPrincipal, input: RecordFinding): Promise<SupervisorFinding> {
      const task = input.taskId ? await findTask(db, p.companyId, input.taskId) : null;
      if (input.taskId && !task) throw new NotFoundError("Task not found", { taskId: input.taskId });
      const subject = input.agentId ? await requireAgent(p.companyId, input.agentId) : null;
      const supervisorName = (await findAgent(db, p.companyId, p.agentId))?.name ?? "The supervisor";
      const id = newId();
      const [row] = await db.insert(supervisorFindings).values({ id, companyId: p.companyId, supervisorAgentId: p.agentId, runId: p.runId, taskId: task?.id ?? null, subjectAgentId: subject?.id ?? (task?.assigneeKind === "agent" ? task.assigneeId : null), summary: input.summary, cause: input.cause ?? null, severity: input.severity, resolution: input.resolution ?? null, resolvedByActionId: input.resolvedByActionId ?? null }).returning();
      await insertAction(db, { id: newId(), companyId: p.companyId, taskId: task?.id ?? null, runId: p.runId, agentId: p.agentId, cause: input.cause ?? "supervisor_judgement", action: "finding", code: "supervisor_finding", params: { agent: supervisorName, summary: input.summary.replace(/[.!?]+$/, "") }, findingId: id });
      if (task && deps.blockers) {
        if (input.resolvedByActionId) {
          await deps.blockers.clear(null, { companyId: p.companyId, taskId: task.id, resolvedBy: "supervisor" });
        } else if (input.severity !== "info") {
          // The sentence template closes with a period of its own, so the summary's is dropped: "…looked at this: {summary}."
          await deps.blockers.block(null, { companyId: p.companyId, taskId: task.id, cause: "supervisor_finding", params: { agent: supervisorName, summary: input.summary.replace(/[.!?]+$/, "") } });
        }
      }
      deps.log.info("supervisor finding", { companyId: p.companyId, taskId: task?.id ?? null, severity: input.severity });
      if (deps.memory) {
        const [company, supervisor] = await Promise.all([findCompanyById(db, p.companyId), findAgent(db, p.companyId, p.agentId)]);
        const subjectRow = row!.subjectAgentId ? await findAgent(db, p.companyId, row!.subjectAgentId) : null;
        if (company && supervisor) await deps.memory.retainFinding({ company, supervisor, subject: subjectRow, task, finding: { id, summary: input.summary, cause: input.cause ?? null, severity: input.severity, resolution: input.resolution ?? null, createdAt: row!.createdAt } });
      }
      return findingView(row!);
    },
    async listFindings(companyId: string, limit = 100): Promise<SupervisorFinding[]> {
      return (await db.select().from(supervisorFindings).where(eq(supervisorFindings.companyId, companyId)).orderBy(desc(supervisorFindings.createdAt)).limit(Math.min(limit, 200))).map(findingView);
    },


    // ---- the task monitor: one sentence in the rail, computed from rows, and Check now ----

    /** The supervising agent that would be paged for this company, if one is active: a `supervisor` or (P10a D6) the Chief of Staff. */
    async supervisorFor(companyId: string): Promise<AgentRow | null> {
      const [row] = await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.status, "active"), inArray(agents.role, [...SUPERVISING_ROLES]))).orderBy(agents.createdAt).limit(1);
      return row ?? null;
    },
    /** Whether the hourly bound leaves room for one more page right now. */
    async canPage(companyId: string, now = new Date()): Promise<boolean> {
      if (!(await this.supervisorFor(companyId))) return false;
      const limits = await this.limits(companyId);
      const [recent] = await db.select({ n: sql<number>`count(*)` }).from(supervisorActions).where(and(eq(supervisorActions.companyId, companyId), eq(supervisorActions.action, "paged"), gte(supervisorActions.createdAt, new Date(now.getTime() - 3_600_000))));
      return Number(recent?.n ?? 0) < limits.maxRunsPerHour;
    },
    async monitor(companyId: string, taskId: string, now = new Date()): Promise<TaskMonitor> {
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      const [actions, findings, pendingPage] = await Promise.all([
        db.select().from(supervisorActions).where(and(eq(supervisorActions.companyId, companyId), eq(supervisorActions.taskId, taskId))).orderBy(desc(supervisorActions.createdAt)),
        db.select().from(supervisorFindings).where(and(eq(supervisorFindings.companyId, companyId), eq(supervisorFindings.taskId, taskId))).orderBy(desc(supervisorFindings.createdAt)).limit(1),
        db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.reason, "supervision"), inArray(agentWakeupRequests.status, ["pending", "claimed"]), sql`${agentWakeupRequests.payload}->'stalls' @> ${JSON.stringify([{ taskIdentifier: task.identifier }])}::jsonb`)).limit(1),
      ]);
      const latestAction = actions[0] ?? null;
      const finding = findings[0] ?? null;
      const code = task.blockedReasonCode;
      let verdict: TaskMonitor["verdict"] = "clear";
      let detail: string | null = null;
      if (pendingPage.length > 0 || code === "supervisor_paged") verdict = "paged";
      else if (code === "supervisor_finding" || (latestAction && latestAction.agentId && code?.startsWith("supervisor_") === false && finding && finding.createdAt >= (task.blockedSince ?? new Date(0)))) {
        verdict = "supervisor";
        detail = finding?.summary ?? null;
      } else if (code && NEEDS_YOU_CODES.includes(code as (typeof NEEDS_YOU_CODES)[number])) {
        verdict = "needs_you";
        detail = code;
      } else if (code) {
        verdict = code.startsWith("supervisor_") ? "supervisor" : "watching";
        detail = code;
      }
      if (verdict === "supervisor" && finding && !detail) detail = finding.summary;
      // Clear, but the supervisor's last word is still worth a line in the rail: what it said when it last looked.
      if (verdict === "clear" && finding) detail = finding.summary;
      const lastAt = [latestAction?.createdAt ?? null, finding?.createdAt ?? null].filter((d): d is Date => d !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      const lastBy: TaskMonitor["lastCheckedBy"] = lastAt ? (finding && finding.createdAt.getTime() === lastAt.getTime() ? "supervisor" : latestAction?.agentId && latestAction.cause === "supervisor_judgement" ? "supervisor" : "rules") : null;
      return { taskId, verdict, detail, lastCheckedAt: iso(lastAt), lastCheckedBy: lastBy, attempt: actions.length + (finding ? 1 : 0), canPage: await this.canPage(companyId, now) };
    },
    /** Check now: page the supervisor for this one task, within the hourly bound, and say so on the task. */
    async checkNow(companyId: string, taskId: string, now = new Date()): Promise<TaskMonitor> {
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      const supervisor = await this.supervisorFor(companyId);
      if (!supervisor) throw new ConflictError("This company has no supervisor to ask. Hire one with the supervisor role.", { code: "no_supervisor" });
      if (!(await this.canPage(companyId, now))) throw new ConflictError("The supervisor has been asked as often as the hourly limit allows; try again later or raise the limit.", { code: "supervisor_page_bound" });
      const stall = { taskIdentifier: task.identifier, cause: task.blockedReasonCode ?? "check_now", stoppedForMinutes: task.blockedSince ? Math.floor((now.getTime() - task.blockedSince.getTime()) / 60_000) : 0 };
      const outcome = await needs(deps.wakes, "wakes").enqueue(null, { companyId, agentId: supervisor.id, taskId: null, reason: "supervision", detail: `check-now:${taskId}`, requestedBy: null, payload: { stalls: [stall], supervisorAgentId: supervisor.id, checkNow: true } });
      if (outcome.kind === "refused") throw new ConflictError(`The supervisor cannot be woken right now: ${outcome.code}`, { code: outcome.code });
      if (!task.blockedReasonCode || !NEEDS_YOU_CODES.includes(task.blockedReasonCode as (typeof NEEDS_YOU_CODES)[number])) await deps.blockers?.block(null, { companyId, taskId, cause: "supervisor_paged", params: { agent: supervisor.name } });
      await insertAction(db, { id: newId(), companyId, taskId, runId: null, agentId: supervisor.id, cause: "supervisor_judgement", action: "paged", code: "supervisor_paged", params: { agent: supervisor.name, count: 1, taskIds: taskId, checkNow: 1 } });
      return this.monitor(companyId, taskId, now);
    },

    // ---- the learnings feed: what the company learned, by day ----

    async learnings(companyId: string, before: Date | null, limit = 50): Promise<LearningEventList> {
      const take = Math.min(Math.max(1, limit), 200);
      // No sentinel date: Postgres refuses the far future, so a missing `before` simply adds no condition.
      const beforeIso = before ? before.toISOString() : null;
      const olderThan = (column: unknown) => (beforeIso ? sql`${column} < ${beforeIso}::timestamptz` : sql`true`);
      const agentRows = await listAgents(db, companyId);
      const byId = new Map(agentRows.map((a) => [a.id, a]));
      const [findingRows, actionRows, decisionRows, workRows, taskRows] = await Promise.all([
        db.select().from(supervisorFindings).where(and(eq(supervisorFindings.companyId, companyId), olderThan(supervisorFindings.createdAt))).orderBy(desc(supervisorFindings.createdAt)).limit(take),
        db.select().from(supervisorActions).where(and(eq(supervisorActions.companyId, companyId), sql`${supervisorActions.action} not in ('finding', 'paged')`, olderThan(supervisorActions.createdAt))).orderBy(desc(supervisorActions.createdAt)).limit(take),
        // Task 3.18: a person answered a request on a task.
        db
          .select()
          .from(taskInteractions)
          .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.resolvedByKind, "user"), isNotNull(taskInteractions.resolvedAt), olderThan(taskInteractions.resolvedAt)))
          .orderBy(desc(taskInteractions.resolvedAt))
          .limit(take),
        // A person moved a task to a stage, or marked a task of a work product done.
        db
          .select({ id: taskActivity.id, taskId: taskActivity.taskId, kind: taskActivity.kind, data: taskActivity.data, createdAt: taskActivity.createdAt })
          .from(taskActivity)
          .innerJoin(tasks, eq(tasks.id, taskActivity.taskId))
          .where(
            and(
              eq(taskActivity.companyId, companyId),
              eq(taskActivity.actorKind, "user"),
              or(eq(taskActivity.kind, "transitioned"), and(eq(taskActivity.kind, "status_changed"), sql`${taskActivity.data}->>'after' = 'done'`, isNotNull(tasks.workProductId))),
              olderThan(taskActivity.createdAt),
            ),
          )
          .orderBy(desc(taskActivity.createdAt))
          .limit(take),
        db.select({ id: tasks.id, identifier: tasks.identifier }).from(tasks).where(eq(tasks.companyId, companyId)),
      ]);
      const identifiers = new Map(taskRows.map((t) => [t.id, t.identifier]));
      const taskHref = (id: string | null) => (id && identifiers.get(id) ? `tasks/${identifiers.get(id)}` : null);
      const supervisorNamed = (id: string | null) => (id ? (byId.get(id)?.name ?? "The supervisor") : "The system");
      const items: LearningEvent[] = [
        ...findingRows.map((f) => ({ id: f.id, at: f.createdAt.toISOString(), kind: "finding" as const, params: { agent: supervisorNamed(f.supervisorAgentId), severity: f.severity, ...(f.taskId && identifiers.get(f.taskId) ? { task: identifiers.get(f.taskId)! } : {}), ...(f.resolution ? { resolution: f.resolution } : {}) }, text: f.summary, taskId: f.taskId, agentId: f.subjectAgentId, href: taskHref(f.taskId) })),
        ...actionRows.map((a) => ({ id: a.id, at: a.createdAt.toISOString(), kind: a.cause === "supervisor_judgement" ? ("supervisor_action" as const) : ("system_action" as const), params: { supervisor: supervisorNamed(a.cause === "supervisor_judgement" ? String(a.params.supervisorId ?? a.agentId ?? "") || null : null), action: a.action, cause: a.cause, ...(a.taskId && identifiers.get(a.taskId) ? { task: identifiers.get(a.taskId)! } : {}), ...a.params }, text: null, taskId: a.taskId, agentId: a.agentId, href: taskHref(a.taskId) })),
        ...decisionRows.map((d) => ({ id: d.id, at: (d.resolvedAt ?? d.createdAt).toISOString(), kind: "decision_answered" as const, params: { raisedBy: d.requestedByAgentId ? supervisorNamed(d.requestedByAgentId) : "operator", ...(identifiers.get(d.taskId) ? { task: identifiers.get(d.taskId)! } : {}) }, text: d.title, taskId: d.taskId, agentId: d.requestedByAgentId, href: taskHref(d.taskId) })),
        ...workRows.map((w) => ({ id: w.id, at: w.createdAt.toISOString(), kind: w.kind === "transitioned" ? ("task_transition" as const) : ("deliverable_done" as const), params: { ...(typeof w.data.toStage === "string" ? { to: w.data.toStage } : {}), ...(typeof w.data.fromStage === "string" ? { from: w.data.fromStage } : {}), ...(identifiers.get(w.taskId) ? { task: identifiers.get(w.taskId)! } : {}) }, text: typeof w.data.note === "string" && w.data.note !== "" ? w.data.note : null, taskId: w.taskId, agentId: null, href: taskHref(w.taskId) })),
      ].sort((a, b) => b.at.localeCompare(a.at));
      const page = items.slice(0, take);
      return { items: page, nextBefore: items.length > take ? page.at(-1)!.at : null };
    },

    /** What the system did, newest first: the rules' acts and, from Task 2.3, the supervisor's own. */
    async log(companyId: string, limit = 100): Promise<SupervisionLog> {
      return { items: (await listActions(db, companyId, Math.min(limit, 200))).map(toSupervisorAction) };
    },
  };
}
export type SupervisionService = ReturnType<typeof createSupervisionService>;

