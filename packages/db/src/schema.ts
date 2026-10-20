import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { AgentHarness, AgentPermissions, ApprovalSubject, BlockedReasonParams, CompanySettings, HeartbeatPolicy, RunEffects, RunMarks, RunUsage, SourceTrust } from "@hindsight-os/shared";

export const hos = pgSchema("hindsight_os");

// Enums (one Postgres type each, inside the schema).
export const actorKind = hos.enum("actor_kind", ["agent", "user"]);
export const memberRole = hos.enum("member_role", ["owner", "admin", "member"]);
/** Kept in step with AGENT_ROLES in packages/shared/src/domain/roles.ts (the migrate test checks the enum against it). */
export const agentRole = hos.enum("agent_role", ["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general"]);
// `draft` stays: dropping a Postgres enum value needs a type rebuild. Migration 0001 cleared the rows and nothing writes it.
export const agentStatus = hos.enum("agent_status", ["draft", "active", "paused", "retired", "pending_approval"]);
export const goalStatus = hos.enum("goal_status", ["active", "achieved", "abandoned"]);
export const documentOwnerKind = hos.enum("document_owner_kind", ["company", "agent", "goal", "task"]);
export const documentFormat = hos.enum("document_format", ["markdown"]);
export const projectStatus = hos.enum("project_status", ["planned", "active", "completed", "cancelled"]);
export const taskStatus = hos.enum("task_status", ["triage", "backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"]);
export const taskRelationKind = hos.enum("task_relation_kind", ["blocks", "relates_to", "duplicates"]);
export const taskActivityKind = hos.enum("task_activity_kind", [
  "created",
  "status_changed",
  "assigned",
  "priority_changed",
  "relation_added",
  "relation_removed",
  "parent_changed",
  "project_changed",
  "commented",
  "run_started",
  "run_finished",
  "blocked",
  "unblocked",
  "checked_out",
  "released",
  "wake_refused",
  "comment_queued",
  // ---- P3 governance and money ----
  "approval_requested",
  "approval_decided",
  "question_asked",
  "question_answered",
  "budget_incident",
  "supervisor_action",
  "promoted",
]);
export const hindsightEntityKind = hos.enum("hindsight_entity_kind", ["company", "agent", "task", "comment", "project", "goal", "document"]);
export const hindsightKind = hos.enum("hindsight_kind", ["document", "memory", "operation", "attachment", "mental_model", "directive", "knowledge_page"]);

// ---- P2 runtime core ----
export const wakeReason = hos.enum("wake_reason", [
  "assigned", "reassigned", "commented", "mentioned", "children_completed", "continuation", "dependency_cleared", "reopened", "cancelled",
  "approval_approved", "checked_out", "scheduled", "timer", "manual", "retry", "recovery",
  /** P3: the answer-delivery wake. A real ALTER TYPE in 0006; P2 reserved `approval_approved` and nothing else. */
  "question_answered",
]);
export const wakeStatus = hos.enum("wake_status", ["pending", "claimed", "coalesced", "deferred", "refused", "done"]);
export const runStatus = hos.enum("run_status", ["queued", "running", "completed", "failed", "cancelled", "scheduled_retry"]);
export const runScope = hos.enum("run_scope", ["company", "task"]);
export const runEventKind = hos.enum("run_event_kind", ["status", "system", "assistant", "tool_use", "tool_result", "stderr", "usage", "adapter", "watchdog", "effect", "comment_delivered", "log"]);
export const logStream = hos.enum("log_stream", ["stdout", "stderr", "system"]);
export const watchdogDecisionKind = hos.enum("watchdog_decision_kind", ["snooze", "dismiss", "kill"]);
export const queuedCommentMode = hos.enum("queued_comment_mode", ["steer", "interrupt"]);
export const queuedCommentStatus = hos.enum("queued_comment_status", ["queued", "delivered", "discarded"]);
export const blockerResolution = hos.enum("blocker_resolution", ["wake_admitted", "run_advanced", "operator", "superseded"]);

