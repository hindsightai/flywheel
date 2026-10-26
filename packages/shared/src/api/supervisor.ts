import { z } from "zod";
import { Id } from "../domain/slug";
import { BlockedReasonCode, BlockedReasonParams } from "./blockers";

/** The four P3 rules' acts, and from P7 what the supervisor agent does through the ordinary door. */
export const SupervisorActionKind = z.enum(["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke", "paged", "woke_with_instructions", "paused", "resumed", "cleared_error", "cancelled_run", "retried_run", "force_released", "raised_budget", "reassigned", "finding"]);
export type SupervisorActionKind = z.infer<typeof SupervisorActionKind>;

/** `code` + `params` render through `blocked.<code>` on the web; no sentence is stored. */
export const SupervisorAction = z
  .object({ id: Id, companyId: Id, taskId: Id.nullable(), runId: Id.nullable(), agentId: Id.nullable(), cause: z.string(), action: SupervisorActionKind, code: z.string(), params: BlockedReasonParams, findingId: Id.nullable().default(null), createdAt: z.iso.datetime() })
  .meta({ id: "SupervisorAction" });
export type SupervisorAction = z.infer<typeof SupervisorAction>;

export const SupervisorActionList = z.object({ items: z.array(SupervisorAction) }).meta({ id: "SupervisorActionList" });
export type SupervisorActionList = z.infer<typeof SupervisorActionList>;

// ---- P7: what the supervisor agent sees ----

import { Actor } from "./actors";
import { AgentRole } from "../domain/roles";
import { AgentStatus } from "./agents";
import { BlockedReason } from "./blockers";
import { RunOutcome, RunStatus, WakeReason, WakeStatus } from "./runtime";
import { TaskStatus } from "./tasks";

/** One agent as the supervisor sees it: state, errors, and what its last run came to. */
export const SupervisionAgent = z
  .object({
    id: Id,
    name: z.string(),
    role: AgentRole,
    status: AgentStatus,
    pauseReason: z.enum(["manual", "budget", "supervisor"]).nullable(),
    lastError: z.string().nullable(),
    openTasks: z.number().int(),
    lastRunAt: z.iso.datetime().nullable(),
    lastRunOutcome: RunOutcome.nullable(),
    runsToday: z.number().int(),
    costTodayCents: z.number().int(),
  })
  .meta({ id: "SupervisionAgent" });

const ThreadLine = z.object({ at: z.iso.datetime(), author: z.string(), text: z.string() });

/** One open task as the supervisor sees it: enough to decide whether to read its history, not the history itself. */
export const SupervisionTask = z
  .object({
    id: Id,
    identifier: z.string(),
    title: z.string(),
    status: TaskStatus,
    assignee: Actor.nullable(),
    assigneeName: z.string().nullable(),
    projectKey: z.string().nullable(),
    parentId: Id.nullable(),
    blockedReason: BlockedReason.nullable(),
    stoppedForMinutes: z.number().int().nullable(),
    lastActivityAt: z.iso.datetime().nullable(),
    lastActivityKind: z.string().nullable(),
    lastRun: z.object({ id: Id, status: RunStatus, outcome: RunOutcome.nullable(), summary: z.string().nullable(), finishedAt: z.iso.datetime().nullable() }).nullable(),
    openQuestion: z.boolean(),
    childrenOpen: z.number().int(),
    /** The last three comments, each trimmed: the shape of the conversation without the thread. */
    threadTail: z.array(ThreadLine).max(3),
  })
  .meta({ id: "SupervisionTask" });

/** The company in one call, oldest stall first, sized for a model to read. */
export const CompanySupervisionView = z
  .object({
    asOf: z.iso.datetime(),
    agents: z.array(SupervisionAgent),
    tasks: z.array(SupervisionTask).max(200),
    liveRuns: z.array(z.object({ id: Id, agentId: Id, agentName: z.string(), taskId: Id.nullable(), startedAt: z.iso.datetime().nullable(), silentForSeconds: z.number().int() })),
    systemActions: z.array(SupervisorAction).max(20),
    openDecisions: z.number().int(),
    /**
     * P10b D9: how many of the company's numbers rest on a fact that has since been replaced, and how many nobody
     * is reading at all. Counts, not lists: the Chief's hourly look should notice that something on the board has
     * moved under her without reading the whole tree to find out.
     */
    staleKeyResults: z.number().int(),
    unmeasuredKeyResults: z.number().int(),
  })
  .meta({ id: "CompanySupervisionView" });
export type CompanySupervisionView = z.infer<typeof CompanySupervisionView>;

