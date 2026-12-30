import { z } from "zod";
import { Id } from "../domain/slug";
import { Actor } from "./actors";
import { BlockedReason } from "./blockers";
import { TaskActivityKind, TaskSummary } from "./tasks";

// `TaskCheckout` is declared in tasks.ts (TaskDetail embeds it) and re-exported here with the rest of the runtime shapes.
export { TaskCheckout } from "./tasks";

// ---- Heartbeat policy ----

const heartbeatField = {
  enabled: z.boolean(),
  /** 0 means no timer; the agent runs only on demand. */
  intervalSec: z.number().int().min(0).max(7 * 24 * 3600),
  wakeOnDemand: z.boolean(),
  maxConcurrentRuns: z.number().int().min(1).max(16),
  skipTimerWhenNoActionableWork: z.boolean(),
  maxDailyRuns: z.number().int().min(1).nullable(),
  maxDailyCostCents: z.number().int().min(1).nullable(),
};

export const HeartbeatPolicy = z
  .object({
    enabled: heartbeatField.enabled.default(true),
    intervalSec: heartbeatField.intervalSec.default(0),
    wakeOnDemand: heartbeatField.wakeOnDemand.default(true),
    // UX fixes, Task 10: one run at a time made work wait 33 to 52 minutes for a busy agent. An agent now runs
    // up to five tasks at once. The scheduler never starts two runs on the same task.
    maxConcurrentRuns: heartbeatField.maxConcurrentRuns.default(5),
    skipTimerWhenNoActionableWork: heartbeatField.skipTimerWhenNoActionableWork.default(true),
    maxDailyRuns: heartbeatField.maxDailyRuns.default(null),
    maxDailyCostCents: heartbeatField.maxDailyCostCents.default(null),
  })
  .meta({ id: "HeartbeatPolicy" });
export type HeartbeatPolicy = z.infer<typeof HeartbeatPolicy>;
export const DEFAULT_HEARTBEAT_POLICY: Readonly<HeartbeatPolicy> = Object.freeze(HeartbeatPolicy.parse({}));

/**
 * `AgentPatch.heartbeat`: the same fields, every one optional and none defaulted. zod's `.partial()` keeps `.default()`,
 * so a patch of one field would silently reset the others; the server merges this over the stored policy and
 * validates the result with HeartbeatPolicy.
 */
export const HeartbeatPolicyPatch = z
  .object({
    enabled: heartbeatField.enabled.optional(),
    intervalSec: heartbeatField.intervalSec.optional(),
    wakeOnDemand: heartbeatField.wakeOnDemand.optional(),
    maxConcurrentRuns: heartbeatField.maxConcurrentRuns.optional(),
    skipTimerWhenNoActionableWork: heartbeatField.skipTimerWhenNoActionableWork.optional(),
    maxDailyRuns: heartbeatField.maxDailyRuns.optional(),
    maxDailyCostCents: heartbeatField.maxDailyCostCents.optional(),
  })
  .meta({ id: "HeartbeatPolicyPatch" });
export type HeartbeatPolicyPatch = z.infer<typeof HeartbeatPolicyPatch>;

// ---- Wake queue ----

export const WakeReason = z.enum([
  "assigned",
  "reassigned",
  "commented",
  "mentioned",
  "children_completed",
  "continuation",
  "dependency_cleared",
  "reopened",
  "cancelled",
  /** Reserved for P3; the enum value exists so the P3 migration adds no enum. */
  "approval_approved",
  "checked_out",
  /** An agent asked to be woken later (schedule_wake). */
  "scheduled",
  "timer",
  "manual",
  "retry",
  /** Orphan reconciliation on boot. */
  "recovery",
  /** P3: the operator answered a question or a confirmation the agent asked, and the answer is waiting for it. */
  "question_answered",
  /** The job woke the lead of a team with the tasks of that team that do not move. A member that blocks a task wakes the lead with the same reason. */
  "supervision",
  /**
   * Nothing enqueues this since Part 3 removed the case close. The database enum keeps the value, so the type does.
   * Admission drops it on a closed task like any other wake.
   */
  "task_closed_by_other",
  /**
   * Part 5: a deliverable closed after a send-back or a failed review. The agent that worked it looks back.
   * Admission lets it run on the closed task.
   */
  /** A scheduled task reached its start time. */
  "scheduled_start",
  /** The lead plans the schedule ahead. */
  "plan_ahead",
  /** A goal reached its end day. */
  "goal_ended",
  /** The lead reviews the strategy against the north star. */
  "strategy_review",
  /** Plan Task C1: the person's note asks the lead to change the team's setup. */
  "setup_change",
  /** The person wrote a rule, accepted a proposed rule or restored a removed rule. The lead checks the setup against it. */
  "rule_made",
  /** The person changed the text, the stage or the role of a rule. The lead checks the setup against it. */
  "rule_changed",
  /** The person removed a rule. The lead decides which earlier changes to take back. */
  "rule_removed",
]);
export type WakeReason = z.infer<typeof WakeReason>;