// ---- P3 governance and money ----
export const approvalKind = hos.enum("approval_kind", ["hire_agent", "budget_override", "generic"]);
export const approvalStatus = hos.enum("approval_status", ["pending", "revision_requested", "approved", "rejected", "cancelled"]);
export const interactionKind = hos.enum("interaction_kind", ["questions", "confirmation", "checkbox_confirmation", "item_verdicts", "suggested_tasks"]);
export const interactionStatus = hos.enum("interaction_status", ["pending", "answered", "accepted", "rejected", "withdrawn"]);
export const deliveryStatus = hos.enum("delivery_status", ["not_applicable", "pending", "delivered", "failed"]);
export const budgetScopeKind = hos.enum("budget_scope_kind", ["company", "project", "agent"]);
export const budgetWindowKind = hos.enum("budget_window_kind", ["day", "week", "month"]);
export const unpricedUsagePolicy = hos.enum("unpriced_usage_policy", ["block", "allow"]);
export const reservationState = hos.enum("reservation_state", ["held", "settled", "released"]);
export const thresholdKind = hos.enum("threshold_kind", ["warn", "hard"]);
export const incidentStatus = hos.enum("incident_status", ["open", "resolved", "dismissed"]);
export const incidentResolution = hos.enum("incident_resolution", ["keep_paused", "raise_budget_and_resume"]);
export const costStatus = hos.enum("cost_status", ["reported", "estimated", "unpriced"]);
export const pauseReason = hos.enum("pause_reason", ["manual", "budget"]);
export const supervisorActionKind = hos.enum("supervisor_action_kind", ["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke"]);

// Builders are functions so every table gets its own instance.
const tz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => tz("created_at").notNull().defaultNow();
const updatedAt = () => tz("updated_at").notNull().defaultNow();
const companyId = () =>
  uuid("company_id")
    .notNull()
    .references(() => companies.id, { onDelete: "cascade" });
/** Spec §5 actor pattern: `<name>_kind` and `<name>_id` are both set or both null; existence is validated by the service. */
const actorPair = (constraint: string, kind: AnyPgColumn, id: AnyPgColumn) => check(constraint, sql`(${kind} IS NULL) = (${id} IS NULL)`);

export const users = hos.table("users", {
  id: uuid("id").primaryKey(),
  displayName: text("display_name").notNull(),
  email: text("email"),
  avatarSeed: text("avatar_seed").notNull(),
  createdAt: createdAt(),
});

export const companies = hos.table(
  "companies",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    mission: text("mission").notNull().default(""),
    settings: jsonb("settings").$type<CompanySettings>().notNull(),
    taskKey: text("task_key").notNull(),
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    hindsightBankId: text("hindsight_bank_id"),
    pauseReason: pauseReason("pause_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("companies_task_key_format", sql`${t.taskKey} ~ '^[A-Z]{2,6}$'`)],
);

export const companyMembers = hos.table(
  "company_members",
  {
    companyId: companyId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull().default("member"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId] })],
);