const HistoryRun = z.object({ id: Id, status: RunStatus, outcome: RunOutcome.nullable(), summary: z.string().nullable(), failureCode: z.string().nullable(), startedAt: z.iso.datetime().nullable(), finishedAt: z.iso.datetime().nullable(), costCents: z.number().int().nullable() });
/** Everything that happened on one task, oldest first, capped and saying so. */
export const TaskHistory = z
  .object({
    task: SupervisionTask,
    description: z.string(),
    thread: z.array(z.object({ at: z.iso.datetime(), kind: z.enum(["comment", "activity"]), author: z.string(), text: z.string() })),
    runs: z.array(HistoryRun),
    blockers: z.array(z.object({ cause: z.string(), params: z.record(z.string(), z.union([z.string(), z.number()])), since: z.iso.datetime(), resolvedAt: z.iso.datetime().nullable(), resolvedBy: z.string().nullable() })),
    wakes: z.array(z.object({ reason: WakeReason, status: WakeStatus, refusedCode: z.string().nullable(), at: z.iso.datetime() })),
    questions: z.array(z.object({ kind: z.string(), status: z.string(), askedAt: z.iso.datetime() })),
    systemActions: z.array(SupervisorAction),
    truncated: z.boolean(),
  })
  .meta({ id: "TaskHistory" });
export type TaskHistory = z.infer<typeof TaskHistory>;

/** A run as a model reads it: the conversation and the tool calls, never the raw log beyond its tail. */
export const RunTranscript = z
  .object({
    run: HistoryRun.extend({ agentId: Id, taskId: Id.nullable() }),
    events: z.array(z.object({ seq: z.number().int(), kind: z.enum(["status", "assistant", "tool_use", "tool_result", "usage"]), at: z.iso.datetime(), text: z.string() })),
    nextFrom: z.number().int().nullable(),
    logBytes: z.number().int(),
    logTail: z.string(),
  })
  .meta({ id: "RunTranscript" });
export type RunTranscript = z.infer<typeof RunTranscript>;

export interface PlanNode {
  id: string;
  identifier: string;
  title: string;
  status: TaskStatus;
  assigneeName: string | null;
  asked: string;
  produced: string | null;
  documents: string[];
  blockedReason: BlockedReason | null;
  children: PlanNode[];
}
/** Recursive, so it is registered by id: the document refers to `PlanNode` from inside itself rather than inlining forever. */
const PlanNodeSchema: z.ZodType<PlanNode> = z
  .lazy(() => z.object({ id: Id, identifier: z.string(), title: z.string(), status: TaskStatus, assigneeName: z.string().nullable(), asked: z.string(), produced: z.string().nullable(), documents: z.array(z.string()), blockedReason: BlockedReason.nullable(), children: z.array(PlanNodeSchema) }))
  .meta({ id: "PlanNode" });
/** What each part of a plan was asked and what it produced, down from a task or a goal. */
export const PlanTree = z.object({ root: PlanNodeSchema.nullable(), goal: z.object({ id: Id, title: z.string() }).nullable(), nodes: z.number().int(), truncated: z.boolean() }).meta({ id: "PlanTree" });
export type PlanTree = z.infer<typeof PlanTree>;

export const SupervisionLog = z.object({ items: z.array(SupervisorAction) }).meta({ id: "SupervisionLog" });
export type SupervisionLog = z.infer<typeof SupervisionLog>;

// ---- P7: what the supervisor agent may do, and what it found ----

/** What the supervisor agent may do on its own. Reading is always allowed; spending needs a percent. */
export const SupervisorLimits = z
  .object({
    mayReassign: z.boolean().default(true),
    mayWakeWithInstructions: z.boolean().default(true),
    mayPauseAgents: z.boolean().default(true),
    mayCancelRuns: z.boolean().default(true),
    mayForceRelease: z.boolean().default(true),
    /** 0 = may not raise a budget. Else the new ceiling is at most amount × (1 + percent/100), once per window. */
    maxBudgetRaisePercent: z.number().int().min(0).max(50).default(0),
    /** Supervisor runs per hour per company; the sweep's paging and Check now respect it. */
    maxRunsPerHour: z.number().int().min(1).max(60).default(4),
    /** Page the supervisor when a Needs-you stall is this old and the operator has not acted. */
    pageAfterMinutes: z.number().int().min(5).max(1440).default(30),
  })
  .meta({ id: "SupervisorLimits" });
export type SupervisorLimits = z.infer<typeof SupervisorLimits>;

export const FINDING_SEVERITIES = ["info", "stuck", "wrong"] as const;
export const FindingSeverity = z.enum(FINDING_SEVERITIES);
export type FindingSeverity = z.infer<typeof FindingSeverity>;