/**
 * The wake reasons nobody asked for at that moment: a clock, a check-in, the supervisor's sweep, or the runtime
 * itself. A run on a task a routine made is automatic whatever the reason.
 */
const AUTOMATIC_REASONS: ReadonlySet<WakeReason> = new Set<WakeReason>(["timer", "scheduled", "supervision", "continuation", "retry", "recovery", "children_completed", "dependency_cleared"]);

/** Whether a run is "automatic" or "asked": the timeline colours each run by this. */
export function runStartedBy(reason: WakeReason, fromRoutine: boolean): "automatic" | "asked" {
  return fromRoutine || AUTOMATIC_REASONS.has(reason) ? "automatic" : "asked";
}

export const WakeStatus = z.enum(["pending", "claimed", "coalesced", "deferred", "refused", "done"]);
export type WakeStatus = z.infer<typeof WakeStatus>;

export const WakeupRequest = z
  .object({
    id: Id,
    companyId: Id,
    agentId: Id,
    taskId: Id.nullable(),
    reason: WakeReason,
    status: WakeStatus,
    requestedBy: Actor.nullable(),
    payload: z.record(z.string(), z.unknown()),
    idempotencyKey: z.string(),
    coalescedCount: z.number().int().nonnegative(),
    coalescedIntoId: Id.nullable(),
    runId: Id.nullable(),
    refusedCode: z.string().nullable(),
    notBefore: z.iso.datetime().nullable(),
    claimedAt: z.iso.datetime().nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "WakeupRequest" });
export type WakeupRequest = z.infer<typeof WakeupRequest>;

/** `POST .../agents/{id}/wakeup`: only what the runtime distinguishes. */
export const WakeupCreate = z
  .object({
    reason: z.enum(["manual", "retry", "scheduled"]).default("manual"),
    taskId: Id.nullable().default(null),
    payload: z.record(z.string(), z.unknown()).default({}),
    idempotencyKey: z.string().min(1).max(240).nullable().default(null),
    forceFreshSession: z.boolean().default(false),
  })
  .meta({ id: "WakeupCreate" });
export type WakeupCreate = z.infer<typeof WakeupCreate>;

/** 202: the wake was enqueued (and may already be a run), or it was refused with the reason the task now carries. */
export const WakeupResult = z
  .object({ wake: WakeupRequest.nullable(), run: z.lazy(() => Run).nullable(), refused: BlockedReason.nullable() })
  .meta({ id: "WakeupResult" });
export type WakeupResult = z.infer<typeof WakeupResult>;

export const WakeupList = z.object({ items: z.array(WakeupRequest) }).meta({ id: "WakeupList" });

// ---- Runs ----

export const RunStatus = z.enum(["queued", "running", "completed", "failed", "cancelled", "scheduled_retry"]);

/**
 * The statuses a run does not come back from. `scheduled_retry` is not one: the run is coming back.
 *
 * Named here rather than matched inline because two things read it — the company-wide event stream, which only
 * carries terminal frames, and the live toasts, which only speak about runs that have stopped — and a list that
 * disagreed between them would be a toast for something still running or silence for something that ended.
 */
export const TERMINAL_RUN_STATUSES: readonly string[] = ["completed", "failed", "cancelled"];
export type RunStatus = z.infer<typeof RunStatus>;
export const RunScope = z.enum(["company", "task"]);
export type RunScope = z.infer<typeof RunScope>;