export const agents = hos.table(
  "agents",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    role: agentRole("role").notNull().default("general"),
    title: text("title").notNull(),
    charter: text("charter").notNull().default(""),
    status: agentStatus("status").notNull().default("active"),
    reportsToAgentId: uuid("reports_to_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    /** P1: set when the hiring actor was an agent, which is also what makes the hire `pending_approval`. */
    hiredByAgentId: uuid("hired_by_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    harness: jsonb("harness").$type<AgentHarness>(),
    /** P3 trust: the preset, the extras and revocations on top of it, the low-trust boundary, and the assignment rule. */
    permissions: jsonb("permissions")
      .$type<AgentPermissions>()
      .notNull()
      .default(sql`'{"preset":"standard","extraClaims":[],"revokedClaims":[],"boundary":null,"assignment":{"mode":"company_default","blockAssignment":false}}'::jsonb`),
    heartbeat: jsonb("heartbeat").$type<HeartbeatPolicy>().notNull().default(sql`'{"enabled":true,"intervalSec":0,"wakeOnDemand":true,"maxConcurrentRuns":1,"skipTimerWhenNoActionableWork":true,"maxDailyRuns":null,"maxDailyCostCents":null}'::jsonb`),
    pausedAt: tz("paused_at"),
    pauseReason: pauseReason("pause_reason"),
    lastError: text("last_error"),
    blockedReasonCode: text("blocked_reason_code"),
    blockedReasonParams: jsonb("blocked_reason_params").$type<BlockedReasonParams>(),
    blockedSince: tz("blocked_since"),
    lastRunAt: tz("last_run_at"),
    /** Paperclip's agents.lastHeartbeatAt: the last timer consideration; the next check-in is derived as lastCheckInAt + intervalSec. */
    lastCheckInAt: tz("last_check_in_at"),
    avatarSeed: text("avatar_seed").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("agents_company_slug_unique").on(t.companyId, t.slug),
    index("agents_company_id_idx").on(t.companyId),
    index("agents_reports_to_idx").on(t.reportsToAgentId),
    index("agents_last_check_in_idx").on(t.lastCheckInAt),
  ],
);

export const goals = hos.table(
  "goals",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: goalStatus("status").notNull().default("active"),
    parentGoalId: uuid("parent_goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    ownerKind: actorKind("owner_kind"),
    ownerId: uuid("owner_id"),
    targetDate: date("target_date"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("goals_company_slug_unique").on(t.companyId, t.slug),
    index("goals_company_id_idx").on(t.companyId),
    actorPair("goals_owner_pair", t.ownerKind, t.ownerId),
  ],
);

export const documents = hos.table(
  "documents",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    ownerKind: documentOwnerKind("owner_kind").notNull(),
    ownerId: uuid("owner_id").notNull(),
    key: text("key").notNull(),
    title: text("title").notNull(),
    format: documentFormat("format").notNull().default("markdown"),
    // Nullable: set in the same transaction that inserts revision 1 (spec §5).
    currentRevisionId: uuid("current_revision_id").references((): AnyPgColumn => documentRevisions.id, { onDelete: "set null" }),
    sourceTrust: jsonb("source_trust").$type<SourceTrust>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("documents_owner_key_unique").on(t.ownerKind, t.ownerId, t.key),
    index("documents_company_owner_idx").on(t.companyId, t.ownerKind, t.ownerId),
  ],
);

export const documentRevisions = hos.table(
  "document_revisions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    body: text("body").notNull(),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    summary: text("summary"),
    /** The run that wrote the revision, when an agent did. */
    runId: uuid("run_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("document_revisions_document_number_unique").on(t.documentId, t.revisionNumber),
    check("document_revisions_number_positive", sql`${t.revisionNumber} >= 1`),
    actorPair("document_revisions_author_pair", t.authorKind, t.authorId),
  ],
);

export const projects = hos.table(
  "projects",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    summary: text("summary").notNull().default(""),
    status: projectStatus("status").notNull().default("planned"),
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
    leadKind: actorKind("lead_kind"),
    leadId: uuid("lead_id"),
    startDate: date("start_date"),
    targetDate: date("target_date"),
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    pauseReason: pauseReason("pause_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("projects_company_key_unique").on(t.companyId, t.key),
    index("projects_company_id_idx").on(t.companyId),
    check("projects_key_format", sql`${t.key} ~ '^[A-Z]{2,6}$'`),
    actorPair("projects_lead_pair", t.leadKind, t.leadId),
  ],
);

export const tasks = hos.table(
  "tasks",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    identifier: text("identifier").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: taskStatus("status").notNull().default("todo"),
    priority: integer("priority").notNull().default(0),
    assigneeKind: actorKind("assignee_kind"),
    assigneeId: uuid("assignee_id"),
    parentTaskId: uuid("parent_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
    dueDate: date("due_date"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    completedAt: tz("completed_at"),
    blockedReasonCode: text("blocked_reason_code"),
    blockedReasonParams: jsonb("blocked_reason_params").$type<BlockedReasonParams>(),
    blockedSince: tz("blocked_since"),
    /** The run that created the task through the agent API (Task 9 counts delegation as an effect). */
    createdByRunId: uuid("created_by_run_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("tasks_company_identifier_unique").on(t.companyId, t.identifier),
    index("tasks_company_status_idx").on(t.companyId, t.status),
    index("tasks_company_project_idx").on(t.companyId, t.projectId),
    index("tasks_company_goal_idx").on(t.companyId, t.goalId),
    index("tasks_parent_idx").on(t.parentTaskId),
    index("tasks_company_blocked_idx").on(t.companyId, t.blockedReasonCode),
    check("tasks_priority_range", sql`${t.priority} BETWEEN 0 AND 4`),
    actorPair("tasks_assignee_pair", t.assigneeKind, t.assigneeId),
    actorPair("tasks_created_by_pair", t.createdByKind, t.createdById),
  ],
);

export const taskRelations = hos.table(
  "task_relations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    relatedTaskId: uuid("related_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    kind: taskRelationKind("kind").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("task_relations_unique").on(t.taskId, t.relatedTaskId, t.kind),
    check("task_relations_not_self", sql`${t.taskId} <> ${t.relatedTaskId}`),
    index("task_relations_related_idx").on(t.relatedTaskId),
  ],
);

export const taskComments = hos.table(
  "task_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    body: text("body").notNull(),
    sourceTrust: jsonb("source_trust").$type<SourceTrust>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    editedAt: tz("edited_at"),
  },
  (t) => [index("task_comments_task_idx").on(t.taskId, t.createdAt), actorPair("task_comments_author_pair", t.authorKind, t.authorId)],
);

export const taskActivity = hos.table(
  "task_activity",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    actorKind: actorKind("actor_kind"),
    actorId: uuid("actor_id"),
    kind: taskActivityKind("kind").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [
    index("task_activity_task_idx").on(t.taskId, t.createdAt),
    index("task_activity_company_recent_idx").on(t.companyId, t.createdAt),
    actorPair("task_activity_actor_pair", t.actorKind, t.actorId),
  ],
);

/** Roadmap P0 inbox read state: one row per user and task, written with now() when the task page opens. Unread = no row, or activity on the task after `last_read_at`. */
export const taskReadStates = hos.table(
  "task_read_states",
  {
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lastReadAt: tz("last_read_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_read_states_company_user_idx").on(t.companyId, t.userId)],
);

/** Roadmap P0 inbox dismissals: hides the task from the user's inbox until activity after `dismissed_at` brings it back. */
export const taskInboxDismissals = hos.table(
  "task_inbox_dismissals",
  {
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dismissedAt: tz("dismissed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_inbox_dismissals_company_user_idx").on(t.companyId, t.userId)],
);

export const hindsightLinks = hos.table(
  "hindsight_links",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    entityKind: hindsightEntityKind("entity_kind").notNull(),
    entityId: uuid("entity_id").notNull(),
    bankId: text("bank_id").notNull(),
    hindsightKind: hindsightKind("hindsight_kind").notNull(),
    hindsightId: text("hindsight_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("hindsight_links_unique").on(t.entityKind, t.entityId, t.hindsightKind, t.hindsightId),
    index("hindsight_links_company_idx").on(t.companyId),
  ],
);

// ---- P2 runtime core tables ----

export const agentApiKeys = hos.table(
  "agent_api_keys",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    purpose: text("purpose").notNull().default("standing"),
    keyPrefix: text("key_prefix").notNull(),
    /** sha256 hex of the plaintext; the plaintext is returned once at issue and never stored (Paperclip agent-records.ts:14-20). */
    keyHash: text("key_hash").notNull().unique(),
    claims: jsonb("claims").$type<string[]>().notNull(),
    lastUsedAt: tz("last_used_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("agent_api_keys_agent_idx").on(t.companyId, t.agentId)],
);

export const agentWakeupRequests = hos.table(
  "agent_wakeup_requests",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    reason: wakeReason("reason").notNull(),
    status: wakeStatus("status").notNull().default("pending"),
    requestedByKind: actorKind("requested_by_kind"),
    requestedById: uuid("requested_by_id"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    idempotencyKey: text("idempotency_key").notNull(),
    coalescedCount: integer("coalesced_count").notNull().default(0),
    coalescedIntoId: uuid("coalesced_into_id"),
    runId: uuid("run_id"),
    refusedCode: text("refused_code"),
    notBefore: tz("not_before"),
    claimedAt: tz("claimed_at"),
    resolvedAt: tz("resolved_at"),
    /** Bounded lock retries (Decisions: admission_lock). */
    claimAttempts: integer("claim_attempts").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    unique("agent_wakeup_requests_idempotency_unique").on(t.companyId, t.idempotencyKey),
    index("agent_wakeup_requests_due_idx").on(t.status, t.notBefore, t.createdAt),
    index("agent_wakeup_requests_agent_idx").on(t.agentId, t.status),
    index("agent_wakeup_requests_task_idx").on(t.taskId, t.status),
    actorPair("agent_wakeup_requests_requested_by_pair", t.requestedByKind, t.requestedById),
  ],
);

export const runs = hos.table(
  "runs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    wakeId: uuid("wake_id").references(() => agentWakeupRequests.id, { onDelete: "set null" }),
    scope: runScope("scope").notNull(),
    invocationSource: wakeReason("invocation_source").notNull(),
    status: runStatus("status").notNull().default("queued"),
    harness: text("harness").notNull(),
    model: text("model"),
    sessionId: text("session_id"),
    attempt: integer("attempt").notNull().default(1),
    retryOfRunId: uuid("retry_of_run_id"),
    retryAt: tz("retry_at"),
    startedAt: tz("started_at"),
    processStartedAt: tz("process_started_at"),
    lastOutputAt: tz("last_output_at"),
    finishedAt: tz("finished_at"),
    executionControlDeadlineAt: tz("execution_control_deadline_at"),
    exitCode: integer("exit_code"),
    signal: text("signal"),
    usage: jsonb("usage").$type<RunUsage>(),
    costCents: integer("cost_cents"),
    outcome: text("outcome"),
    effects: jsonb("effects").$type<RunEffects>(),
    failureCode: text("failure_code"),
    failureMessage: text("failure_message"),
    summary: text("summary"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    /** Written during the run by the agent action routes and the watchdog (blocked, reviewRequested, wakeScheduled, watchdogKill); its own column so finish() can never overwrite it. */
    marks: jsonb("marks").$type<RunMarks>().notNull().default(sql`'{}'::jsonb`),
    logBytes: bigint("log_bytes", { mode: "number" }).notNull().default(0),
    /** Paperclip heartbeat_runs.next_event_seq: the allocator for run_events.seq (Task 5). */
    nextEventSeq: integer("next_event_seq").notNull().default(1),
    watchdog: text("watchdog").notNull().default("ok"),
    watchdogSnoozedUntil: tz("watchdog_snoozed_until"),
    watchdogDismissed: boolean("watchdog_dismissed").notNull().default(false),
    cancelRequestedAt: tz("cancel_requested_at"),
    forceFreshSession: boolean("force_fresh_session").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("runs_company_created_idx").on(t.companyId, t.createdAt),
    index("runs_agent_status_idx").on(t.agentId, t.status),
    index("runs_task_idx").on(t.taskId, t.createdAt),
    index("runs_status_idx").on(t.status),
    check("runs_attempt_positive", sql`${t.attempt} >= 1`),
  ],
);

export const runEvents = hos.table(
  "run_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    kind: runEventKind("kind").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [unique("run_events_run_seq_unique").on(t.runId, t.seq)],
);

export const runLogs = hos.table(
  "run_logs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    stream: logStream("stream").notNull(),
    byteOffset: bigint("byte_offset", { mode: "number" }).notNull(),
    byteLength: integer("byte_length").notNull(),
    chunk: text("chunk").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("run_logs_run_seq_unique").on(t.runId, t.seq), index("run_logs_run_offset_idx").on(t.runId, t.byteOffset)],
);

export const runWatchdogDecisions = hos.table(
  "run_watchdog_decisions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    decision: watchdogDecisionKind("decision").notNull(),
    snoozedUntil: tz("snoozed_until"),
    note: text("note"),
    decidedByKind: actorKind("decided_by_kind"),
    decidedById: uuid("decided_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("run_watchdog_decisions_run_idx").on(t.runId), actorPair("run_watchdog_decisions_actor_pair", t.decidedByKind, t.decidedById)],
);

export const taskCheckouts = hos.table("task_checkouts", {
  taskId: uuid("task_id").primaryKey().references(() => tasks.id, { onDelete: "cascade" }),
  companyId: companyId(),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
  checkedOutAt: tz("checked_out_at").notNull().defaultNow(),
  forced: boolean("forced").notNull().default(false),
});

export const queuedComments = hos.table(
  "queued_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    body: text("body").notNull(),
    mode: queuedCommentMode("mode").notNull().default("steer"),
    position: integer("position").notNull(),
    status: queuedCommentStatus("status").notNull().default("queued"),
    deliveredRunId: uuid("delivered_run_id"),
    deliveredAt: tz("delivered_at"),
    createdAt: createdAt(),
  },
  (t) => [index("queued_comments_task_idx").on(t.taskId, t.status, t.position), actorPair("queued_comments_author_pair", t.authorKind, t.authorId)],
);

export const taskBlockers = hos.table(
  "task_blockers",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    cause: text("cause").notNull(),
    params: jsonb("params").$type<BlockedReasonParams>().notNull().default(sql`'{}'::jsonb`),
    runId: uuid("run_id"),
    wakeId: uuid("wake_id"),
    since: tz("since").notNull().defaultNow(),
    resolvedAt: tz("resolved_at"),
    resolvedBy: blockerResolution("resolved_by"),
  },
  (t) => [index("task_blockers_task_idx").on(t.taskId, t.since), index("task_blockers_open_idx").on(t.companyId, t.resolvedAt)],
);