/** One sentence the supervisor wrote about one thing. Its words, as `agent_blocked` carries an agent's. */
export const SupervisorFinding = z
  .object({
    id: Id,
    supervisorAgentId: Id.nullable(),
    runId: Id.nullable(),
    taskId: Id.nullable(),
    subjectAgentId: Id.nullable(),
    summary: z.string(),
    cause: z.string().nullable(),
    severity: FindingSeverity,
    resolution: z.string().nullable(),
    resolvedByActionId: Id.nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "SupervisorFinding" });
export type SupervisorFinding = z.infer<typeof SupervisorFinding>;
export const SupervisorFindingList = z.object({ items: z.array(SupervisorFinding) }).meta({ id: "SupervisorFindingList" });

export const RecordFinding = z
  .object({
    taskId: Id.optional(),
    agentId: Id.optional(),
    summary: z.string().trim().min(1).max(500),
    cause: BlockedReasonCode.optional(),
    severity: FindingSeverity.default("stuck"),
    /** What was done about it, in a few words, when something was. */
    resolution: z.string().trim().max(500).optional(),
    /** The act (from the supervisor's own log) that resolved it, when one did; clears the task's stall. */
    resolvedByActionId: Id.optional(),
  })
  .refine((v) => v.taskId || v.agentId, "Name the task or the agent the finding is about")
  .meta({ id: "RecordFinding" });
export type RecordFinding = z.infer<typeof RecordFinding>;

/** The acts, each a body the route validates. */
export const WakeAgentBody = z.object({ agentId: Id, taskId: Id.optional(), instructions: z.string().trim().min(1).max(4000) }).meta({ id: "WakeAgentBody" });
export type WakeAgentBody = z.infer<typeof WakeAgentBody>;
export const AgentReasonBody = z.object({ reason: z.string().trim().min(1).max(500) }).meta({ id: "AgentReasonBody" });
export const RaiseBudgetBody = z.object({ percent: z.number().int().min(1).max(50) }).meta({ id: "RaiseBudgetBody" });
/** What one agent may spend this window, bounded by what the company budget still has room for. */
export const RaiseAgentBudgetBody = z.object({ amountCents: z.number().int().min(0), reason: z.string().trim().min(1).max(500) }).meta({ id: "RaiseAgentBudgetBody" });
export type RaiseAgentBudgetBody = z.infer<typeof RaiseAgentBudgetBody>;
export const ReassignBody = z.object({ agentId: Id, reason: z.string().trim().min(1).max(500) }).meta({ id: "SupervisionReassignBody" });
/** What an act answers: the row that records it. */
export const SupervisionAct = z.object({ action: SupervisorAction }).meta({ id: "SupervisionAct" });

// ---- P7: the task monitor and the learnings feed ----

export const MONITOR_VERDICTS = ["clear", "watching", "needs_you", "supervisor", "paged"] as const;
export const MonitorVerdict = z.enum(MONITOR_VERDICTS);
export type MonitorVerdict = z.infer<typeof MonitorVerdict>;
/** One sentence in the task's properties rail: what the system last concluded about this task, when, and after how many acts. */
export const TaskMonitor = z
  .object({
    taskId: Id,
    verdict: MonitorVerdict,
    /** The finding's words when the verdict is `supervisor`; the stall's code otherwise; null when clear. */
    detail: z.string().nullable(),
    lastCheckedAt: z.iso.datetime().nullable(),
    lastCheckedBy: z.enum(["rules", "supervisor"]).nullable(),
    attempt: z.number().int(),
    /** Whether Check now may page the supervisor right now (a supervisor exists and the hourly bound has room). */
    canPage: z.boolean(),
  })
  .meta({ id: "TaskMonitor" });
export type TaskMonitor = z.infer<typeof TaskMonitor>;

export const LEARNING_KINDS = ["finding", "supervisor_action", "system_action", "decision_answered", "case_transition", "case_resolved"] as const;
export const LearningKind = z.enum(LEARNING_KINDS);
export type LearningKind = z.infer<typeof LearningKind>;
/** One thing the company learned, rendered by kind; `text` is the words where there are words (a finding, a decision's answer). */
export const LearningEvent = z
  .object({ id: Id, at: z.iso.datetime(), kind: LearningKind, params: z.record(z.string(), z.union([z.string(), z.number()])), text: z.string().nullable(), taskId: Id.nullable(), agentId: Id.nullable(), href: z.string().nullable() })
  .meta({ id: "LearningEvent" });
export type LearningEvent = z.infer<typeof LearningEvent>;
export const LearningEventList = z.object({ items: z.array(LearningEvent), nextBefore: z.iso.datetime().nullable() }).meta({ id: "LearningEventList" });
export type LearningEventList = z.infer<typeof LearningEventList>;