export const FailureCode = z.enum([
  "adapter_failed",
  "auth_required",
  "provider_quota",
  "transient_upstream",
  /** P4a: the place the run was given would not answer, so the adapter was never reached. Retryable. */
  "environment_unavailable",
  "configuration",
  "setup_invalid",
  "model_access",
  "deadline",
  "orphaned",
  "watchdog_killed",
  "max_turns",
  "cancelled",
  /**
   * Part E, Task E2: the agent's own runtime failed under it. A file write or a shell start failed, so the run could
   * not do its work. The server retries once in a fresh run. The fault is the system's, and the person is not asked.
   */
  "runtime_fault",
]);
export type FailureCode = z.infer<typeof FailureCode>;

/** The result contract: what the run did to its task, computed from effects (see Decisions). */
export const RunOutcome = z.enum(["advanced", "blocked", "needs_followup", "completed", "failed", "no_progress"]);
export type RunOutcome = z.infer<typeof RunOutcome>;

/** How a run was paid for: the operator's own subscription, or the provider's API billed per token. */
export const RunBilling = z.enum(["subscription", "api"]);
export type RunBilling = z.infer<typeof RunBilling>;

export const RunUsage = z
  .object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    cachedInputTokens: z.number().int().nonnegative(),
    /** P3: cache-write tokens, billed above the input rate. Adapters that do not report them write 0. */
    cacheWriteTokens: z.number().int().nonnegative().default(0),
    model: z.string().nullable(),
    provider: z.string().nullable(),
    /** How the run was paid for, as its own CLI reported it. Absent when the adapter cannot tell. */
    billing: RunBilling.nullable().optional(),
  })
  .meta({ id: "RunUsage" });
export type RunUsage = z.infer<typeof RunUsage>;

export const RunEffects = z
  .object({ comments: z.number().int(), taskPatches: z.number().int(), documents: z.number().int(), childTasks: z.number().int(), blocked: z.boolean(), reviewRequested: z.boolean(), wakeScheduled: z.boolean() })
  .meta({ id: "RunEffects" });
export type RunEffects = z.infer<typeof RunEffects>;

/**
 * Part E: the kinds of fault in the agent's own runtime. `file_write` and `shell_start` fail the run. The two browser
 * kinds are faults the server handles while the run goes on. Each one stops the run from asking the person about it.
 */
export const RuntimeFaultKind = z.enum(["file_write", "shell_start", "browser_profile_locked", "browser_limit"]);
export type RuntimeFaultKind = z.infer<typeof RuntimeFaultKind>;

/** Part E, Task E3b: the one setting that clears a known fault. Only the shell's network access is known now. */
export const RuntimeFaultFix = z.object({ agentId: Id, agentName: z.string(), setting: z.literal("networkAccess"), value: z.literal(true) });
export type RuntimeFaultFix = z.infer<typeof RuntimeFaultFix>;

/** Part E, Task E2: the first runtime fault of a run, read from the adapter's events. `path` is the path that failed, when the error names one. */
export const RuntimeFault = z.object({ kind: RuntimeFaultKind, path: z.string().nullable(), error: z.string(), at: z.iso.datetime(), fix: RuntimeFaultFix.optional() });
export type RuntimeFault = z.infer<typeof RuntimeFault>;

/** Written during the run by the agent action routes, the watchdog, and the log writer; its own `runs.marks` column so finish() can never overwrite it. */
export const lookbackOperations: Record<string, string> = {
  find_similar_work: "POST /api/v1/agents/me/similar-work",
  read_similar_work: "GET /api/v1/agents/me/similar-work/:id",
  get_feedback_context: "GET /api/v1/agents/me/feedback-decisions",
  read_feedback_decision: "GET /api/v1/agents/me/feedback-decisions/:id/:revision",
  reflect_on_feedback_decisions: "POST /api/v1/agents/me/feedback-decisions/reflect",
  read_lookback_source: "GET /api/v1/agents/me/lookback/source",
  reflect_on_lookbacks: "POST /api/v1/agents/me/lookback/reflect",
  complete_lookback: "POST /api/v1/agents/me/lookback/complete",
};