/** The harness session an agent keeps per task, so a second run on the same task resumes the conversation (Paperclip sessionParams). */
export const agentTaskSessions = hos.table(
  "agent_task_sessions",
  {
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    companyId: companyId(),
    harness: text("harness").notNull(),
    sessionId: text("session_id").notNull(),
    cwd: text("cwd"),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.taskId] })],
);

// ---- P3 governance and money tables ----

export const approvals = hos.table(
  "approvals",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    kind: approvalKind("kind").notNull(),
    status: approvalStatus("status").notNull().default("pending"),
    title: text("title").notNull(),
    rationale: text("rationale").notNull().default(""),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** What is being approved, rendered as the thing itself by the web (roadmap allowed enhancement 2). A row written
     * before 0007, or by a requester that sent nothing renderable, reads as `unrenderable` and the card says so. */
    subject: jsonb("subject").$type<ApprovalSubject>().notNull().default(sql`'{"kind":"unrenderable"}'::jsonb`),
    requestedByKind: actorKind("requested_by_kind"),
    requestedById: uuid("requested_by_id"),
    decisionNote: text("decision_note"),
    decidedByKind: actorKind("decided_by_kind"),
    decidedById: uuid("decided_by_id"),
    decidedAt: tz("decided_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("approvals_company_status_idx").on(t.companyId, t.status, t.kind),
    actorPair("approvals_requested_by_pair", t.requestedByKind, t.requestedById),
    actorPair("approvals_decided_by_pair", t.decidedByKind, t.decidedById),
  ],
);