export const RunMarks = z.object({
  lookback: z.object({ workProductId: Id, generation: z.number().int().positive() }).optional(),
  assignment: z.object({ phase: z.enum(["owner", "deliveryReview"]), generation: z.number().int(), direction: z.string() }).optional(),
  waitingForTurn: z.boolean().optional(),
  deliveryHandedOff: z.boolean().optional(),
  browserCapacityWaitId: Id.optional(), blocked: z.boolean().optional(), reviewRequested: z.boolean().optional(), wakeScheduled: z.boolean().optional(), watchdogKill: z.boolean().optional(), logTruncated: z.boolean().optional(), runtimeFault: RuntimeFault.optional() });
export type RunMarks = z.infer<typeof RunMarks>;

export const Run = z
  .object({
    id: Id,
    companyId: Id,
    agentId: Id,
    taskId: Id.nullable(),
    wakeId: Id.nullable(),
    scope: RunScope,
    invocationSource: WakeReason,
    status: RunStatus,
    harness: z.string(),
    model: z.string().nullable(),
    sessionId: z.string().nullable(),
    attempt: z.number().int().min(1),
    retryOfRunId: Id.nullable(),
    retryAt: z.iso.datetime().nullable(),
    startedAt: z.iso.datetime().nullable(),
    processStartedAt: z.iso.datetime().nullable(),
    lastOutputAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    executionControlDeadlineAt: z.iso.datetime().nullable(),
    exitCode: z.number().int().nullable(),
    signal: z.string().nullable(),
    usage: RunUsage.nullable(),
    costCents: z.number().int().nonnegative().nullable(),
    /** P3: what the ledger booked for this run (reported, estimated or included), or null while no cost event exists. */
    billedCents: z.number().min(0).nullable(),
    outcome: RunOutcome.nullable(),
    effects: RunEffects.nullable(),
    failureCode: FailureCode.nullable(),
    failureMessage: z.string().nullable(),
    summary: z.string().nullable(),
    logBytes: z.number().int().nonnegative(),
    watchdog: z.enum(["not_applicable", "ok", "snoozed", "suspicious", "critical"]),
    marks: RunMarks.default({}),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Run" });
export type Run = z.infer<typeof Run>;

export const RunListQuery = z.object({
  agentId: Id.optional(),
  taskId: Id.optional(),
  status: z.preprocess((v) => (typeof v === "string" ? [v] : v), z.array(RunStatus).min(1)).optional(),
  /** Runs created at or after this time. */
  from: z.iso.datetime().optional(),
  /** Runs created before this time. */
  to: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).optional(),
});
export type RunListQuery = z.infer<typeof RunListQuery>;

/** The task a listed run worked on. `fromRoutine` is true when a routine made the task. */
export const RunTaskRef = z.object({ id: Id, identifier: z.string(), title: z.string(), fromRoutine: z.boolean() }).meta({ id: "RunTaskRef" });
export type RunTaskRef = z.infer<typeof RunTaskRef>;
/** A run in a list. The company runs list fills `task`. Other lists leave it out. */
export const RunListItem = Run.extend({ task: RunTaskRef.nullable().optional() }).meta({ id: "RunListItem" });
export type RunListItem = z.infer<typeof RunListItem>;

export const RunList = z.object({ items: z.array(RunListItem), nextCursor: z.string().nullable() }).meta({ id: "RunList" });
export type RunList = z.infer<typeof RunList>;

/**
 * What a run did to a task it did not run on. The task's activity kinds name most changes. `updated` is a change of
 * the task's own fields through `update_task`. `document_revised` is a new revision of a document the task owns.
 */
export const TaskRunChangeKind = z.union([TaskActivityKind, z.enum(["updated", "document_revised"])]).meta({ id: "TaskRunChangeKind" });
export type TaskRunChangeKind = z.infer<typeof TaskRunChangeKind>;
export const TaskRunChange = z.object({ kind: TaskRunChangeKind, at: z.iso.datetime() }).meta({ id: "TaskRunChange" });
export type TaskRunChange = z.infer<typeof TaskRunChange>;
/**
 * A run that changed a task while it ran on another task, or on none (a timer run). `task` is the run's own task.
 * `changes` lists what it did on the asked task, oldest first.
 */
export const RunElsewhere = RunListItem.extend({ changes: z.array(TaskRunChange) }).meta({ id: "RunElsewhere" });
export type RunElsewhere = z.infer<typeof RunElsewhere>;
export const RunElsewhereList = z.object({ items: z.array(RunElsewhere) }).meta({ id: "RunElsewhereList" });
export type RunElsewhereList = z.infer<typeof RunElsewhereList>;

/** The run with the agent and task the dashboard card needs, no second query. */
export const LiveRun = z.object({ run: Run, agent: z.object({ id: Id, name: z.string(), slug: z.string() }), task: TaskSummary.nullable() }).meta({ id: "LiveRun" });
export type LiveRun = z.infer<typeof LiveRun>;
export const LiveRuns = z.object({ items: z.array(LiveRun) }).meta({ id: "LiveRuns" });
export type LiveRuns = z.infer<typeof LiveRuns>;

/** `log` frames are bus-only progress notices (seq 0) that say bytes arrived on a stream; they are never persisted. */
export const RunEventKind = z.enum(["status", "system", "assistant", "tool_use", "tool_result", "stderr", "usage", "adapter", "watchdog", "effect", "comment_delivered", "log"]);
export type RunEventKind = z.infer<typeof RunEventKind>;

export const RunEvent = z
  .object({ id: Id, runId: Id, seq: z.number().int().nonnegative(), kind: RunEventKind, data: z.record(z.string(), z.unknown()), createdAt: z.iso.datetime() })
  .meta({ id: "RunEvent" });
export type RunEvent = z.infer<typeof RunEvent>;

export const RunEventsQuery = z.object({ after: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(1000).default(200) });
export const RunEventList = z.object({ items: z.array(RunEvent), nextAfter: z.number().int().nullable() }).meta({ id: "RunEventList" });
export type RunEventList = z.infer<typeof RunEventList>;

/** The log range, `offset` and `limitBytes`: default 256 000 bytes, at most 1 MiB. */
export const RunLogRange = z.object({ offset: z.coerce.number().int().min(0).default(0), limitBytes: z.coerce.number().int().min(1).max(1_048_576).default(256_000) });
export type RunLogRange = z.infer<typeof RunLogRange>;
export const RunLogChunk = z.object({ runId: Id, offset: z.number().int(), content: z.string(), nextOffset: z.number().int().nullable(), totalBytes: z.number().int() }).meta({ id: "RunLogChunk" });
export type RunLogChunk = z.infer<typeof RunLogChunk>;

export const WatchdogDecisionKind = z.enum(["snooze", "dismiss", "kill"]);
export const WatchdogDecisionCreate = z
  .object({ decision: WatchdogDecisionKind, snoozeMinutes: z.number().int().min(1).max(24 * 60).optional(), note: z.string().max(4000).optional() })
  .refine((d) => d.decision !== "snooze" || d.snoozeMinutes !== undefined, "snooze needs snoozeMinutes")
  .meta({ id: "WatchdogDecisionCreate" });
export type WatchdogDecisionCreate = z.infer<typeof WatchdogDecisionCreate>;
export const WatchdogDecision = z
  .object({ id: Id, runId: Id, decision: WatchdogDecisionKind, snoozedUntil: z.iso.datetime().nullable(), note: z.string().nullable(), decidedBy: Actor.nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "WatchdogDecision" });
export type WatchdogDecision = z.infer<typeof WatchdogDecision>;
export const WatchdogDecisionList = z.object({ items: z.array(WatchdogDecision) }).meta({ id: "WatchdogDecisionList" });
export type WatchdogDecisionList = z.infer<typeof WatchdogDecisionList>;

// ---- Agent runtime state and controls ----

export const AgentRuntimeState = z
  .object({
    pausedAt: z.iso.datetime().nullable(),
    lastError: z.string().nullable(),
    blockedReason: BlockedReason.nullable(),
    lastRunAt: z.iso.datetime().nullable(),
    nextCheckInAt: z.iso.datetime().nullable(),
    runningRuns: z.number().int().nonnegative(),
  })
  .meta({ id: "AgentRuntimeState" });
export type AgentRuntimeState = z.infer<typeof AgentRuntimeState>;

// ---- Agent API keys ----

/** `standing` keys are the agent's own (issued at hire, listed on the agent page); `run` keys are minted per run by the executor, revoked when it ends, and never listed. */
export const AgentApiKeyPurpose = z.enum(["standing", "run"]);
export const AgentApiKey = z
  .object({ id: Id, agentId: Id, name: z.string(), purpose: AgentApiKeyPurpose, keyPrefix: z.string(), claims: z.array(z.string()), createdAt: z.iso.datetime(), lastUsedAt: z.iso.datetime().nullable(), revokedAt: z.iso.datetime().nullable() })
  .meta({ id: "AgentApiKey" });
export type AgentApiKey = z.infer<typeof AgentApiKey>;
/** The only response that ever carries the plaintext. */
export const AgentApiKeyIssued = AgentApiKey.extend({ token: z.string() }).meta({ id: "AgentApiKeyIssued" });
export type AgentApiKeyIssued = z.infer<typeof AgentApiKeyIssued>;
export const AgentApiKeyCreate = z.object({ name: z.string().trim().min(1).max(120).default("default") }).meta({ id: "AgentApiKeyCreate" });
export const AgentApiKeyList = z.object({ items: z.array(AgentApiKey) }).meta({ id: "AgentApiKeyList" });

// ---- Queued comments, the agent's own views ----

export const QueuedCommentMode = z.enum(["steer", "interrupt"]);
export const QueuedComment = z
  .object({ id: Id, taskId: Id, author: Actor.nullable(), body: z.string(), mode: QueuedCommentMode, position: z.number().int(), status: z.enum(["queued", "delivered", "discarded"]), deliveredRunId: Id.nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "QueuedComment" });
export type QueuedComment = z.infer<typeof QueuedComment>;
export const QueuedCommentCreate = z.object({ body: z.string().trim().min(1).max(50000), mode: QueuedCommentMode.default("steer") }).meta({ id: "QueuedCommentCreate" });
export type QueuedCommentCreate = z.infer<typeof QueuedCommentCreate>;
export const QueuedCommentOrder = z.object({ orderedIds: z.array(Id).min(1) }).meta({ id: "QueuedCommentOrder" });
export type QueuedCommentOrder = z.infer<typeof QueuedCommentOrder>;
export const QueuedCommentList = z.object({ items: z.array(QueuedComment) }).meta({ id: "QueuedCommentList" });
export type QueuedCommentList = z.infer<typeof QueuedCommentList>;

export const AgentMe = z
  .object({ id: Id, companyId: Id, slug: z.string(), name: z.string(), title: z.string(), charter: z.string(), status: z.string(), runId: Id.nullable(), taskId: Id.nullable(), claims: z.array(z.string()) })
  .meta({ id: "AgentMe" });
export type AgentMe = z.infer<typeof AgentMe>;

/** The agent's assigned open tasks with what blocks them. */
export const AgentInboxItem = z
  .object({ task: TaskSummary, blockedReason: BlockedReason.nullable(), checkedOutByMe: z.boolean(), openChildren: z.number().int(), openBlockers: z.array(z.string()) })
  .meta({ id: "AgentInboxItem" });
export const AgentInbox = z.object({ items: z.array(AgentInboxItem) }).meta({ id: "AgentInbox" });
export type AgentInbox = z.infer<typeof AgentInbox>;

// ---- Harness registry ----

export const HarnessConfigField = z
  .object({
    key: z.string(),
    label: z.string(),
    type: z.enum(["text", "number", "toggle", "select", "textarea", "secret"]),
    options: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
    default: z.union([z.string(), z.number(), z.boolean()]).nullable().optional(),
    hint: z.string().optional(),
    required: z.boolean().optional(),
  })
  .meta({ id: "HarnessConfigField" });
export type HarnessConfigField = z.infer<typeof HarnessConfigField>;
export const EnvironmentCheck = z.object({ code: z.string(), level: z.enum(["info", "warn", "error"]), message: z.string(), hint: z.string().optional() }).meta({ id: "EnvironmentCheck" });
export type EnvironmentCheck = z.infer<typeof EnvironmentCheck>;
export const EnvironmentTest = z.object({ harness: z.string(), status: z.enum(["pass", "warn", "fail"]), checks: z.array(EnvironmentCheck), testedAt: z.iso.datetime() }).meta({ id: "EnvironmentTest" });
export type EnvironmentTest = z.infer<typeof EnvironmentTest>;

export const AgentHarnessPatch = z.object({ kind: z.string().min(1), config: z.record(z.string(), z.unknown()).default({}) }).meta({ id: "AgentHarnessPatch" });
export type AgentHarnessPatch = z.infer<typeof AgentHarnessPatch>;