export const taskApprovals = hos.table(
  "task_approvals",
  {
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    approvalId: uuid("approval_id")
      .notNull()
      .references(() => approvals.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.approvalId] }), index("task_approvals_approval_idx").on(t.approvalId)],
);

export const approvalComments = hos.table(
  "approval_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    approvalId: uuid("approval_id")
      .notNull()
      .references(() => approvals.id, { onDelete: "cascade" }),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("approval_comments_approval_idx").on(t.approvalId, t.createdAt), actorPair("approval_comments_author_pair", t.authorKind, t.authorId)],
);

export const taskInteractions = hos.table(
  "task_interactions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    kind: interactionKind("kind").notNull(),
    status: interactionStatus("status").notNull().default("pending"),
    title: text("title").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    requestedByAgentId: uuid("requested_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    sourceRunId: uuid("source_run_id"),
    idempotencyKey: text("idempotency_key"),
    resolvedByKind: actorKind("resolved_by_kind"),
    resolvedById: uuid("resolved_by_id"),
    resolvedAt: tz("resolved_at"),
    delivery: deliveryStatus("delivery").notNull().default("not_applicable"),
    deliveryAttempts: integer("delivery_attempts").notNull().default(0),
    deliveredAt: tz("delivered_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("task_interactions_task_idx").on(t.taskId, t.createdAt),
    index("task_interactions_company_status_idx").on(t.companyId, t.status),
    uniqueIndex("task_interactions_idempotency_unique").on(t.companyId, t.taskId, t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
    actorPair("task_interactions_resolved_by_pair", t.resolvedByKind, t.resolvedById),
  ],
);

export const budgetPolicies = hos.table(
  "budget_policies",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    scopeKind: budgetScopeKind("scope_kind").notNull(),
    scopeId: uuid("scope_id").notNull(),
    windowKind: budgetWindowKind("window_kind").notNull().default("month"),
    amountCents: integer("amount_cents").notNull().default(0),
    reservationCents: integer("reservation_cents").notNull().default(0),
    warnPercent: integer("warn_percent").notNull().default(80),
    hardStopEnabled: boolean("hard_stop_enabled").notNull().default(true),
    unpricedUsagePolicy: unpricedUsagePolicy("unpriced_usage_policy").notNull().default("block"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("budget_policies_scope_window_unique").on(t.companyId, t.scopeKind, t.scopeId, t.windowKind),
    check("budget_policies_warn_range", sql`${t.warnPercent} BETWEEN 1 AND 99`),
    check("budget_policies_amounts", sql`${t.amountCents} >= 0 AND ${t.reservationCents} >= 0`),
  ],
);

export const budgetReservations = hos.table(
  "budget_reservations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => budgetPolicies.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    projectId: uuid("project_id"),
    amountCents: integer("amount_cents").notNull().default(0),
    state: reservationState("state").notNull().default("held"),
    createdAt: createdAt(),
    settledAt: tz("settled_at"),
  },
  (t) => [unique("budget_reservations_policy_run_unique").on(t.policyId, t.runId), index("budget_reservations_held_idx").on(t.policyId, t.state)],
);

export const budgetIncidents = hos.table(
  "budget_incidents",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => budgetPolicies.id, { onDelete: "cascade" }),
    scopeKind: budgetScopeKind("scope_kind").notNull(),
    scopeId: uuid("scope_id").notNull(),
    windowKind: budgetWindowKind("window_kind").notNull(),
    windowStart: tz("window_start").notNull(),
    windowEnd: tz("window_end").notNull(),
    thresholdKind: thresholdKind("threshold_kind").notNull(),
    amountLimitCents: integer("amount_limit_cents").notNull(),
    amountObservedCents: numeric("amount_observed_cents", { precision: 20, scale: 6 }).notNull(),
    status: incidentStatus("status").notNull().default("open"),
    resolution: incidentResolution("resolution"),
    resolvedAt: tz("resolved_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("budget_incidents_open_unique").on(t.policyId, t.windowStart, t.thresholdKind).where(sql`${t.status} = 'open'`),
    index("budget_incidents_company_status_idx").on(t.companyId, t.status),
  ],
);

export const costEvents = hos.table(
  "cost_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** No FK: the ledger outlives a pruned run row. */
    runId: uuid("run_id"),
    responsibleUserId: uuid("responsible_user_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costCents: numeric("cost_cents", { precision: 20, scale: 6 }).notNull().default("0"),
    status: costStatus("status").notNull(),
    pricingVersion: text("pricing_version"),
    pricing: jsonb("pricing").$type<Record<string, unknown>>(),
    occurredAt: tz("occurred_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("cost_events_company_key_unique").on(t.companyId, t.idempotencyKey),
    index("cost_events_company_occurred_idx").on(t.companyId, t.occurredAt),
    index("cost_events_agent_occurred_idx").on(t.agentId, t.occurredAt),
    index("cost_events_project_occurred_idx").on(t.projectId, t.occurredAt),
    index("cost_events_task_idx").on(t.taskId),
    index("cost_events_run_idx").on(t.runId),
    check("cost_events_non_negative", sql`${t.costCents} >= 0`),
  ],
);

export const runUsageReceipts = hos.table(
  "run_usage_receipts",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    runId: uuid("run_id").notNull(),
    sequence: integer("sequence").notNull(),
    receipt: jsonb("receipt").$type<Record<string, unknown>>().notNull(),
    complete: boolean("complete").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [unique("run_usage_receipts_run_sequence_unique").on(t.runId, t.sequence), check("run_usage_receipts_sequence_positive", sql`${t.sequence} >= 1`)],
);

export const supervisorActions = hos.table(
  "supervisor_actions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    runId: uuid("run_id"),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    cause: text("cause").notNull(),
    action: supervisorActionKind("action").notNull(),
    /** The blocked-reason code the task now carries and the params its sentence needs; the web renders them, nothing is stored as prose. */
    code: text("code").notNull(),
    params: jsonb("params").$type<Record<string, string | number>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [
    index("supervisor_actions_company_recent_idx").on(t.companyId, t.createdAt),
    index("supervisor_actions_task_idx").on(t.taskId),
    index("supervisor_actions_run_idx").on(t.runId),
  ],
);

// ---- P1 install and onboarding ----

/**
 * Provider credentials a company's agents run with, encrypted with the instance key
 * (`apps/server/src/crypto/secret-box.ts`). No route ever returns a value; only adapters read them, server-side.
 */
export const companySecrets = hos.table(
  "company_secrets",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    /** `v1:<iv>:<tag>:<ciphertext>`, bound to this company and key by the cipher's associated data. */
    ciphertext: text("ciphertext").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("company_secrets_company_key_unique").on(t.companyId, t.key), check("company_secrets_key_format", sql`${t.key} ~ '^[A-Z][A-Z0-9_]{1,63}$'`)],
);

/** One row per onboarded company: what the wizard's Finish created, so a repeat is a no-op that returns the same ids. */
export const companyOnboarding = hos.table("company_onboarding", {
  companyId: uuid("company_id")
    .primaryKey()
    .references(() => companies.id, { onDelete: "cascade" }),
  ceoAgentId: uuid("ceo_agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
  taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
  harnessKind: text("harness_kind").notNull(),
  completedAt: tz("completed_at").notNull().defaultNow(),
});
