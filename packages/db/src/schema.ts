import type { ArtifactInspection, DetectedHarness, DetectedHarnessKind, DetectedHarnessList } from "@hindsightai/shared";
import type { MailReply, RequiredResearchSource } from "@hindsightai/shared";
import type { DirectionAccount, AccessRequestTarget, AccessResourceCheck, ApprovePayload, RequestReplyIntent, DeliveryScope, TaskInteraction, ReviewedDocumentRevision, SharedMessageDocument, EvidenceDefinition, MetricSourceDeclaration, MeasureMeaning, MetricCalculation, WorkMemoryPolicy, SubmitWorkMemory, FeedbackDecisionReport, StageReview, RequestReviewEvidence } from "@hindsightai/shared";
import type { PackageRelease, PackageSelection, EffectiveDefinition, DashboardDefinition, SolutionGettingStartedStep, SolutionInstantiated } from "@hindsightai/shared";
import type { VaultResourceRead } from "@hindsightai/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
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
import type { AgentHarness, AgentPermissions, BlockedReasonParams, ChatCapabilities, CompanySettingsInput, DeliverableField, HeartbeatPolicy, RunEffects, RunMarks, RunUsage, RuleSetting, RuleTool, SolutionConnection, ConnectTaskConnection, SourceTrust, Capability, RequestAttemptStatus, DecisionReceipt, RequestMessageSender, RequestThreadAction } from "@hindsightai/shared";

export const flywheel = pgSchema("flywheel");

// Enums (one Postgres type each, inside the schema).
export const actorKind = flywheel.enum("actor_kind", ["agent", "user", "system"]);
/** Kept in step with AGENT_ROLES in packages/shared/src/domain/roles.ts (the migrate test checks the enum against it). */
export const agentRole = flywheel.enum("agent_role", ["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general"]);
// `draft` stays: dropping a Postgres enum value needs a type rebuild. Migration 0001 cleared the rows and nothing writes it.
export const agentStatus = flywheel.enum("agent_status", ["draft", "active", "paused", "retired", "pending_approval"]);
export const documentOwnerKind = flywheel.enum("document_owner_kind", ["company", "agent", "task", "routine", "pipeline", "work_product"]);
export const documentFormat = flywheel.enum("document_format", ["markdown"]);
export const taskStatus = flywheel.enum("task_status", ["triage", "backlog", "scheduled", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"]);
export const taskRelationKind = flywheel.enum("task_relation_kind", ["blocks", "relates_to", "duplicates"]);
export const taskActivityKind = flywheel.enum("task_activity_kind", [
  "created",
  "status_changed",
  "assigned",
  "priority_changed",
  "relation_added",
  "relation_removed",
  "parent_changed",
  "project_changed",
  "assignment_direction",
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
  // ---- P5a secrets and tool access ----
  // Both labels are added by 0008 and first written by application code (Task 9, Task 5): the migrator runs one
  // transaction, so a label cannot be used by data or a default in the file that adds it.
  "tool_call",
  "secret_proposal",
  // ---- P10a the Chief of Staff ----
  // Added by 0053 and first written by application code: same one-transaction rule, so nothing in 0053 uses it.
  "key_result_edited",
  // ---- Part 3: the task holds what a case held ----
  // Added by 0021 and first written by application code: same one-transaction rule.
  "transitioned",
  "reopened",
]);

// ---- P2 runtime core ----
export const wakeReason = flywheel.enum("wake_reason", [
  "assigned", "reassigned", "commented", "mentioned", "children_completed", "continuation", "dependency_cleared", "reopened", "cancelled",
  "approval_approved", "checked_out", "scheduled", "timer", "manual", "retry", "recovery",
  /** P3: the answer-delivery wake. A real ALTER TYPE in 0006; P2 reserved `approval_approved` and nothing else. */
  "question_answered",
  /** The job wakes the lead of a team with the tasks that do not move. Added by 0047. */
  "supervision",
  /** Someone other than the assignee closed the task while a deliverable filed from it is open. Added by 0009. */
  "task_closed_by_other",
  /** The outcome wakes. Added by 0071. */
  "scheduled_start", "plan_ahead", "goal_ended", "strategy_review",
  /** Plan Task C1: the person's note asks the lead to change the team's setup. Added by 0105. */
  "setup_change",
  /** The person made, changed or removed a rule, and the lead checks the setup of the team against it. Added by 0138. */
  "rule_made", "rule_changed", "rule_removed",
]);
export const wakeStatus = flywheel.enum("wake_status", ["pending", "claimed", "coalesced", "deferred", "refused", "done"]);
export const runStatus = flywheel.enum("run_status", ["queued", "running", "completed", "failed", "cancelled", "scheduled_retry"]);
export const runScope = flywheel.enum("run_scope", ["company", "task"]);
export const runEventKind = flywheel.enum("run_event_kind", ["status", "system", "assistant", "tool_use", "tool_result", "stderr", "usage", "adapter", "watchdog", "effect", "comment_delivered", "log"]);
export const logStream = flywheel.enum("log_stream", ["stdout", "stderr", "system"]);
export const watchdogDecisionKind = flywheel.enum("watchdog_decision_kind", ["snooze", "dismiss", "kill"]);
export const queuedCommentMode = flywheel.enum("queued_comment_mode", ["steer", "interrupt"]);
export const queuedCommentStatus = flywheel.enum("queued_comment_status", ["queued", "delivered", "discarded"]);
export const blockerResolution = flywheel.enum("blocker_resolution", ["wake_admitted", "run_advanced", "operator", "superseded"]);

// ---- P3 governance and money ----
/** `tool_action` is an approval-gated tool call, first written by application code. */
export const interactionKind = flywheel.enum("interaction_kind", ["questions", "confirmation", "checkbox_confirmation", "item_verdicts", "suggested_tasks", "approve"]);
export const interactionStatus = flywheel.enum("interaction_status", ["pending", "answered", "accepted", "rejected", "withdrawn", "change_requested"]);
export const deliveryStatus = flywheel.enum("delivery_status", ["not_applicable", "pending", "delivered", "failed"]);
export const budgetScopeKind = flywheel.enum("budget_scope_kind", ["company", "agent"]);
export const budgetWindowKind = flywheel.enum("budget_window_kind", ["day", "week", "month"]);
export const unpricedUsagePolicy = flywheel.enum("unpriced_usage_policy", ["block", "allow"]);
export const reservationState = flywheel.enum("reservation_state", ["held", "settled", "released"]);
export const thresholdKind = flywheel.enum("threshold_kind", ["warn", "hard"]);
export const incidentStatus = flywheel.enum("incident_status", ["open", "resolved", "dismissed"]);
export const incidentResolution = flywheel.enum("incident_resolution", ["keep_paused", "raise_budget_and_resume"]);
export const costStatus = flywheel.enum("cost_status", ["reported", "estimated", "unpriced", "included"]);
export const pauseReason = flywheel.enum("pause_reason", ["manual", "budget"]);
export const supervisorActionKind = flywheel.enum("supervisor_action_kind", ["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke", "paged"]);

// ---- P5a secrets and tool access ----
export const secretScope = flywheel.enum("secret_scope", ["company", "user"]);
export const secretVersionStatus = flywheel.enum("secret_version_status", ["current", "superseded", "revoked"]);
export const secretProposalStatus = flywheel.enum("secret_proposal_status", ["pending", "approved", "rejected", "expired"]);
export const toolRiskLevel = flywheel.enum("tool_risk_level", ["read", "write", "destructive"]);
export const toolPolicyType = flywheel.enum("tool_policy_type", ["allow", "block", "require_approval", "rate_limit", "trust_rule"]);
/** Kept in step with TOOL_PERMISSIONS in packages/shared/src/domain/tool-permission.ts. The migrate test checks it. */
export const toolPermission = flywheel.enum("tool_permission", ["allow", "ask", "off"]);
export const toolInvocationStatus = flywheel.enum("tool_invocation_status", ["pending", "awaiting_approval", "denied", "executing", "succeeded", "failed", "rate_limited"]);

// ---- P6b W2 instance ----
export const backupStatus = flywheel.enum("backup_status", ["running", "succeeded", "failed"]);

// ---- P6b W3 inbox and announcements ----
export const inboxAgentMode = flywheel.enum("inbox_agent_mode", ["open", "allowlist", "muted"]);

// ---- P6b W4 labels, attachments, folders, assets ----
export const folderKind = flywheel.enum("folder_kind", ["tasks", "documents", "artifacts", "routines", "skills"]);

// ---- P6b W6 artifacts ----
export const artifactKind = flywheel.enum("artifact_kind", ["image", "video", "document", "text", "file"]);

// ---- P6b W7 conversations ----
export const conversationState = flywheel.enum("conversation_state", ["waiting", "answered"]);

// ---- P6b W8 status cards ----
export const statusCardState = flywheel.enum("status_card_state", ["active", "paused", "error"]);
export const summaryScopeKind = flywheel.enum("summary_scope_kind", ["company", "agent"]);

// ---- P6b W13 plugins ----
/** Where a plugin stands. `error` is a lifecycle hook that failed: the plugin is off and the manager says why. */
export const pluginStatus = flywheel.enum("plugin_status", ["installed", "enabled", "disabled", "error"]);
export const pluginJobRunStatus = flywheel.enum("plugin_job_run_status", ["queued", "running", "succeeded", "failed", "timed_out", "cancelled"]);
export const pluginLogLevel = flywheel.enum("plugin_log_level", ["debug", "info", "warn", "error"]);
export const pluginDeliveryStatus = flywheel.enum("plugin_delivery_status", ["received", "handled", "rejected", "failed"]);
export const pluginLifecycleEvent = flywheel.enum("plugin_lifecycle_event", ["install", "enable", "disable", "upgrade", "uninstall"]);
/** P6b W14: where an import stands. A preview is a job too, so the apply can name the preview it was shown. */
export const importJobStatus = flywheel.enum("import_job_status", ["previewed", "applied", "failed"]);

// ---- P6b W12 skills ----
/** Where a skill came from. `authored` here, `catalog` shipped with the product, `source` pulled from a git repository. */
export const skillOrigin = flywheel.enum("skill_origin", ["authored", "catalog", "source"]);
/** How a test run of a skill ended. */
export const skillTestStatus = flywheel.enum("skill_test_status", ["queued", "running", "passed", "failed", "cancelled"]);

// ---- P6b W10 routines ----
/** How a routine starts: on a clock this instance keeps, or on a request from outside it. */
export const routineTriggerKind = flywheel.enum("routine_trigger_kind", ["schedule", "public"]);
/** What started one run of it. `manual` is somebody pressing Run now; `test` is a fire that materialises nothing. */
export const routineRunTrigger = flywheel.enum("routine_run_trigger", ["schedule", "public", "manual", "test"]);
/**
 * How the run ended.
 *
 * `materialised` wrote a task. `skipped` is a fire that was correct to do nothing about — the routine is off,
 * or the previous task it made is still open and a second would be noise. `refused` is a fire that should have
 * produced a task and could not, and it carries the sentence saying why.
 */
export const routineRunOutcome = flywheel.enum("routine_run_outcome", ["materialised", "skipped", "refused"]);
/** What a firing does while the last task the routine made is still open. `skip` is what `skip_when_open` did. */
export const routineOnOverlap = flywheel.enum("routine_on_overlap", ["skip", "queue_one", "queue_all"]);
/** What a routine does with the times it missed while it was off. */
export const routineOnMissed = flywheel.enum("routine_on_missed", ["skip", "catch_up"]);

// ---- P10b: OKRs that hold ----
/** An assumption stays `open` until a finding confirms or refutes it; the row keeps which, so a refuted one is not quietly forgotten. */
export const assumptionStatus = flywheel.enum("assumption_status", ["open", "confirmed", "refuted"]);
/** An ask for an account: `pending` until the operator connects it or says no. */
export const accessRequestStatus = flywheel.enum("access_request_status", ["pending", "connected", "declined"]);

// ---- P2: teams, business functions, and what they promise ----
/**
 * Where a business function stands.
 *
 * `setting_up` is a function whose starting work is still owed to a person, so the screen says what it waits on
 * rather than drawing numbers nothing has filled yet.
 */
export const businessFunctionStatus = flywheel.enum("business_function_status", ["setting_up", "running", "paused"]);
/** Which timing shape a commitment holds. One table, so the kind says which columns carry a value. */
export const commitmentKind = flywheel.enum("commitment_kind", ["clock_slot", "rate", "response_window"]);
/** How one clock slot ended. A skipped slot keeps its reason and is never made up. */
export const commitmentSlotStatus = flywheel.enum("commitment_slot_status", ["filled", "skipped"]);

// ---- P3: the fact store and the KPIs ----
/**
 * What read a number.
 *
 * Kept in step with REPORT_SOURCES in packages/shared/src/api/solutions.ts; the migrate test checks the type
 * against it, so a value added on one side and not the other fails the suite. `browser` is a machine reading a
 * rendered page: more trustworthy than an agent's word, less trustworthy than an API.
 */
export const reportSource = flywheel.enum("report_source", ["connector", "count", "agent", "browser"]);
/** What a number is measured in. The screen formats on this, so a percent never renders as a count. */
export const measureBetter = flywheel.enum("measure_better", ["higher", "lower"]);
export const measureUnit = flywheel.enum("measure_unit", ["count", "percent", "money_cents", "seconds", "yes_no"]);
/** How the facts in a KPI's window become one number. */
export const kpiCombine = flywheel.enum("kpi_combine", ["latest", "sum", "average", "ratio"]);

// ---- Rules ----
/**
 * The acts the server can hold for a rule. Kept in step with ACT_KINDS in packages/shared/src/domain/guardrails.ts.
 * The migrate test checks the type against it.
 */
export const actKind = flywheel.enum("act_kind", [
  "send_out_deliverable",
  "outside_tool_write",
  "message_many",
  "spend",
  "delete_outside",
  "account_change",
  "accept_terms",
  "new_kind_of_act",
  "hire_agent",
  "change_skill",
  "accept_plan",
  "cancel_task",
  "change_testing",
  "create_function",
  "retire_agent",
  "change_north_star",
  "set_goal",
  "decide_goal",
  "change_pacing",
  "schedule_work",
  "decide_hypothesis",
]);
// ---- A team that owns an outcome: the north star, goals, hypotheses and team tests ----
export const goalStatus = flywheel.enum("goal_status", ["proposed", "active", "declined", "met", "missed", "dropped"]);
export const goalShape = flywheel.enum("goal_shape", ["linear", "compound"]);
export const hypothesisStatus = flywheel.enum("hypothesis_status", ["proposed", "testing", "held", "failed", "dropped"]);
export const hypothesisScope = flywheel.enum("hypothesis_scope", ["piece", "team"]);
export const paceStatus = flywheel.enum("pace_status", ["no-data", "on-pace", "behind", "far-behind"]);
export const northStarStatus = flywheel.enum("north_star_status", ["active", "ended"]);
export const teamTestStatus = flywheel.enum("team_test_status", ["running", "due", "decided"]);
/** Kept in step with RULE_EFFECTS in packages/shared/src/domain/guardrails.ts. The migrate test checks it. */
export const ruleEffect = flywheel.enum("rule_effect", ["hold", "allow"]);
/** Kept in step with RULE_SOURCES in packages/shared/src/api/rules.ts. The migrate test checks it. */
export const ruleSource = flywheel.enum("rule_source", ["entry", "guardrail", "person", "proposed"]);
/** Kept in step with RULE_STATUSES in packages/shared/src/api/rules.ts. The migrate test checks it. */
export const ruleStatus = flywheel.enum("rule_status", ["active", "proposed", "dropped"]);
/** A getting-started step of a function: its task is open, or the step is done. */
export const pathStepStatus = flywheel.enum("path_step_status", ["open", "done"]);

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

/**
 * A person. Open source keeps one person model: this table. The seed adds one row, the Boss.
 *
 * Every record that names a person keeps this row's id. A screen or a prompt reads `display_name` when it renders,
 * so a rename changes the name everywhere.
 *
 * `external_id` is the cloud's user id. The cloud IDENTITY slot adds a row the first time a cloud user calls, and
 * sets it. It is null in open source.
 *
 * `email` is optional. The seeded Boss has none. The partial unique index is on `lower(email)`, so `A@b.com` and
 * `a@b.com` cannot be two people.
 *
 * `slug` is the handle in `/u/:slug`. It is required and unique.
 */
export const users = flywheel.table(
  "users",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    displayName: text("display_name").notNull(),
    email: text("email"),
    externalId: text("external_id").unique(),
    avatarSeed: text("avatar_seed").notNull(),
    title: text("title").notNull().default(""),
    bio: text("bio").notNull().default(""),
    timezone: text("timezone"),
    lastSeenAt: tz("last_seen_at"),
    archivedAt: tz("archived_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(sql`lower(${t.email})`).where(sql`${t.email} is not null`)],
);

export const companies = flywheel.table(
  "companies",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /**
     * The input shape, not the parsed one: a key added to the settings after a row was written is absent from
     * that row's JSON until its next write, and the server fills the default on read (`settingsOf`). Typing the
     * column as the parsed shape would promise a key the column does not hold.
     */
    settings: jsonb("settings").$type<CompanySettingsInput>().notNull(),
    taskKey: text("task_key").notNull(),
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    hindsightBankId: text("hindsight_bank_id"),
    pauseReason: pauseReason("pause_reason"),
    /** The organization's overrides of the pacing settings. `pacingOf` merges them over the defaults in code. */
    pacing: jsonb("pacing").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("companies_task_key_format", sql`${t.taskKey} ~ '^[A-Z]{2,6}$'`)],
);

export const agents = flywheel.table(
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
    /** PRD 4.11: the hypothesis, goal or test an agent named as the reason of the hire. Null for a change that names none. */
    reasonHypothesisId: uuid("reason_hypothesis_id").references((): AnyPgColumn => hypotheses.id, { onDelete: "set null" }),
    reasonGoalId: uuid("reason_goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    reasonExperimentId: uuid("reason_experiment_id").references((): AnyPgColumn => experiments.id, { onDelete: "set null" }),
    /** P1: set when the hiring actor was an agent, which is also what makes the hire `pending_approval`. */
    hiredByAgentId: uuid("hired_by_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    harness: jsonb("harness").$type<AgentHarness>(),
    /** P4a: where this agent's runs happen. Null means the company's default environment, which is `Local`. */
    environmentId: uuid("environment_id").references((): AnyPgColumn => environments.id, { onDelete: "set null" }),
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
    /** The last timer consideration; the next check-in is derived as lastCheckInAt + intervalSec. */
    lastCheckInAt: tz("last_check_in_at"),
    /**
     * P2: the team this agent works in. Null for an agent nobody put in one.
     *
     * The only thing that grouped agents before this was `reportsToAgentId`, which is who they answer to and not
     * where they sit. The rail reads this, so it is a column rather than a derived walk up the reporting chain.
     */
    teamId: uuid("team_id").references((): AnyPgColumn => teams.id, { onDelete: "set null" }),
    /** The function this agent works for. Null for an agent a person hired by hand: its team decides. */
    businessFunctionId: uuid("business_function_id").references((): AnyPgColumn => businessFunctions.id, { onDelete: "set null" }),
    /**
     * The solution role this agent was hired for, such as `writer`. Null for an agent hired by hand.
     *
     * The prompt reads it to tell only the role that files a type to file it. Run three's Watcher read the
     * filing lines and filed its baseline as three Battlecards.
     */
    solutionRoleKey: text("solution_role_key"),
    avatarSeed: text("avatar_seed").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("agents_company_slug_unique").on(t.companyId, t.slug),
    index("agents_company_id_idx").on(t.companyId),
    index("agents_reports_to_idx").on(t.reportsToAgentId),
    index("agents_last_check_in_idx").on(t.lastCheckInAt),
    index("agents_team_idx").on(t.teamId),
  ],
);
export const documents = flywheel.table(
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
    /** What belongs in it, from the entry that made it. Null: it says nothing. */
    purpose: text("purpose"),
    /** The most characters its body may hold, from the entry that made it. Null: no cap but the general one. */
    maxChars: integer("max_chars"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("documents_owner_key_unique").on(t.ownerKind, t.ownerId, t.key),
    index("documents_company_owner_idx").on(t.companyId, t.ownerKind, t.ownerId),
  ],
);

export const documentRevisions = flywheel.table(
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
    directionAccounts: jsonb("direction_accounts").$type<DirectionAccount[]>(),
    /** The run that wrote the revision, when an agent did. */
    runId: uuid("run_id"),
    /** The task the revision was written for. A work product's deliverable names the task of each version. */
    taskId: uuid("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    /** PRD 4.11: the hypothesis, goal or test the change names as its reason. Null for a change that names none. */
    reasonHypothesisId: uuid("reason_hypothesis_id").references((): AnyPgColumn => hypotheses.id, { onDelete: "set null" }),
    reasonGoalId: uuid("reason_goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    reasonExperimentId: uuid("reason_experiment_id").references((): AnyPgColumn => experiments.id, { onDelete: "set null" }),
    /**
     * The one picture or video of this version of a work product's deliverable. Only the server sets it: a hand-over
     * with `deliverable: true` writes it, and a later revision copies it from the revision before (MYORGA-818).
     */
    mediaArtifactId: uuid("media_artifact_id").references((): AnyPgColumn => artifacts.id, { onDelete: "set null" }),
    /** True when the writer said this version changes the text only and keeps the file on purpose. */
    sameFile: boolean("same_file").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    unique("document_revisions_document_number_unique").on(t.documentId, t.revisionNumber),
    check("document_revisions_number_positive", sql`${t.revisionNumber} >= 1`),
    actorPair("document_revisions_author_pair", t.authorKind, t.authorId),
  ],
);

/** A retry returns the original result, including writes whose body already matched. */
export const documentWriteOperations = flywheel.table(
  "document_write_operations",
  {
    documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull(),
    operationId: uuid("operation_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
    revisionId: uuid("revision_id").notNull().references(() => documentRevisions.id, { onDelete: "cascade" }),
    artifactId: uuid("artifact_id").references((): AnyPgColumn => artifacts.id, { onDelete: "set null" }),
  },
  t => [primaryKey({ columns: [t.documentId, t.agentId, t.operationId] })],
);

export const tasks = flywheel.table(
  "tasks",
  {
    id: uuid("id").primaryKey(),
    requiredSource: jsonb("required_source").$type<RequiredResearchSource>(),
    companyId: companyId(),
    /** Owning team, independent of the namespace that issued the identifier. */
    teamId: uuid("team_id").references((): AnyPgColumn => teams.id, { onDelete: "set null" }),
    issuingNamespaceId: uuid("issuing_namespace_id").references((): AnyPgColumn => taskNamespaces.id),
    identifier: text("identifier").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: taskStatus("status").notNull().default("todo"),
    priority: integer("priority").notNull().default(0),
    assigneeKind: actorKind("assignee_kind"),
    assigneeId: uuid("assignee_id"),
    returnMode: text("return_mode").$type<"parent" | "record">().notNull().default("record"),
    parentTaskId: uuid("parent_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    dueDate: date("due_date"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    completedAt: tz("completed_at"),
    blockedReasonCode: text("blocked_reason_code"),
    blockedReasonParams: jsonb("blocked_reason_params").$type<BlockedReasonParams>(),
    blockedSince: tz("blocked_since"),
    /** The run that created the task through the agent API (Task 9 counts delegation as an effect). */
    createdByRunId: uuid("created_by_run_id"),
    /**
     * P6b W7: a task that *is* a conversation.
     *
     * Three columns rather than a parallel message store, for both a direct chat
     * with one agent and the board-room chat. The reason is the thread: a conversation needs comments, read
     * state, attachments, a run that answers and a blocked sentence when nobody does — all of which a task
     * already has, and all of which a second store would have to grow and keep in step.
     *
     * Set together or not at all. `conversation_state` is whose move it is: `waiting` on the agent,
     * `answered` on the person.
     */
    conversationAgentId: uuid("conversation_agent_id").references(() => agents.id, { onDelete: "cascade" }),
    conversationUserId: uuid("conversation_user_id").references(() => users.id, { onDelete: "set null" }),
    conversationState: conversationState("conversation_state"),
    /**
     * P6b W10: the routine firing that wrote this task.
     *
     * Set only on a materialised task. It is what `Hide routine runs` filters on — in a company that leans on
     * routines most of the list is their output, and a list that cannot separate the two is unusable — and what
     * lets an audit line link back to the firing that caused it.
     */
    routineRunId: uuid("routine_run_id"),
    /** Part 3: the business function this work belongs to. Null for a task under no function. */
    businessFunctionId: uuid("business_function_id").references((): AnyPgColumn => businessFunctions.id, { onDelete: "set null" }),
    /** The values of the type's fields. Checked against the type's field list on every write. */
    fields: jsonb("fields").$type<Record<string, unknown>>().notNull().default({}),
    /** The party outside the organization this work waits on, and when the wait began. */
    waitingOn: text("waiting_on"),
    waitingSince: tz("waiting_since"),
    /** One sentence that says how the work finished. */
    resolution: text("resolution"),
    /** Part 4: the number this work moves. An agent names one for a root task nobody asked for. */
    movesMeasureId: uuid("moves_measure_id").references((): AnyPgColumn => measures.id, { onDelete: "set null" }),
    /**
     * The catalog slot a connect task came from, by its key. A screen finds the task by this key, so a new title
     * does not lose it. Null for every other task.
     */
    setupSlotKey: text("setup_slot_key"),
    /** The tool the person picked for that slot, by catalogue identity. Null until the person picks one. */
    setupToolIdentity: text("setup_tool_identity"),
    /**
     * Part 1: the slot of a connect task that the lead raised with suggest_connection. Null for every other task.
     * A task from an entry keeps reading its slot from the entry, by `setupSlotKey`.
     */
    setupSlot: jsonb("setup_slot").$type<SolutionConnection | null>(),
    /**
     * The connection the person said the team of a connect task uses: an aggregator account or the browser login.
     * Null until the person says it, and for every other task.
     */
    setupConnection: jsonb("setup_connection").$type<ConnectTaskConnection | null>(),
    /**
     * Part 1: true for a setup task that holds nothing: a recommended tool, a raised tool, or an ask that does not
     * block. Its request carries `optional: true` too. The task says it so a screen can leave it off the board.
     */
    setupOptional: boolean("setup_optional").notNull().default(false),
    /** The work product this task works on. Null for a task that works on none. */
    workProductId: uuid("work_product_id").references((): AnyPgColumn => workProducts.id, { onDelete: "set null" }),
    /** The stage of the work product this task served. Null for a task added outside a stage, and for a one-off. */
    workProductStageId: uuid("work_product_stage_id").references((): AnyPgColumn => pipelineStages.id, { onDelete: "set null" }),
    /** When a scheduled task starts. Null for a task with no planned start. */
    startsAt: tz("starts_at"),
    /** The goal this work serves. Null for work under no goal. */
    goalId: uuid("goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    /**
     * PRD 4.5: the work product whose result this task reads. The server sets it on the result check it puts on the
     * schedule when the work product goes out. Null for every other task. The task is not work on the work product,
     * so `workProductId` stays null.
     */
    resultOfWorkProductId: uuid("result_of_work_product_id").references((): AnyPgColumn => workProducts.id, { onDelete: "set null" }),
    /**
     * Task G1: the hours after the work product went out at which this result check reads it. The server sets it with
     * `resultOfWorkProductId`. Null for every other task, and for a check made before the column existed.
     */
    resultOffsetHours: integer("result_offset_hours"),
    /**
     * PRD 4.6: the wake reason the server opened this task with, for a task of the outcome loop, such as `plan_ahead`
     * on "Plan the schedule". The server counts these tasks in a day by it. Null for every other task.
     */
    openedWith: wakeReason("opened_with"),
    /** Task C2: true when the person wrote this task, so its words are the person's. A task the server writes for the person is false. */
    fromPerson: boolean("from_person").notNull().default(false),
    /** The skill that the agent gave to this task with use_skill. The skill of the task's stage comes before it: read `skillOfTask`. */
    skillId: uuid("skill_id").references((): AnyPgColumn => skills.id, { onDelete: "set null" }),
    /**
     * Plan Task C1: the note of the person that opened this task, by its source id, such as `comment:<id>`. The
     * server sets it on a setup change. Null for every other task.
     */
    noteSourceId: text("note_source_id"),
    /**
     * The rule that opened this task for the lead: the row that the person made, changed or removed. Null for every
     * other task, and for a rule whose row is gone.
     */
    ruleId: uuid("rule_id").references((): AnyPgColumn => rules.id, { onDelete: "set null" }),
    /**
     * Part E: an agent wrote this task for the next stage. It waits until the work product enters that stage. Entry
     * clears it.
     */
    waitsForStage: boolean("waits_for_stage").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("tasks_company_identifier_unique").on(t.companyId, t.identifier),
    index("tasks_company_team_idx").on(t.companyId, t.teamId),
    index("tasks_company_work_product_idx").on(t.companyId, t.workProductId),
    index("tasks_company_function_idx").on(t.companyId, t.businessFunctionId),
    /** A party and a time, or neither. A party with no time cannot be sorted by how long it waited. */
    check("tasks_waiting_shape", sql`(${t.waitingOn} is null) = (${t.waitingSince} is null)`),
    index("tasks_company_status_idx").on(t.companyId, t.status),
    check("tasks_return_mode_check", sql`${t.returnMode} = 'record' or (${t.returnMode} = 'parent' and ${t.parentTaskId} is not null)`),
    index("tasks_parent_idx").on(t.parentTaskId),
    index("tasks_company_blocked_idx").on(t.companyId, t.blockedReasonCode),
    /** The start phase reads the scheduled tasks that are due. */
    index("tasks_goal_idx").on(t.goalId),
    index("tasks_result_of_work_product_idx").on(t.resultOfWorkProductId),
    index("tasks_function_opened_with_idx").on(t.businessFunctionId, t.openedWith),
    index("tasks_scheduled_starts_idx").on(t.status, t.startsAt).where(sql`${t.status} = 'scheduled'`),
    /**
     * One conversation per person per agent. Without this a double-click on "chat" makes two threads and the
     * person's history is split between them with no way to tell which is which.
     */
    uniqueIndex("tasks_conversation_uq").on(t.companyId, t.conversationAgentId, t.conversationUserId),
    check("tasks_priority_range", sql`${t.priority} BETWEEN 0 AND 4`),
    actorPair("tasks_assignee_pair", t.assigneeKind, t.assigneeId),
    actorPair("tasks_created_by_pair", t.createdByKind, t.createdById),
  ],
);

export const taskRelations = flywheel.table(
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

export const taskComments = flywheel.table(
  "task_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    assignmentAction: text("assignment_action").$type<NonNullable<ReturnType<typeof MailReply.parse>["assignmentAction"]>>(),
    mailKind: text("mail_kind").$type<"question" | "reviewed_question" | "progress" | "final" | "internal">(),
    replyTo: uuid("reply_to"),
    sharedDocument: jsonb("shared_document").$type<SharedMessageDocument>(),
    deliveredWork: jsonb("delivered_work").$type<Array<{ title: string; workProductId: string; revisionId: string; mediaArtifactId: string | null }>>(),
    body: text("body").notNull(),
    sourceTrust: jsonb("source_trust").$type<SourceTrust>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    editedAt: tz("edited_at"),
  },
  (t) => [
    index("task_comments_task_idx").on(t.taskId, t.createdAt),
    index("task_comments_mail_questions").on(t.createdAt, t.taskId).where(sql`${t.mailKind} = 'question'`),
    index("task_comments_mail_replies").on(t.replyTo, t.mailKind).where(sql`${t.replyTo} IS NOT NULL`),
    actorPair("task_comments_author_pair", t.authorKind, t.authorId),
  ],
);

export const taskActivity = flywheel.table(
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
    uniqueIndex("assignment_turn_once").on(t.companyId, t.taskId, sql`(${t.data}->>'turnId')`)
      .where(sql`${t.data} ? 'assignmentEffect'`),
    index("task_activity_task_idx").on(t.taskId, t.createdAt),
    index("task_activity_company_recent_idx").on(t.companyId, t.createdAt),
    actorPair("task_activity_actor_pair", t.actorKind, t.actorId),
  ],
);

/** Roadmap P0 inbox read state: one row per user and task, written with now() when the task page opens. Unread = no row, or activity on the task after `last_read_at`. */
export const taskReadStates = flywheel.table(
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
export const taskInboxDismissals = flywheel.table(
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

// ---- P2 runtime core tables ----

export const agentApiKeys = flywheel.table(
  "agent_api_keys",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    purpose: text("purpose").notNull().default("standing"),
    keyPrefix: text("key_prefix").notNull(),
    /** sha256 hex of the plaintext; the plaintext is returned once at issue and never stored. */
    keyHash: text("key_hash").notNull().unique(),
    claims: jsonb("claims").$type<string[]>().notNull(),
    lastUsedAt: tz("last_used_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("agent_api_keys_agent_idx").on(t.companyId, t.agentId)],
);

export const agentWakeupRequests = flywheel.table(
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
    /** A pending wake waiting for this credential generation to be replaced. Never serialized to clients. */
    credentialHold: jsonb("credential_hold").$type<{ kind: string; source: string; revision: string; signedOut: boolean }>(),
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

export const runs = flywheel.table(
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
    /** The allocator for run_events.seq (Task 5). */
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

export const runWorkerLeases = flywheel.table("run_worker_leases", {
  runId: uuid("run_id").primaryKey().references(() => runs.id, { onDelete: "cascade" }),
  owner: uuid("owner").notNull(),
  generation: integer("generation").notNull(),
  expiresAt: tz("expires_at").notNull(),
  agentKeyId: uuid("agent_key_id").references(() => agentApiKeys.id, { onDelete: "set null" }),
}, (t) => [index("run_worker_leases_expiry_idx").on(t.expiresAt)]);

export const runEvents = flywheel.table(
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

export const runLogs = flywheel.table(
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

export const runWatchdogDecisions = flywheel.table(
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

export const taskCheckouts = flywheel.table("task_checkouts", {
  taskId: uuid("task_id").primaryKey().references(() => tasks.id, { onDelete: "cascade" }),
  companyId: companyId(),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
  checkedOutAt: tz("checked_out_at").notNull().defaultNow(),
  forced: boolean("forced").notNull().default(false),
});

export const queuedComments = flywheel.table(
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

export const taskBlockers = flywheel.table(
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

/** The harness session an agent keeps per task, so a second run on the same task resumes the conversation. */
export const agentTaskSessions = flywheel.table(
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

export const taskInteractions = flywheel.table(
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
    /** When the request last became pending. A request sent back and made again waits again from here. */
    pendingSince: tz("pending_since").notNull().defaultNow(),
    /** How many times a person asked for a change. A resubmit clears the decision, so the count lives here. */
    changesRequested: integer("changes_requested").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("task_interactions_task_idx").on(t.taskId, t.createdAt),
    index("task_interactions_pending_since_idx").on(t.kind, t.status, t.pendingSince),
    index("task_interactions_company_status_idx").on(t.companyId, t.status),
    uniqueIndex("task_interactions_idempotency_unique").on(t.companyId, t.taskId, t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
    actorPair("task_interactions_resolved_by_pair", t.resolvedByKind, t.resolvedById),
  ],
);

export const budgetPolicies = flywheel.table(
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
    unpricedUsagePolicy: unpricedUsagePolicy("unpriced_usage_policy").notNull().default("allow"),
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

export const budgetReservations = flywheel.table(
  "budget_reservations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => budgetPolicies.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    amountCents: integer("amount_cents").notNull().default(0),
    state: reservationState("state").notNull().default("held"),
    createdAt: createdAt(),
    settledAt: tz("settled_at"),
  },
  (t) => [unique("budget_reservations_policy_run_unique").on(t.policyId, t.runId), index("budget_reservations_held_idx").on(t.policyId, t.state)],
);

export const budgetIncidents = flywheel.table(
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

export const costEvents = flywheel.table(
  "cost_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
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
    index("cost_events_task_idx").on(t.taskId),
    index("cost_events_run_idx").on(t.runId),
    check("cost_events_non_negative", sql`${t.costCents} >= 0`),
  ],
);

export const runUsageReceipts = flywheel.table(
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

export const supervisorActions = flywheel.table(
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
export const companySecrets = flywheel.table(
  "company_secrets",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    /** `v1:<iv>:<tag>:<ciphertext>`, bound to this company and key by the cipher's associated data. */
    ciphertext: text("ciphertext").notNull(),
    // ---- P5a ----
    /** What a person calls it. Defaults to the key for every row 0008 migrates, so nothing is blank on screen. */
    name: text("name").notNull().default(""),
    description: text("description").notNull().default(""),
    scope: secretScope("scope").notNull().default("company"),
    /** Set only for a `user`-scoped value; the company-scoped row is the fallback when no user value exists. */
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "cascade" }),
    userSecretDefinitionId: uuid("user_secret_definition_id").references((): AnyPgColumn => userSecretDefinitions.id, { onDelete: "set null" }),
    provider: text("provider").notNull().default("local_encrypted"),
    /** Always equals the `current` version's number; the invariant is asserted by a service test, not a trigger. */
    latestVersion: integer("latest_version").notNull().default(1),
    /** First 8 hex of sha256(value). Enough to tell two versions apart, useless for recovering either. */
    fingerprint: text("fingerprint").notNull().default(""),
    lastRotatedAt: tz("last_rotated_at"),
    lastUsedAt: tz("last_used_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /**
     * The P1 constraint was `unique("company_secrets_company_key_unique").on(t.companyId, t.key)` — a table
     * constraint. It cannot stay: a `user`-scoped row shares its key with the `company`-scoped fallback, so one
     * uniqueness rule has to become two partial ones. The name is kept on the company-scoped index because
     * `secrets.put`'s ON CONFLICT target resolves against it.
     */
    uniqueIndex("company_secrets_company_key_unique").on(t.companyId, t.key).where(sql`${t.scope} = 'company'`),
    uniqueIndex("company_secrets_user_key_unique").on(t.companyId, t.key, t.ownerUserId).where(sql`${t.scope} = 'user'`),
    check("company_secrets_key_format", sql`${t.key} ~ '^[A-Z][A-Z0-9_]{1,63}$'`),
    check("company_secrets_scope_shape", sql`(${t.scope} = 'company' and ${t.ownerUserId} is null) or (${t.scope} = 'user' and ${t.ownerUserId} is not null)`),
  ],
);
// ---- P5a: the secrets vault's versions, bindings and proposals ----

export const companySecretVersions = flywheel.table(
  "company_secret_versions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    secretId: uuid("secret_id")
      .notNull()
      .references(() => companySecrets.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    ciphertext: text("ciphertext").notNull(),
    /** sha256(value) in full; the API only ever returns its first 8 characters. */
    fingerprintSha256: text("fingerprint_sha256").notNull(),
    status: secretVersionStatus("status").notNull().default("current"),
    createdBy: uuid("created_by"),
    createdByKind: actorKind("created_by_kind"),
    createdAt: createdAt(),
    revokedAt: tz("revoked_at"),
  },
  (t) => [
    uniqueIndex("company_secret_versions_secret_version_uq").on(t.secretId, t.version),
    uniqueIndex("company_secret_versions_one_current_uq").on(t.secretId).where(sql`${t.status} = 'current'`),
    index("company_secret_versions_secret_idx").on(t.secretId, t.createdAt),
    actorPair("company_secret_versions_actor_pair", t.createdByKind, t.createdBy),
  ],
);

export const companySecretBindings = flywheel.table(
  "company_secret_bindings",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    scope: secretScope("scope").notNull().default("company"),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    resourceRead: jsonb("resource_read").$type<VaultResourceRead>(),
    /** Where in the connection's request the value goes (`headers.Authorization`, `env.NOTION_TOKEN`). */
    configPath: text("config_path").notNull(),
    /** `latest`, or a pinned version number as text. No other value is accepted by the service. */
    versionSelector: text("version_selector").notNull().default("latest"),
    required: boolean("required").notNull().default(true),
    label: text("label"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("company_secret_bindings_target_type", sql`${t.targetType} in ('tool_connection', 'agent')`),
    check("company_secret_bindings_version_selector", sql`${t.versionSelector} = 'latest' or ${t.versionSelector} ~ '^[1-9][0-9]*$'`),
    uniqueIndex("company_secret_bindings_target_path_uq").on(t.companyId, t.targetType, t.targetId, t.configPath),
    index("company_secret_bindings_key_idx").on(t.companyId, t.key),
  ],
);

export const companySecretProposals = flywheel.table(
  "company_secret_proposals",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    kind: text("kind").notNull(),
    status: secretProposalStatus("status").notNull().default("pending"),
    key: text("key").notNull(),
    name: text("name").notNull().default(""),
    description: text("description").notNull().default(""),
    justification: text("justification").notNull(),
    targetConnectionId: uuid("target_connection_id").references((): AnyPgColumn => toolConnections.id, { onDelete: "cascade" }),
    proposedByAgentId: uuid("proposed_by_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    expiresAt: tz("expires_at").notNull(),
    resolvedAt: tz("resolved_at"),
    resolvedBy: uuid("resolved_by"),
    resolvedByKind: actorKind("resolved_by_kind"),
    createdSecretId: uuid("created_secret_id").references(() => companySecrets.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("company_secret_proposals_kind", sql`${t.kind} in ('secret', 'binding')`),
    check("company_secret_proposals_shape", sql`(${t.kind} = 'secret' and ${t.targetConnectionId} is null) or (${t.kind} = 'binding' and ${t.targetConnectionId} is not null)`),
    index("company_secret_proposals_company_status_idx").on(t.companyId, t.status),
    index("company_secret_proposals_expiry_idx").on(t.status, t.expiresAt),
    /** One open proposal per key per agent: an agent that asks twice is asking the same question twice. */
    uniqueIndex("company_secret_proposals_open_uq").on(t.companyId, t.proposedByAgentId, t.key).where(sql`${t.status} = 'pending'`),
    actorPair("company_secret_proposals_resolver_pair", t.resolvedByKind, t.resolvedBy),
  ],
);

export const secretAccessEvents = flywheel.table(
  "secret_access_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    version: integer("version"),
    actorKind: actorKind("actor_kind"),
    actorId: uuid("actor_id"),
    /** What asked for it: `tool_connection:<id>`, `runtime_slot:<id>`, `executor`. Never a value, never a path. */
    consumer: text("consumer").notNull(),
    connectionId: uuid("connection_id").references((): AnyPgColumn => toolConnections.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    outcome: text("outcome").notNull(),
    errorCode: text("error_code"),
    createdAt: createdAt(),
  },
  (t) => [
    check("secret_access_events_outcome", sql`${t.outcome} in ('resolved', 'missing', 'not_bound', 'refused')`),
    index("secret_access_events_company_created_idx").on(t.companyId, t.createdAt),
    index("secret_access_events_key_idx").on(t.companyId, t.key, t.createdAt),
    actorPair("secret_access_events_actor_pair", t.actorKind, t.actorId),
  ],
);

export const secretProviderConfigs = flywheel.table(
  "secret_provider_configs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    provider: text("provider").notNull().default("local_encrypted"),
    displayName: text("display_name").notNull(),
    status: text("status").notNull().default("ready"),
    isDefault: boolean("is_default").notNull().default(true),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    health: text("health").notNull().default("healthy"),
    healthMessage: text("health_message"),
    healthCheckedAt: tz("health_checked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("secret_provider_configs_company_provider_uq").on(t.companyId, t.provider)],
);

export const userSecretDefinitions = flywheel.table(
  "user_secret_definitions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    usageGuidance: text("usage_guidance").notNull().default(""),
    status: text("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("user_secret_definitions_company_key_uq").on(t.companyId, t.key), check("user_secret_definitions_status", sql`${t.status} in ('active', 'archived')`)],
);

// ---- P5a: the tool-access model ----

export const toolApplications = flywheel.table(
  "tool_applications",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    type: text("type").notNull(),
    status: text("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_applications_type", sql`${t.type} in ('mcp_stdio', 'mcp_http', 'rest_api')`),
    check("tool_applications_status", sql`${t.status} in ('active', 'disabled', 'archived')`),
    check("tool_applications_key_format", sql`${t.key} ~ '^[a-z][a-z0-9_-]{1,39}$'`),
    uniqueIndex("tool_applications_company_key_uq").on(t.companyId, t.key),
  ],
);

export const toolConnections = flywheel.table(
  "tool_connections",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    /**
     * `restrict`, so the database itself refuses to delete an application that still has connections. Our
     * `companies` cascade reaches both tables in one statement, and `restrict` is checked per row, so the
     * application delete route deletes the connections
     * first, inside its own transaction, and the constraint is the backstop rather than the mechanism.
     */
    applicationId: uuid("application_id")
      .notNull()
      .references(() => toolApplications.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    transport: text("transport").notNull(),
    authKind: text("auth_kind").notNull().default("api_key"),
    credentialPolicy: text("credential_policy").notNull().default("shared"),
    status: text("status").notNull().default("draft"),
    enabled: boolean("enabled").notNull().default(false),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    /** Vault keys, never values. The resolver turns these into a credential at call time and nowhere else. */
    credentialKeys: jsonb("credential_keys").$type<string[]>().notNull().default([]),
    stdioTemplateKey: text("stdio_template_key"),
    health: text("health").notNull().default("unchecked"),
    healthMessage: text("health_message"),
    healthCheckedAt: tz("health_checked_at"),
    catalogRefreshedAt: tz("catalog_refreshed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_connections_transport", sql`${t.transport} in ('mcp_http', 'local_stdio', 'rest_api')`),
    check("tool_connections_auth_kind", sql`${t.authKind} in ('none', 'api_key', 'oauth')`),
    check("tool_connections_credential_policy", sql`${t.credentialPolicy} in ('shared', 'per_agent')`),
    check("tool_connections_status", sql`${t.status} in ('draft', 'active', 'disabled')`),
    check("tool_connections_health", sql`${t.health} in ('unchecked', 'healthy', 'degraded', 'failed', 'missing_secret')`),
    /** A local stdio connection has nowhere to start from without one. */
    check("tool_connections_stdio_needs_template", sql`${t.transport} <> 'local_stdio' or ${t.stdioTemplateKey} is not null`),
    uniqueIndex("tool_connections_company_name_uq").on(t.companyId, t.name),
    index("tool_connections_company_enabled_idx").on(t.companyId, t.enabled),
  ],
);

/**
 * Who can use one tool of one connection. No row means `organization`: every agent.
 *
 * The identity is a catalogue identity. A direct connection has one: its own application's. An aggregator
 * connection has one per tool it holds, so the person can set one Composio tool apart from the others.
 */
export const connectorScopes = flywheel.table(
  "connector_scopes",
  {
    companyId: companyId(),
    connectionId: uuid("connection_id").notNull().references(() => toolConnections.id, { onDelete: "cascade" }),
    identity: text("identity").notNull(),
    scope: text("scope").notNull().default("organization"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.connectionId, t.identity] }),
    check("connector_scopes_scope", sql`${t.scope} in ('organization', 'teams')`),
    index("connector_scopes_company_idx").on(t.companyId),
  ],
);

/** The teams one tool with scope `teams` reaches. Read only when the scope is `teams`. */
export const connectorScopeTeams = flywheel.table(
  "connector_scope_teams",
  {
    companyId: companyId(),
    connectionId: uuid("connection_id").notNull().references(() => toolConnections.id, { onDelete: "cascade" }),
    identity: text("identity").notNull(),
    teamId: uuid("team_id").notNull().references((): AnyPgColumn => teams.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.identity, t.teamId] }), index("connector_scope_teams_company_idx").on(t.companyId)],
);

/** One row turns one agent off for one tool of one connection. The tool's scope does not change. */
export const connectorAgentOff = flywheel.table(
  "connector_agent_off",
  {
    companyId: companyId(),
    connectionId: uuid("connection_id").notNull().references(() => toolConnections.id, { onDelete: "cascade" }),
    identity: text("identity").notNull(),
    agentId: uuid("agent_id").notNull().references((): AnyPgColumn => agents.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.identity, t.agentId] }), index("connector_agent_off_company_idx").on(t.companyId)],
);

/**
 * A connect through an aggregator the organization does not hold yet.
 *
 * The person clicked Connect on a tool. The organization sets up the aggregator first. This row carries the tool
 * and the page to return to across that setup. It is deleted when the connect finishes, fails, or is 1 hour old.
 */
export const pendingConnects = flywheel.table(
  "pending_connects",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    provider: text("provider").notNull(),
    identity: text("identity").notNull(),
    /** A path in the web app, such as `/c/acme/tasks/ACME-3`. Never a full URL. */
    returnPath: text("return_path").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Set when the aggregator's own sign-in starts. The callback finds the row by it. */
    accessRequest: jsonb("access_request").$type<{ requestId: string; expectedAttemptId: string }>(),
    oauthState: text("oauth_state"),
    createdAt: createdAt(),
  },
  (t) => [
    check("pending_connects_provider", sql`${t.provider} in ('composio', 'arcade')`),
    check("pending_connects_return_path", sql`${t.returnPath} ~ '^/[^/]'`),
    uniqueIndex("pending_connects_oauth_state_uq").on(t.oauthState),
  ],
);

/**
 * An aggregator account: the company's own Composio or Arcade login, held once.
 *
 * An aggregator is a connection whose catalogue happens to be large. This row used to say the opposite — that a
 * connection is one reachable service and an aggregator is the thing that *offers* services, so the two should
 * not be folded together — and the cost of that tidiness was that none of it worked: a tool reaches an agent as
 * a catalogue entry, a catalogue entry belongs to a `tool_connections` row, and an account beside the tool model
 * is an account no agent can see. So `services/aggregators.ts` writes one on every successful handshake, and
 * this row is what the Connectors page reads: the address, the sign-in kind, and how the last check went.
 *
 * `secret_key` names a vault key. There is no column here that can hold a credential, in this shape or any other.
 */
export const aggregatorAccounts = flywheel.table(
  "aggregator_accounts",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    provider: text("provider").notNull(),
    secretKey: text("secret_key").notNull(),
    status: text("status").notNull().default("not_connected"),
    /** The MCP endpoint checked against: Composio's fixed address, or the operator's own Arcade gateway. */
    url: text("url"),
    /**
     * How this account authenticates. `oauth` is the path where no key is ever made: the operator signs in and
     * the tokens land in the vault. `api_key` is the fallback for a provider whose key *is* the credential.
     */
    authKind: text("auth_kind").notNull().default("api_key"),
    /** The handle for an authorization in flight. It is the only thing that travels through the browser. */
    oauthState: text("oauth_state"),
    /** Who the tools act as, sent to Arcade on every request. An identifier the operator typed, not a credential. */
    userId: text("user_id"),
    toolCount: integer("tool_count"),
    /**
     * How the last check went, as a code the web renders into a sentence. The server does not compose copy, so
     * there is no prose column here and no provider error string: a 401 from Composio becomes `key_rejected`.
     */
    messageCode: text("message_code").notNull().default("not_connected"),
    messageParams: jsonb("message_params").$type<Record<string, string | number>>().notNull().default({}),
    checkedAt: tz("checked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Four, in the order the page offers them. Zapier and Executor arrived later and the constraint is why that
    // needed a migration rather than a constant: the database is the thing that actually refuses a fifth.
    check("aggregator_accounts_provider", sql`${t.provider} in ('composio', 'arcade', 'zapier', 'executor')`),
    check("aggregator_accounts_status", sql`${t.status} in ('not_connected', 'connected', 'unreachable', 'rejected')`),
    check("aggregator_accounts_message_code", sql`${t.messageCode} in ('not_connected', 'connected', 'key_rejected', 'provider_error', 'unreachable')`),
    check("aggregator_accounts_auth_kind", sql`${t.authKind} in ('api_key', 'oauth')`),
    /** One authorization in flight at a time, and the callback finds its row by this and nothing else. */
    uniqueIndex("aggregator_accounts_oauth_state_uq").on(t.oauthState),
    /** One account per provider per company: connecting again replaces the key rather than making a second login. */
    uniqueIndex("aggregator_accounts_company_provider_uq").on(t.companyId, t.provider),
  ],
);

export const toolCatalogEntries = flywheel.table(
  "tool_catalog_entries",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    /** The name the harness sees: `<applicationKey>__<toolName>`, unique in the company. */
    name: text("name").notNull(),
    /** The name upstream answers to. */
    toolName: text("tool_name").notNull(),
    title: text("title"),
    description: text("description").notNull().default(""),
    inputSchema: jsonb("input_schema").$type<Record<string, unknown>>().notNull().default({}),
    riskLevel: toolRiskLevel("risk_level").notNull().default("read"),
    /** The MCP annotations of the tool, as the server last listed them. Null until a refresh stores them. */
    annotations: jsonb("annotations").$type<{ readOnlyHint?: boolean; destructiveHint?: boolean }>(),
    status: text("status").notNull().default("active"),
    /** sha256 over name + description + input schema. A trust rule pins it; a change re-asks. */
    versionHash: text("version_hash").notNull(),
    firstSeenAt: createdAt(),
    lastSeenAt: tz("last_seen_at").notNull().defaultNow(),
    reviewedAt: tz("reviewed_at"),
    quarantineReason: text("quarantine_reason"),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_catalog_entries_status", sql`${t.status} in ('active', 'disabled', 'quarantined', 'removed')`),
    uniqueIndex("tool_catalog_entries_connection_tool_uq").on(t.connectionId, t.toolName),
    uniqueIndex("tool_catalog_entries_company_name_uq").on(t.companyId, t.name),
    index("tool_catalog_entries_company_status_idx").on(t.companyId, t.status),
  ],
);

export const toolProfiles = flywheel.table(
  "tool_profiles",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: text("status").notNull().default("active"),
    defaultAction: text("default_action").notNull().default("deny"),
    newToolsReviewedAt: tz("new_tools_reviewed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_profiles_default_action", sql`${t.defaultAction} in ('allow', 'deny')`),
    check("tool_profiles_status", sql`${t.status} in ('active', 'disabled')`),
    uniqueIndex("tool_profiles_company_key_uq").on(t.companyId, t.key),
  ],
);

export const toolProfileEntries = flywheel.table(
  "tool_profile_entries",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => toolProfiles.id, { onDelete: "cascade" }),
    effect: text("effect").notNull().default("include"),
    /** Exactly one key, enforced by the service's schema; stored as json so the selector shape can grow. */
    selector: jsonb("selector").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [check("tool_profile_entries_effect", sql`${t.effect} in ('include', 'exclude')`), index("tool_profile_entries_profile_idx").on(t.companyId, t.profileId)],
);

export const toolProfileBindings = flywheel.table(
  "tool_profile_bindings",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => toolProfiles.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    /** Null for the company binding; an agent id otherwise. */
    targetId: uuid("target_id"),
    priority: integer("priority").notNull().default(100),
    createdAt: createdAt(),
  },
  (t) => [
    check("tool_profile_bindings_target", sql`(${t.targetType} = 'company' and ${t.targetId} is null) or (${t.targetType} = 'agent' and ${t.targetId} is not null)`),
    uniqueIndex("tool_profile_bindings_target_profile_uq").on(t.companyId, t.targetType, t.targetId, t.profileId),
    index("tool_profile_bindings_target_idx").on(t.companyId, t.targetType, t.targetId),
  ],
);

export const toolPolicies = flywheel.table(
  "tool_policies",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    policyType: toolPolicyType("policy_type").notNull(),
    priority: integer("priority").notNull().default(100),
    enabled: boolean("enabled").notNull().default(true),
    selector: jsonb("selector").$type<Record<string, unknown>>().notNull().default({}),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    /** Set only on a `trust_rule`: which approval remembered it, so revoking is traceable. */
    sourceActionRequestId: uuid("source_action_request_id"),
    createdBy: uuid("created_by"),
    createdByKind: actorKind("created_by_kind"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("tool_policies_company_name_uq").on(t.companyId, t.name),
    index("tool_policies_company_enabled_idx").on(t.companyId, t.enabled, t.priority),
    actorPair("tool_policies_actor_pair", t.createdByKind, t.createdBy),
  ],
);

/**
 * The person's permission for one tool: Allow, Ask me first or Off. A tool with no row takes the default that
 * `defaultToolPermission` in shared code gives. So a row holds only a choice.
 *
 * `business_function_id` scopes a row to a team the same way `rules` does. Null means every team of the
 * organization, and a team's row wins over it. `tool_name` is the catalog tool name, a Composio slug, or `*` for
 * every tool of the connection. `set_by_kind` is `person` or `migration`. A row that a migration wrote has no
 * `set_by_id`.
 */
export const toolPermissions = flywheel.table(
  "tool_permissions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id").references((): AnyPgColumn => businessFunctions.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    permission: toolPermission("permission").notNull(),
    setByKind: text("set_by_kind").notNull(),
    setById: uuid("set_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_permissions_set_by_kind", sql`${t.setByKind} in ('person', 'migration')`),
    uniqueIndex("tool_permissions_scope_uq").on(t.companyId, t.connectionId, t.toolName, sql`coalesce(${t.businessFunctionId}, '00000000-0000-0000-0000-000000000000'::uuid)`),
    index("tool_permissions_company_idx").on(t.companyId),
  ],
);

/**
 * The person's setting for one web tool: Allow or Off. The web tools are web search and web fetch. They run inside
 * the agent's own runtime, so no connection holds them and no call waits on a card. A tool with no row is Allow.
 *
 * `business_function_id` scopes a row to a team. Null means every team of the organization. A team's row wins over
 * the row for every team.
 */
export const webToolPermissions = flywheel.table(
  "web_tool_permissions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id").references((): AnyPgColumn => businessFunctions.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    permission: text("permission").notNull(),
    setById: uuid("set_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("web_tool_permissions_tool_name", sql`${t.toolName} in ('web_search', 'web_fetch')`),
    check("web_tool_permissions_permission", sql`${t.permission} in ('allow', 'off')`),
    uniqueIndex("web_tool_permissions_scope_uq").on(t.companyId, t.toolName, sql`coalesce(${t.businessFunctionId}, '00000000-0000-0000-0000-000000000000'::uuid)`),
  ],
);

export const connectionGrants = flywheel.table(
  "connection_grants",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("active"),
    lastUsedAt: tz("last_used_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check("connection_grants_kind", sql`(${t.kind} = 'organization' and ${t.agentId} is null) or (${t.kind} = 'agent' and ${t.agentId} is not null)`),
    check("connection_grants_status", sql`${t.status} in ('active', 'revoked')`),
    uniqueIndex("connection_grants_connection_agent_uq").on(t.connectionId, t.agentId),
    uniqueIndex("connection_grants_connection_org_uq").on(t.connectionId).where(sql`${t.kind} = 'organization'`),
  ],
);

export const connectionGrantDelegations = flywheel.table(
  "connection_grant_delegations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => connectionGrants.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("connection_grant_delegations_grant_agent_uq").on(t.grantId, t.agentId), index("connection_grant_delegations_agent_idx").on(t.companyId, t.agentId)],
);

export const toolInvocations = flywheel.table(
  "tool_invocations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id").references(() => toolConnections.id, { onDelete: "set null" }),
    catalogEntryId: uuid("catalog_entry_id").references(() => toolCatalogEntries.id, { onDelete: "set null" }),
    toolName: text("tool_name").notNull(),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    status: toolInvocationStatus("status").notNull().default("pending"),
    decision: text("decision"),
    reason: text("reason"),
    policyIds: jsonb("policy_ids").$type<string[]>().notNull().default([]),
    profileIds: jsonb("profile_ids").$type<string[]>().notNull().default([]),
    /** The canonical hash the approval signs over; also the idempotency anchor for a retried call. */
    deliveryScope: jsonb("delivery_scope").$type<DeliveryScope>(),
    deliveryKey: text("delivery_key"),
    deliveryVerification: jsonb("delivery_verification").$type<{ remoteReference: string; verifiedAt: string }>(),
    deliveryWorkProductId: uuid("delivery_work_product_id").references((): AnyPgColumn => workProducts.id, { onDelete: "cascade" }),
    deliveryRevisionId: uuid("delivery_revision_id").references((): AnyPgColumn => documentRevisions.id),
    argumentsHash: text("arguments_hash").notNull(),
    /**
     * Keys and byte count. The arguments themselves are never stored. A Composio execute call also stores the tool
     * slugs it names, in upper case, so the Tools page can list each slug that was called.
     */
    argumentsSummary: jsonb("arguments_summary").$type<{ keys: string[]; bytes: number; slugs?: string[]; deliveryRemoteReference?: string }>(),
    catalogVersionHash: text("catalog_version_hash"),
    resultBytes: integer("result_bytes"),
    /**
     * What a succeeded call read, kept so the fact store can prove where an agent's reading came from: the names
     * the call went through (the connection, the tool, an aggregator's inner tools) and the numbers in the result.
     * Never the result's text. Null for a call whose result held no number.
     */
    readingEvidence: jsonb("reading_evidence").$type<{ from: string[]; numbers: number[] }>(),
    errorCode: text("error_code"),
    latencyMs: integer("latency_ms"),
    startedAt: tz("started_at"),
    completedAt: tz("completed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("tool_invocations_delivery_idx").on(t.deliveryWorkProductId, t.connectionId, t.toolName).where(sql`${t.deliveryWorkProductId} is not null and ${t.deliveryKey} is null`),
    uniqueIndex("tool_invocations_delivery_key_idx").on(t.deliveryKey).where(sql`${t.deliveryKey} is not null`),
    index("tool_invocations_company_created_idx").on(t.companyId, t.createdAt),
    index("tool_invocations_run_idx").on(t.companyId, t.runId),
    index("tool_invocations_connection_idx").on(t.companyId, t.connectionId, t.createdAt),
  ],
);

export const toolCallEvents = flywheel.table(
  "tool_call_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    invocationId: uuid("invocation_id")
      .notNull()
      .references(() => toolInvocations.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    kind: text("kind").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("tool_call_events_invocation_seq_uq").on(t.invocationId, t.seq), check("tool_call_events_kind", sql`${t.kind} in ('decided', 'credential_resolved', 'upstream_started', 'upstream_finished', 'denied', 'failed')`)],
);

export const toolActionRequests = flywheel.table(
  "tool_action_requests",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    invocationId: uuid("invocation_id")
      .notNull()
      .references(() => toolInvocations.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    status: text("status").notNull().default("pending"),
    canonicalArgumentsHash: text("canonical_arguments_hash").notNull(),
    /** What the operator read, truncated per value; the whole point of the signature is that this is what goes out. */
    argumentsPreview: jsonb("arguments_preview").$type<Array<{ key: string; value: string }>>().notNull().default([]),
    /**
     * The arguments themselves, sealed with the same `SecretBox` the vault uses under associated data
     * `action_request:<id>`. They cannot be re-sent by the agent (its run may be over) and must not sit in the clear
     * beside a table the operator browses. Opened once at execution and set back to null the moment the request
     * reaches `executed`, `rejected` or `expired`: an approved call's arguments do not outlive the call.
     * Task 10 needs this column and cannot add it without a second migration, so it ships in 0008.
     * This column holds the sealed arguments. The signature is the separate `signature` column below.
     */
    sealedArguments: text("sealed_arguments"),
    /** HMAC over the canonical hash with the instance key, written at approval and verified before the call. */
    signature: text("signature"),
    expiresAt: tz("expires_at").notNull(),
    decidedAt: tz("decided_at"),
    executedAt: tz("executed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_action_requests_status", sql`${t.status} in ('pending', 'approved', 'rejected', 'expired', 'executed', 'failed')`),
    uniqueIndex("tool_action_requests_invocation_uq").on(t.invocationId),
    index("tool_action_requests_company_status_idx").on(t.companyId, t.status),
    index("tool_action_requests_expiry_idx").on(t.status, t.expiresAt),
  ],
);

export const toolRateLimitCounters = flywheel.table(
  "tool_rate_limit_counters",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => toolPolicies.id, { onDelete: "cascade" }),
    counterKey: text("counter_key").notNull(),
    windowKind: text("window_kind").notNull(),
    windowStartAt: tz("window_start_at").notNull(),
    count: integer("count").notNull().default(0),
    resetAt: tz("reset_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_rate_limit_counters_window_kind", sql`${t.windowKind} in ('minute', 'hour', 'day')`),
    uniqueIndex("tool_rate_limit_counters_window_uq").on(t.companyId, t.policyId, t.counterKey, t.windowKind, t.windowStartAt),
    index("tool_rate_limit_counters_reset_idx").on(t.resetAt),
  ],
);

export const toolRuntimeSlots = flywheel.table(
  "tool_runtime_slots",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    slotKey: text("slot_key").notNull(),
    status: text("status").notNull().default("stopped"),
    processId: integer("process_id"),
    health: text("health").notNull().default("unchecked"),
    healthMessage: text("health_message"),
    /** P4 fills these; until then a slot is connection-scoped and both are null (roadmap Sequencing note). */
    workspaceId: uuid("workspace_id"),
    workspaceScope: text("workspace_scope"),
    startedAt: tz("started_at"),
    stoppedAt: tz("stopped_at"),
    lastUsedAt: tz("last_used_at"),
    idleExpiresAt: tz("idle_expires_at"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_runtime_slots_status", sql`${t.status} in ('starting', 'running', 'idle', 'stopped', 'failed')`),
    uniqueIndex("tool_runtime_slots_slot_key_uq").on(t.companyId, t.slotKey),
    index("tool_runtime_slots_idle_idx").on(t.status, t.idleExpiresAt),
  ],
);

export const toolStdioTemplates = flywheel.table(
  "tool_stdio_templates",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    command: text("command").notNull(),
    args: jsonb("args").$type<string[]>().notNull().default([]),
    /** Vault keys handed to the child on `env`. A value never reaches `args` — a command line is world-readable. */
    envKeys: jsonb("env_keys").$type<string[]>().notNull().default([]),
    status: text("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("tool_stdio_templates_company_key_uq").on(t.companyId, t.key), check("tool_stdio_templates_status", sql`${t.status} in ('active', 'disabled')`)],
);

/** Mind the mismatch: the table is `tool_access_audit_events` and the export is `toolAuditEvents`. */
export const toolAuditEvents = flywheel.table(
  "tool_access_audit_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    type: text("type").notNull(),
    outcome: text("outcome").notNull().default("pending"),
    actorKind: actorKind("actor_kind"),
    actorId: uuid("actor_id"),
    connectionId: uuid("connection_id").references(() => toolConnections.id, { onDelete: "set null" }),
    toolName: text("tool_name"),
    invocationId: uuid("invocation_id").references(() => toolInvocations.id, { onDelete: "set null" }),
    reasonCode: text("reason_code"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    check("tool_access_audit_events_outcome", sql`${t.outcome} in ('pending', 'success', 'failure', 'denied')`),
    index("tool_access_audit_events_company_created_idx").on(t.companyId, t.createdAt),
    index("tool_access_audit_events_connection_idx").on(t.companyId, t.connectionId, t.createdAt),
    actorPair("tool_access_audit_events_actor_pair", t.actorKind, t.actorId),
  ],
);

// ---- P5b: the outbound MCP gateway ----
// Three tables and no fourth: a gateway, the credentials that open it, and the clients that have opened it.
// There is deliberately no gateway-shaped permission anywhere in here. `agent_id` is the whole of what a gateway
// says about access, because the decision engine reasons about an agent and nothing else — see the long comment
// in `apps/server/src/services/tool-gateways.ts`.

/**
 * A door an outside assistant can be pointed at. `public_id` is what goes in the URL the operator pastes into
 * Claude Desktop, so it is unguessable and separate from `id`: the id is ours, the public id is theirs, and
 * rotating the latter one day must not mean rewriting every foreign key.
 *
 * `agent_id` is `not null` and cascades. A gateway with no agent would be a subject the decision cannot reason
 * about, and a gateway whose agent has been deleted is a door onto nothing — so it goes when the agent goes
 * rather than lingering as a token that authenticates against an empty subject.
 */
export const toolMcpGateways = flywheel.table(
  "tool_mcp_gateways",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    publicId: text("public_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: text("status").notNull().default("active"),
    /** The agent this gateway speaks as. Every decision about a call through it is a decision about this agent. */
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_mcp_gateways_status", sql`${t.status} in ('active', 'disabled')`),
    uniqueIndex("tool_mcp_gateways_public_id_uq").on(t.publicId),
    uniqueIndex("tool_mcp_gateways_company_name_uq").on(t.companyId, t.name),
    index("tool_mcp_gateways_company_status_idx").on(t.companyId, t.status),
    index("tool_mcp_gateways_agent_idx").on(t.companyId, t.agentId),
  ],
);

/**
 * One credential for one gateway. Stored exactly as `agent_api_keys` stores one: the prefix so a list can tell two
 * tokens apart, the sha256 of the plaintext so a presented token is a lookup, and the plaintext nowhere.
 *
 * `expires_at` is nullable because a token the operator never wants to rotate is a decision they are allowed to
 * make, and a column that forced a date would only be filled in with the year 2099.
 */
export const toolMcpGatewayTokens = flywheel.table(
  "tool_mcp_gateway_tokens",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    gatewayId: uuid("gateway_id")
      .notNull()
      .references(() => toolMcpGateways.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    /** sha256 hex of the plaintext; the plaintext is answered once at issue and never stored. */
    keyHash: text("key_hash").notNull().unique(),
    expiresAt: tz("expires_at"),
    lastUsedAt: tz("last_used_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("tool_mcp_gateway_tokens_gateway_idx").on(t.companyId, t.gatewayId)],
);

/**
 * One MCP client that has opened this gateway, so the operator can see who is connected and cut one of them off
 * without revoking the token every other client shares.
 *
 * The session id is hashed like the token is. It is not a credential on its own — every request still presents the
 * bearer token — but it travels in a header on every request, and anything that travels is treated as one.
 */
export const toolMcpGatewaySessions = flywheel.table(
  "tool_mcp_gateway_sessions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    gatewayId: uuid("gateway_id")
      .notNull()
      .references(() => toolMcpGateways.id, { onDelete: "cascade" }),
    tokenId: uuid("token_id")
      .notNull()
      .references(() => toolMcpGatewayTokens.id, { onDelete: "cascade" }),
    /** What the client called itself in `initialize`. Untrusted text: it is displayed and never matched on. */
    clientName: text("client_name").notNull().default(""),
    protocolVersion: text("protocol_version").notNull().default(""),
    sessionHash: text("session_hash").notNull().unique(),
    expiresAt: tz("expires_at").notNull(),
    lastUsedAt: tz("last_used_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("tool_mcp_gateway_sessions_gateway_idx").on(t.companyId, t.gatewayId, t.createdAt)],
);

// ---- P4a environments and sandboxes ----
// Every status is `text` with a `check`, matching the P5a convention: the migrator runs one file in one
// transaction, so a Postgres enum label cannot be used by data or by a column default in the file that adds it.
// 0009 therefore adds no enum label at all.

/**
 * A named place work runs. Scoped to one organization, because instance
 * admins need real users (P6) and company-scoping now means P6 adds a nullable column rather than re-parenting.
 */
export const environments = flywheel.table(
  "environments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    driver: text("driver").notNull().default("local"),
    /** Null for `local` and `ssh`; the provider key for `sandbox`. The check below is the real rule. */
    provider: text("provider"),
    status: text("status").notNull().default("active"),
    /** Exactly one per company, enforced by a partial unique index. An agent with no environment runs here. */
    isDefault: boolean("is_default").notNull().default(false),
    /**
     * Provider configuration. A credential field is stored as `{"secretKey":"MODAL_TOKEN_ID"}` and never as a
     * value: the service refuses anything else with `environment_invalid_config`, so a pasted token cannot come
     * to rest here even if a future form forgets to store it in the vault first.
     */
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    envVars: jsonb("env_vars").$type<Record<string, string>>().notNull().default({}),
    lastProbeAt: tz("last_probe_at"),
    lastProbeOk: boolean("last_probe_ok"),
    /** The `{code, params}` pair the web renders, plus the provider's verbatim message. Never a credential. */
    lastProbe: jsonb("last_probe").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("environments_driver", sql`${t.driver} in ('local', 'ssh', 'sandbox')`),
    check("environments_status", sql`${t.status} in ('active', 'disabled')`),
    /** A sandbox has a provider and nothing else may: the same rule `EnvironmentCreate.superRefine` states. */
    check("environments_provider_matches_driver", sql`(${t.driver} = 'sandbox') = (${t.provider} is not null)`),
    /** Every key in `SANDBOX_PROVIDER_KEYS`, `fake` included: the fake provider's environments are rows like any other. */
    check("environments_provider_known", sql`${t.provider} is null or ${t.provider} in ('kubernetes', 'modal', 'fake')`),
    uniqueIndex("environments_company_name_uq").on(t.companyId, t.name),
    uniqueIndex("environments_company_default_uq").on(t.companyId).where(sql`${t.isDefault}`),
    /** One `Local` per company, created with the company; a second would be two names for the same machine. */
    uniqueIndex("environments_company_local_uq").on(t.companyId).where(sql`${t.driver} = 'local'`),
    index("environments_company_driver_idx").on(t.companyId, t.driver),
  ],
);

/**
 * One row per place a run was given. `environment_id` is `set null` on delete, deliberately: a lease the provider
 * half-made is recorded `pending_cleanup`, and that row is the only durable reference the reaper has to a sandbox
 * the operator is paying for. Deleting the environment must not delete the teardown instruction.
 *
 * Which is why `provider`, `environment_name` and `provider_config` are **snapshots taken at acquire time** and not
 * joins: after `set null` there is no environment row left to join to, and a reaper that cannot build a
 * `ProviderContext` is a reaper that watches the bill it exists to stop. The snapshot is safe to take because a
 * stored config holds keys and scalars only — a credential is `{"secretKey":"…"}` and never a value — and the
 * vault entry behind the key is company-scoped, so it outlives the environment and the reaper re-resolves it.
 *
 * There is no workspace column. P4b adds one when there is a table to point at.
 */
export const environmentLeases = flywheel.table(
  "environment_leases",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    environmentId: uuid("environment_id").references(() => environments.id, { onDelete: "set null" }),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    /**
     * P4b D3: a browser session is a lease too. Set for a lease `acquireForBrowser` took for a session row; the
     * orphan sweep joins through it so a session the API died mid-way through — closed by the sweep, never
     * released by anybody — is torn down like a run's. `set null` because a deleted session leaves the row for
     * the same reason a deleted environment does: it is the reaper's only reference to what is still out there.
     * A throwaway browser (an identity check, a device probe) has no session row and leaves this null.
     */
    browserSessionId: uuid("browser_session_id").references((): AnyPgColumn => browserSessions.id, { onDelete: "set null" }),
    browserProbeProfileId: text("browser_probe_profile_id"),
    status: text("status").notNull().default("pending"),
    leasePolicy: text("lease_policy").notNull().default("ephemeral"),
    /** Copied from the environment at acquire time so a deleted environment still says what to tear down. */
    provider: text("provider"),
    /** Copied with it: `ProviderContext.name`, and the only name the lease list can show once the row is gone. */
    environmentName: text("environment_name").notNull().default(""),
    /**
     * Copied with it: the environment's stored config, which is `ProviderContext.config`. Keys and scalars only —
     * a credential is `{"secretKey":"…"}`, enforced by `normalizeConfig` before anything is stored — so the reaper
     * re-resolves credentials from the vault at teardown time exactly as `acquire` did. **Never a value.**
     */
    providerConfig: jsonb("provider_config").$type<Record<string, unknown>>().notNull().default({}),
    providerLeaseId: text("provider_lease_id"),
    /** Immutable provider metadata the reaper needs: namespace, job name, app name. Never a credential. */
    providerMetadata: jsonb("provider_metadata").$type<Record<string, unknown>>().notNull().default({}),
    failureReason: text("failure_reason"),
    cleanupAttempts: integer("cleanup_attempts").notNull().default(0),
    acquiredAt: tz("acquired_at").notNull().defaultNow(),
    lastUsedAt: tz("last_used_at").notNull().defaultNow(),
    expiresAt: tz("expires_at"),
    releasedAt: tz("released_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("environment_leases_status", sql`${t.status} in ('pending', 'active', 'released', 'failed', 'pending_cleanup')`),
    check("environment_leases_policy", sql`${t.leasePolicy} in ('ephemeral', 'reusable')`),
    index("environment_leases_company_environment_status_idx").on(t.companyId, t.environmentId, t.status),
    index("environment_leases_run_idx").on(t.runId),
    index("environment_leases_company_expires_idx").on(t.companyId, t.expiresAt),
    index("environment_leases_cleanup_idx").on(t.status, t.cleanupAttempts),
    index("environment_leases_browser_session_idx").on(t.browserSessionId),
  ],
);

// ---- P5b channels: a door an outside person can knock on ----

/**
 * One channel: a provider, the account it is installed in, and the single agent that speaks on it.
 *
 * This is the only table in the schema whose rows decide what an unauthenticated request from the open internet
 * is allowed to do. Four booleans carry that decision — `allow_direct_messages`, `require_at_mention`,
 * `allow_group_chats`, `allow_unlinked_people` — and they are columns rather than a policy document because the
 * question they answer ("can a stranger in a Slack channel make my agents work?") has to be legible on a page.
 *
 * One table for four providers, and it stays one table. Slack, Discord, Telegram and Microsoft Teams differ in how
 * a request proves it came from them and in nothing else this row records, so the three credential-name columns are
 * the whole of the variation: a provider that has no OAuth client secret leaves that one null, and a provider whose
 * requests are proved against keys it publishes itself leaves the verification one null too.
 *
 * `bot_token_secret_key`, `signing_secret_key` and `client_secret_key` name vault keys. There is no column here
 * that can hold a credential, in this shape or any other: the credential the channel speaks with is bound to
 * `connection_id` the same way every tool's is, and whatever inbound requests are checked against is read once per
 * request and never stored outside the vault.
 */
export const chatEndpoints = flywheel.table(
  "chat_endpoints",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    provider: text("provider").notNull(),
    /**
     * The segment of this endpoint's own inbound URL. Public by construction — Slack holds it — so it is an
     * address and never a secret: a request bearing it still has to carry a valid signature.
     */
    publicId: text("public_id").notNull(),
    /**
     * `restrict`: deleting the connection that holds a channel's credential would leave a door with no key behind
     * it, still listening. Archiving the endpoint is the way to close one, and the service does that first.
     */
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "restrict" }),
    /** `restrict` for the same reason: a channel with no agent behind it is a door that answers nobody. */
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("draft"),
    /**
     * The account this channel lives in, as the provider identifies and labels it: a Slack workspace, a Discord
     * server, a Microsoft tenant, the inbox an AgentMail mailbox belongs to, or — for Telegram, which has no such
     * thing — the bot itself. Metadata the operator reads, not a credential.
     */
    providerAccountId: text("provider_account_id"),
    providerAccountLabel: text("provider_account_label"),
    /**
     * The identity this channel speaks as, in the provider's own terms: a Slack bot user id, or the address of
     * the AgentMail inbox. For email it is also the base the per-conversation reply address is built from, which
     * is why one column serves both — "who this door answers as" is the same question in either provider.
     */
    botExternalId: text("bot_external_id"),
    botDisplayName: text("bot_display_name"),
    /** The credential the channel speaks with, and null where the provider issues no such thing. */
    botTokenSecretKey: text("bot_token_secret_key"),
    /**
     * What this provider's inbound requests are checked against — Slack's signing secret, Discord's Ed25519 public
     * key, the secret token Telegram hands back to us, AgentMail's webhook secret — and
     * null when the provider gives us nothing to hold.
     *
     * Nullable, and that is the honest shape rather than a convenience: Microsoft signs its bearer tokens with keys
     * it publishes, so a Teams channel has no verification material of its own, and a named key that can never hold
     * a value would read as one that simply has not been filled in yet. The inbound door treats null and missing
     * alike — it refuses — so nothing is softened by allowing it.
     */
    signingSecretKey: text("signing_secret_key"),
    /**
     * The OAuth client secret, for the providers whose install goes through a browser. Null for the ones that do
     * not: an email endpoint is opened with an API key the operator already holds, and there is no second
     * credential behind it. A key name stored for a credential that does not exist would be a claim the vault
     * cannot answer, so the column says "no such credential" rather than naming a missing one.
     */
    clientSecretKey: text("client_secret_key"),
    /**
     * The provider's own id for this application. Not a credential: it travels in the authorization URL the
     * operator's own browser follows, and for Teams it is also the audience every inbound token must name.
     */
    providerClientId: text("provider_client_id"),
    /** The handle for an install in flight. It is the only thing about this row that travels through a browser. */
    /**
     * Who completed the install, so the callback can link their external account to them.
     *
     * The one person this product has evidence about in an account it has just met: they held enough authority
     * there to add an app, and they are sitting in front of the browser that is finishing the install. Without
     * this the operator who set a channel up is an unlinked stranger to it, and with `allowUnlinkedPeople` off —
     * the default — their first message is silently refused, which is indistinguishable from the product being
     * broken.
     *
     * Written only by the two installs that go through a browser. Telegram hands over a bot token with nobody's
     * name on it and Microsoft never says who registered an application, so a channel on either of those links
     * nobody, and an operator has to link the first person by hand or open the door deliberately.
     */
    installedByUserId: uuid("installed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    oauthState: text("oauth_state"),
    capabilities: jsonb("capabilities").$type<ChatCapabilities>().notNull(),
    allowDirectMessages: boolean("allow_direct_messages").notNull().default(true),
    requireAtMention: boolean("require_at_mention").notNull().default(true),
    allowGroupChats: boolean("allow_group_chats").notNull().default(false),
    /**
     * Off by default, and that default is the whole security posture of this table. On, any Slack account in the
     * workspace can open tasks here; off, only people an operator has linked to a user of this company can.
     */
    allowUnlinkedPeople: boolean("allow_unlinked_people").notNull().default(false),
    concurrencyPolicy: text("concurrency_policy").notNull().default("queue"),
    /** How it is doing, as a code the web renders. No prose column: a provider's words are not our copy. */
    messageCode: text("message_code").notNull().default("install_pending"),
    messageParams: jsonb("message_params").$type<Record<string, string | number>>().notNull().default({}),
    lastEventAt: tz("last_event_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("chat_endpoints_provider", sql`${t.provider} in ('slack', 'discord', 'telegram', 'teams', 'email')`),
    check("chat_endpoints_status", sql`${t.status} in ('draft', 'active', 'paused', 'attention', 'archived')`),
    check("chat_endpoints_concurrency", sql`${t.concurrencyPolicy} in ('queue', 'drop')`),
    check("chat_endpoints_message_code", sql`${t.messageCode} in ('install_pending', 'listening', 'paused', 'token_rejected', 'last_event_failed', 'archived')`),
    /** The inbound URL resolves an endpoint by this and nothing else, so it has to be unique across every company. */
    uniqueIndex("chat_endpoints_public_id_uq").on(t.publicId),
    /** One install in flight at a time, and the callback finds its row by this alone. */
    uniqueIndex("chat_endpoints_oauth_state_uq").on(t.oauthState),
    /** One endpoint per connection: the credential a channel opens with belongs to that channel and no other. */
    uniqueIndex("chat_endpoints_connection_uq").on(t.connectionId),
    /**
     * One native bot identity backs at most one live endpoint. Without this, two endpoints in one workspace could
     * each believe they are the agent that answers as that bot, and one message would be answered twice by two
     * different agents. Archived rows are excluded so a workspace can be installed again later.
     */
    uniqueIndex("chat_endpoints_live_bot_uq")
      .on(t.provider, t.providerAccountId, t.botExternalId)
      .where(sql`status in ('active', 'paused', 'attention') and provider_account_id is not null and bot_external_id is not null`),
    index("chat_endpoints_company_status_idx").on(t.companyId, t.status),
    index("chat_endpoints_company_agent_idx").on(t.companyId, t.agentId),
  ],
);

/**
 * A person on the other side of a channel whom nobody here has vouched for.
 *
 * Rows arrive from inbound payloads, so every field but `company_id` is a stranger's claim about themselves. The
 * table exists precisely so that claim has somewhere to live that is not a user record: a principal is not an
 * actor in this product, and nothing reads this table to decide what may be done.
 */
export const chatExternalPrincipals = flywheel.table(
  "chat_external_principals",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    provider: text("provider").notNull(),
    /** The account, so the same external user id in two workspaces is two principals rather than one. */
    providerAccountId: text("provider_account_id").notNull(),
    externalId: text("external_id").notNull(),
    kind: text("kind").notNull().default("user"),
    displayName: text("display_name"),
    handle: text("handle"),
    isBot: boolean("is_bot").notNull().default(false),
    lastSeenAt: tz("last_seen_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("chat_external_principals_provider", sql`${t.provider} in ('slack', 'discord', 'telegram', 'teams', 'email')`),
    check("chat_external_principals_kind", sql`${t.kind} in ('user', 'bot', 'app')`),
    uniqueIndex("chat_external_principals_external_uq").on(t.companyId, t.provider, t.providerAccountId, t.externalId),
  ],
);

/**
 * An external person, joined to a user of this company.
 *
 * This row is the whole difference between a stranger and somebody whose message carries their name. `user_id`
 * is nullable because a link can be proposed before it is confirmed, and `status` is what everything checks
 * rather than the presence of the id: a revoked link keeps its user id so the history stays readable, and must
 * grant nothing. Nothing here promotes a principal to an operator — the most a link does is let a comment be
 * attributed to the user who owns it.
 */
export const chatIdentityLinks = flywheel.table(
  "chat_identity_links",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => chatEndpoints.id, { onDelete: "cascade" }),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => chatExternalPrincipals.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    status: text("status").notNull().default("pending"),
    confirmedAt: tz("confirmed_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("chat_identity_links_status", sql`${t.status} in ('pending', 'linked', 'revoked')`),
    /** A confirmed link to nobody would read as trust it does not carry, so the database refuses one. */
    check("chat_identity_links_linked_needs_user", sql`${t.status} <> 'linked' or ${t.userId} is not null`),
    uniqueIndex("chat_identity_links_endpoint_principal_uq").on(t.endpointId, t.principalId),
    index("chat_identity_links_user_idx").on(t.companyId, t.userId),
  ],
);

/**
 * One thread, DM or mail thread, and the task it is. A conversation is not a view onto a task — it is the
 * binding that makes a reply out there an event on that task, and a comment on that task a message out there.
 *
 * `external_thread_id` is `''` rather than null for a conversation with no thread above it, because the unique
 * index below is how a second message finds the first one's task, and null is not equal to null.
 */
export const chatConversations = flywheel.table(
  "chat_conversations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => chatEndpoints.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    externalConversationId: text("external_conversation_id").notNull(),
    externalThreadId: text("external_thread_id").notNull().default(""),
    externalLabel: text("external_label").notNull().default(""),
    /**
     * The thing a reply carries that says which task it belongs to, for a provider that has no thread of its own
     * to carry it.
     *
     * Email is that provider. This token goes into the local part of the address an agent's reply comes *from*
     * (`support+<token>@…`), so the addressing a mail client does on its own is the routing: a reply, a
     * reply-all, and a reply to a forwarded copy all aim at the address they are answering, and that address
     * holds the token. Null for Slack, which has `external_thread_id` and needs none.
     *
     * It is 26 hex characters of `randomBytes` and not the task id, for two reasons. It travels across the open
     * internet in a header anybody downstream of the recipient can read, and an internal id in an address is a
     * handle on a row; and a guessable one would let a stranger aim mail at a task they were never part of,
     * which is the one thing the routing must not permit.
     */
    routingToken: text("routing_token"),
    /**
     * Where to reach this one conversation, when the provider tells us per conversation rather than once. Only
     * Microsoft does: a Teams activity carries the service URL its own region answers on, and a reply posted to
     * the wrong one is refused. It is provider-supplied text, so it is never interpolated anywhere but the URL of
     * an outbound call whose host is checked first.
     */
    providerUrl: text("provider_url"),
    isDirectMessage: boolean("is_direct_message").notNull().default(false),
    state: text("state").notNull().default("active"),
    lastActivityAt: tz("last_activity_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("chat_conversations_state", sql`${t.state} in ('active', 'completed', 'unavailable')`),
    uniqueIndex("chat_conversations_thread_uq").on(t.endpointId, t.externalConversationId, t.externalThreadId),
    /**
     * The token is how an inbound address resolves to a conversation, so two conversations on one endpoint must
     * never share one. Scoped to the endpoint rather than global because the lookup already knows its endpoint —
     * the URL segment named it and its signature was checked — and a token that resolved across endpoints would
     * let mail to one company's door land on another's task.
     */
    uniqueIndex("chat_conversations_routing_token_uq").on(t.endpointId, t.routingToken),
    index("chat_conversations_company_task_idx").on(t.companyId, t.taskId),
  ],
);

/**
 * One inbound event, and what the door decided about it.
 *
 * Two jobs, and the second is why `filtered` is a state rather than a thrown-away request: a provider retries an
 * event it got no answer for, so `provider_event_id` has to be unique and remembered; and an operator whose own
 * rules are refusing messages deserves to see that happening rather than hear about it from the person being
 * refused. `outcome_code` is a code, never a sentence — the text it would otherwise carry is a stranger's.
 */
export const chatDeliveries = flywheel.table(
  "chat_deliveries",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => chatEndpoints.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").references(() => chatConversations.id, { onDelete: "set null" }),
    principalId: uuid("principal_id").references(() => chatExternalPrincipals.id, { onDelete: "set null" }),
    providerEventId: text("provider_event_id").notNull(),
    state: text("state").notNull().default("received"),
    outcomeCode: text("outcome_code"),
    receivedAt: tz("received_at").notNull().defaultNow(),
    processedAt: tz("processed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("chat_deliveries_state", sql`${t.state} in ('received', 'filtered', 'processed', 'failed')`),
    check(
      "chat_deliveries_outcome_code",
      sql`${t.outcomeCode} is null or ${t.outcomeCode} in ('delivered', 'at_mention_required', 'unlinked_person_refused', 'direct_messages_refused', 'group_chats_refused', 'endpoint_not_active', 'author_is_a_bot', 'unsupported_event')`,
    ),
    /** The replay guard. A provider that retries an event it got no answer for must not produce a second task. */
    uniqueIndex("chat_deliveries_event_uq").on(t.endpointId, t.providerEventId),
    index("chat_deliveries_endpoint_received_idx").on(t.endpointId, t.receivedAt),
  ],
);

/**
 * The external message id beside our comment id, so the two sides of one sentence are one pair.
 *
 * This is the table that makes a channel a conversation rather than two monologues: without it an edit upstream
 * has nothing here to edit, a reply has no parent, and an outbound message cannot be told apart from an inbound
 * one when the provider echoes it back.
 */
export const chatMessageLinks = flywheel.table(
  "chat_message_links",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => chatEndpoints.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => chatConversations.id, { onDelete: "cascade" }),
    deliveryId: uuid("delivery_id").references(() => chatDeliveries.id, { onDelete: "set null" }),
    commentId: uuid("comment_id").references(() => taskComments.id, { onDelete: "set null" }),
    providerMessageId: text("provider_message_id").notNull(),
    direction: text("direction").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check("chat_message_links_direction", sql`${t.direction} in ('inbound', 'outbound')`),
    uniqueIndex("chat_message_links_provider_message_uq").on(t.conversationId, t.providerMessageId),
    index("chat_message_links_comment_idx").on(t.companyId, t.commentId),
  ],
);

// ---- P5b: which services an aggregator account has already authorized ----
// A card in the catalogue has to say whether *this service* is connected, and the only thing that knows is the
// aggregator. Asking it per card would be fifteen hundred round trips per page; asking it never is the bug these
// two tables fix. So the answer is recorded: a sweep asks in batches and writes what it heard, and the catalogue
// reads rows.

/**
 * One observation: at `checkedAt`, this aggregator account held these accounts for this service.
 *
 * Never a secret. An account here is an id, an alias the human chose, and a status — the things a card shows so
 * an operator can tell *which* Google account is authorized. The credential itself stays in the vault.
 *
 * Scoped by `userId` **and** `credentialKey`, which is the part worth not simplifying away. An authorization
 * belongs to the person whose credential saw it. Open source has one person, so the scope matters only when an
 * IDENTITY slot adds a second person. Then the table already knows whose observation this was. `credentialKey` is a fingerprint of the
 * credential that made the observation, so swapping the aggregator key invalidates what the old one saw instead
 * of presenting it as current.
 */
export const connectorAppSnapshots = flywheel.table(
  "connector_app_snapshots",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    /** The operator whose credential made this observation. */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** A fingerprint of the credential, never the credential. */
    credentialKey: text("credential_key").notNull(),
    /** The provider's own name for the service (`github`, `GOOGLECALENDAR`), not our catalogue identity. */
    toolkit: text("toolkit").notNull(),
    status: text("status").notNull(),
    accounts: jsonb("accounts").$type<{ id: string; alias: string | null; status: string; isDefault: boolean }[]>().notNull().default([]),
    checkedAt: tz("checked_at").notNull().defaultNow(),
    /**
     * When a check last failed. The observation is kept and marked rather than deleted: "we could not reach
     * Composio" and "Composio says you are not connected" are different sentences, and showing the second for
     * the first is how a product tells an operator to re-authorize something that was fine.
     */
    errorAt: tz("error_at"),
  },
  (t) => [
    check("connector_app_snapshots_status", sql`${t.status} in ('connected', 'not_connected')`),
    uniqueIndex("connector_app_snapshots_owner_toolkit_uq").on(t.companyId, t.connectionId, t.userId, t.toolkit),
    /** The catalogue's own read: every connected service for this company, in one index scan. */
    index("connector_app_snapshots_company_status_idx").on(t.companyId, t.status),
  ],
);

/**
 * One sweep, and the lease that stops two of them running at once.
 *
 * A sweep is fifty round trips, so it runs in the background and the page watches it: `checked` of `total` is
 * what the progress line reads. `leaseId` is re-read before every batch, so a newer sweep silently retires an
 * older one instead of the two interleaving writes.
 */
export const connectorAppSyncs = flywheel.table(
  "connector_app_syncs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialKey: text("credential_key").notNull(),
    /** Re-read before each batch; a batch whose lease is gone stops rather than writing. */
    leaseId: uuid("lease_id").notNull(),
    status: text("status").notNull(),
    checked: integer("checked").notNull().default(0),
    total: integer("total").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    lastCompletedAt: tz("last_completed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("connector_app_syncs_status", sql`${t.status} in ('syncing', 'ready', 'error', 'unsupported')`),
    uniqueIndex("connector_app_syncs_owner_credential_uq").on(t.companyId, t.connectionId, t.userId, t.credentialKey),
  ],
);

// ---- P5b: the inbound public MCP server ----
// Four tables: the client that registered, the authorization in flight, the consent that came out of it, and the
// credentials that consent minted. There is no permission column in any of them. A grant names a **user** and a
// company, and that pair is the whole of what it says about authority, because an inbound caller acts as that
// person on the surface that person already has — see the long comment at the top of
// `apps/server/src/services/public-mcp.ts` for why no other mapping works.

/**
 * An MCP client that registered itself (RFC 7591). Not company-scoped: a client registers before anybody has
 * decided which company it may see, and the same desktop assistant may end up with grants in two of them.
 *
 * `redirect_uris` is the whole of its identity. There is no secret column: every client here is public and PKCE
 * is what makes the exchange safe, so a secret column would be one that is always null and always tempting.
 */
export const publicMcpClients = flywheel.table(
  "public_mcp_clients",
  {
    id: uuid("id").primaryKey(),
    /** What goes in `client_id`. Unguessable, because it travels through a browser we do not control. */
    clientId: text("client_id").notNull().unique(),
    /** What the client called itself. Untrusted text: it is shown on the consent screen and never matched on. */
    clientName: text("client_name").notNull().default(""),
    redirectUris: jsonb("redirect_uris").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index("public_mcp_clients_created_idx").on(t.createdAt)],
);

/**
 * One authorization in flight: what the client asked for, what the browser was shown, and — once somebody has
 * pressed a button — the single-use code that was minted for it.
 *
 * `code_challenge` is `not null` and there is no companion method column, which is the schema saying the only
 * thing this server accepts is S256. A nullable challenge would be a column the token endpoint had to decide
 * what to do with, and "nothing, let it through" is exactly how PKCE stops being mandatory.
 *
 * `consent_nonce_hash` is the one-time value the rendered page carried, hashed like every other value that
 * travels. It is what makes an approval a decision taken on a page the person was looking at.
 */
export const publicMcpRequests = flywheel.table(
  "public_mcp_requests",
  {
    id: uuid("id").primaryKey(),
    /** What goes in the consent page's URL, so the browser never carries the row's own id. */
    publicId: text("public_id").notNull().unique(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => publicMcpClients.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    resource: text("resource").notNull().default(""),
    state: text("state").notNull().default(""),
    /** What the client asked for. A consent may narrow this and can never widen it. */
    requestedScopes: jsonb("requested_scopes").$type<string[]>().notNull().default([]),
    /** The PKCE challenge as sent. It is already the hash of the client's secret, so it is stored as it arrived. */
    codeChallenge: text("code_challenge").notNull(),
    consentNonceHash: text("consent_nonce_hash").notNull(),
    /** Set once a person has decided. A row with a decision and no grant is a denial, and is kept as one. */
    decidedAt: tz("decided_at"),
    grantId: uuid("grant_id"),
    /** sha256 of the authorization code, and null again the moment it is exchanged. */
    codeHash: text("code_hash"),
    consumedAt: tz("consumed_at"),
    expiresAt: tz("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("public_mcp_requests_code_hash_uq").on(t.codeHash), index("public_mcp_requests_expiry_idx").on(t.expiresAt)],
);

/**
 * The consent, which is the durable record of a person lending their own authority to a piece of software.
 *
 * `user_id` is the subject. Not nullable, not a role, and not a set of permissions: everything a call through
 * this grant may do is decided by asking the operator surface what that user may do, so a permission column
 * here would be a second rulebook with nothing to keep it in step with the first.
 *
 * `consent_shown` is the list of sentences the person actually read, stored verbatim. The scopes alone would not
 * survive an audit: if a scope is ever reworded, the record of what somebody agreed to must still say what they
 * were shown, not what that scope means today.
 */
export const publicMcpGrants = flywheel.table(
  "public_mcp_grants",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => publicMcpClients.id, { onDelete: "cascade" }),
    resource: text("resource").notNull().default(""),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    consentShown: jsonb("consent_shown").$type<string[]>().notNull().default([]),
    lastUsedAt: tz("last_used_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("public_mcp_grants_company_user_idx").on(t.companyId, t.userId), index("public_mcp_grants_client_idx").on(t.clientId)],
);

/**
 * An access or refresh token, stored the way `agent_api_keys` and `tool_mcp_gateway_tokens` store one: the
 * sha256 of the plaintext and nothing else. There is no prefix column here, unlike those two, because nothing
 * lists these to a person — a grant is what an operator revokes, so a prefix would be a field with no reader.
 *
 * `used_at` on a refresh token is the replay detector: a refresh is single-use, so a second presentation of one
 * already spent means the value leaked, and the answer to that is to revoke the whole grant.
 */
export const publicMcpTokens = flywheel.table(
  "public_mcp_tokens",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => publicMcpGrants.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: tz("expires_at"),
    usedAt: tz("used_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [check("public_mcp_tokens_kind", sql`${t.kind} in ('access', 'refresh')`), index("public_mcp_tokens_grant_idx").on(t.grantId, t.kind)],
);

/** Which company a person lands on, and anything else that is a preference rather than a permission. */
export const userCompanyPreferences = flywheel.table("user_company_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  lastCompanyId: uuid("last_company_id").references(() => companies.id, { onDelete: "set null" }),
  preferences: jsonb("preferences").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: updatedAt(),
});

/** Collapsed sections, pinned items: per person, per company, and of no interest to anything but the sidebar. */
export const userSidebarPreferences = flywheel.table(
  "user_sidebar_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    companyId: companyId(),
    preferences: jsonb("preferences").$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.companyId] })],
);


// ---- P6b W2: the instance itself ----

/**
 * One row, for the whole instance.
 *
 * `singleton_key` exists so the database enforces that: a unique index on a column that is always `"default"`
 * is the shortest way to make "there is exactly one of these" a schema fact rather than a convention somebody
 * remembers. Without it the second row is created by a race nobody sees and read back by whichever query
 * happens to sort first.
 *
 * `general` and `experimental` are separate columns rather than one blob because they are governed
 * differently: general settings are decisions about how the instance runs and are expected to persist;
 * experimental flags are a list that churns, and a flag removed from the product should stop being read
 * without migrating anybody's settings. Both are stored loosely and normalised on read against a declared
 * shape, so an unknown key is carried rather than rejected and a missing one takes its default.
 */
export const instanceSettings = flywheel.table(
  "instance_settings",
  {
    id: uuid("id").primaryKey(),
    singletonKey: text("singleton_key").notNull().default("default"),
    general: jsonb("general").$type<Record<string, unknown>>().notNull().default({}),
    experimental: jsonb("experimental").$type<Record<string, unknown>>().notNull().default({}),
    defaultEnvironmentId: uuid("default_environment_id").references(() => environments.id, { onDelete: "set null" }),
    /**
     * When set, the instance is draining: running work finishes and nothing new is admitted. A timestamp
     * rather than a boolean, because "since when" is the question an operator asks of a drain that is taking
     * longer than they expected.
     */
    drainingSince: tz("draining_since"),
    drainReason: text("drain_reason"),
    /**
     * The version whose news the person has seen. The server sets it on boot when it is empty, so a new install
     * shows no banner. When the running version is newer, the Home page shows what changed until the person closes it.
     */
    acknowledgedVersion: text("acknowledged_version"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("instance_settings_singleton_uq").on(t.singletonKey)],
);

/**
 * A database backup, as a record of one having been taken.
 *
 * The row holds a path and a size, never the dump. `error_code` rather than an error message: a failure here
 * is reported to an operator through the message catalogue like every other failure, and a pg_dump stderr
 * line can contain a connection string.
 */
export const instanceDatabaseBackups = flywheel.table(
  "instance_database_backups",
  {
    id: uuid("id").primaryKey(),
    path: text("path").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    status: backupStatus("status").notNull().default("running"),
    errorCode: text("error_code"),
    startedAt: createdAt(),
    finishedAt: tz("finished_at"),
    startedByUserId: uuid("started_by_user_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("instance_database_backups_started_idx").on(t.startedAt)],
);


// ---- P6b W3: inbox views, announcements, and what somebody is following ----

/**
 * A task this person has put out of their inbox for good, rather than until something happens.
 *
 * Distinct from `task_inbox_dismissals`, which is "not now": a dismissal lifts the moment the task changes,
 * and an archive does not. The two have to be separate rows, not one with a flag, because a task can be
 * archived and then dismissed again after being un-archived, and a single row would lose the first act.
 */
export const taskInboxArchives = flywheel.table(
  "task_inbox_archives",
  {
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    archivedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_inbox_archives_company_user_idx").on(t.companyId, t.userId)],
);

/**
 * Which agents may put something in this person's inbox.
 *
 * `open` is everybody, `allowlist` is only the named ones, `muted` is none. The third is not "turn the inbox
 * off": tasks the person is assigned still arrive. It governs what *an agent* can push at them, which is the
 * thing that becomes unbearable first in a company with twenty agents.
 */
export const userInboxAgentPolicies = flywheel.table(
  "user_inbox_agent_policies",
  {
    companyId: companyId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mode: inboxAgentMode("mode").notNull().default("open"),
    allowedAgentIds: jsonb("allowed_agent_ids").$type<string[]>().notNull().default([]),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId] })],
);

/**
 * Something the instance wants to tell everybody once: a release note, a planned restart.
 *
 * Instance-wide rather than per company, because the thing being announced is about the instance. A company
 * column would invite an announcement per company, which is a mailing list, which is not what this is.
 */
export const announcements = flywheel.table(
  "announcements",
  {
    id: uuid("id").primaryKey(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    /** `info` renders quietly; `warning` is for something the reader has to plan around. */
    tone: text("tone").notNull().default("info"),
    linkUrl: text("link_url"),
    publishedAt: tz("published_at"),
    expiresAt: tz("expires_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check("announcements_tone", sql`${t.tone} in ('info', 'warning')`),
    index("announcements_published_idx").on(t.publishedAt),
  ],
);

/** Read, and dismissed. One row per person per announcement; its absence is "not yet seen". */
export const announcementDismissals = flywheel.table(
  "announcement_dismissals",
  {
    announcementId: uuid("announcement_id")
      .notNull()
      .references(() => announcements.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dismissedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.userId] })],
);


// ---- P6b W4: labels, attachments, folders and the bytes behind them ----

/** A name and a colour, unique per company. The colour is a token name, not a hex value — see the check. */
export const labels = flywheel.table(
  "labels",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    name: text("name").notNull(),
    /**
     * One of the design system's own names rather than a hex value.
     *
     * A free-text colour is how a product ends up with forty near-identical greens, none of which survive a
     * theme change — and this product has a dark theme that a stored `#16a34a` would ignore.
     */
    color: text("color").notNull().default("neutral"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("labels_company_name_uq").on(t.companyId, sql`lower(${t.name})`),
    check("labels_color", sql`${t.color} in ('neutral', 'info', 'success', 'warning', 'danger', 'primary')`),
  ],
);

export const taskLabels = flywheel.table(
  "task_labels",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => labels.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.labelId] }), index("task_labels_label_idx").on(t.labelId)],
);

/**
 * The bytes: one row per stored file, whatever points at it.
 *
 * `sha256` is the content, and `object_key` is where it is. They are separate because two uploads of the
 * same file are one set of bytes and two assets — deduplicating them would mean deleting one attachment
 * silently emptied another.
 *
 * `provider` is where the bytes live (`local` today). Nothing here is ever served from a path a client
 * supplies: a request names an asset id, and the server resolves the key.
 */
export const assets = flywheel.table(
  "assets",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    provider: text("provider").notNull().default("local"),
    objectKey: text("object_key").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    inspection: jsonb("inspection").$type<ArtifactInspection>(),
    /** What the uploader called it. Rendered as a label, never used to build a path. */
    originalFilename: text("original_filename"),
    /** Standalone assets added to request mail use its recipient-scoped content URL. */
    requestThreadOnly: boolean("request_thread_only").notNull().default(false),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("assets_company_object_key_uq").on(t.companyId, t.objectKey),
    index("assets_company_created_idx").on(t.companyId, t.createdAt),
    actorPair("assets_created_by_pair", t.createdByKind, t.createdById),
  ],
);

/** An asset shown on a task, optionally under one comment. One asset belongs to one attachment. */
export const taskAttachments = flywheel.table(
  "task_attachments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" })
      .unique(),
    commentId: uuid("comment_id").references(() => taskComments.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("task_attachments_task_idx").on(t.companyId, t.taskId)],
);

/**
 * A document that the maker of a task attached to it. The prompt of the task marks it in its list of documents.
 * `position` keeps the order of the maker. `added_by` is the agent or the person that attached it. It is null when a
 * routine did.
 */
export const taskAttachedDocuments = flywheel.table(
  "task_attached_documents",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    addedByKind: actorKind("added_by_kind"),
    addedById: uuid("added_by_id"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.documentId] }), index("task_attached_documents_document_idx").on(t.documentId), actorPair("task_attached_documents_added_by_pair", t.addedByKind, t.addedById)],
);

/**
 * A place to put things, per company, nested.
 *
 * `parent_id` restricts rather than cascades on delete: deleting a folder that still holds folders should
 * fail loudly, not take an unknown amount of somebody's filing with it. The service empties first.
 *
 * `system_key` marks the ones the product makes and nobody may delete — "My tasks" and the like.
 */
export const folders = flywheel.table(
  "folders",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    kind: folderKind("kind").notNull(),
    parentId: uuid("parent_id").references((): AnyPgColumn => folders.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    systemKey: text("system_key"),
    position: integer("position").notNull().default(0),
    /** Whose folder it is, when it is somebody's rather than the company's. */
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("folders_company_kind_slug_uq").on(t.companyId, t.kind, t.slug),
    index("folders_company_kind_position_idx").on(t.companyId, t.kind, t.position),
  ],
);

/** What is in a folder. A thing can be in one folder per kind, which is what the primary key says. */
export const folderItems = flywheel.table(
  "folder_items",
  {
    folderId: uuid("folder_id")
      .notNull()
      .references(() => folders.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.folderId, t.itemId] }), index("folder_items_item_idx").on(t.itemId)],
);


// ---- P6b W5: what agents did, as an auditor reads it ----

/**
 * One row per action an agent took through the agent API, allowed or refused.
 *
 * Recorded in one middleware rather than at each of the thirty call sites that enforce a claim, which is why
 * the row names a route rather than a claim: the route is what an auditor reads, and a middleware that sees
 * every request cannot be forgotten by the next route somebody adds.
 *
 * `tool_access_audit_events` is the sibling of this and answers a different question — which *tool* a call
 * reached. This answers which of the product's own actions an agent took: created a task, reassigned one,
 * asked for an approval, released a lock.
 *
 * `result` is kept for refusals too. An agent repeatedly trying something it is not allowed to do is the
 * most interesting thing in this table, and a log of only the successes would not show it.
 */
export const agentActionAudit = flywheel.table(
  "agent_action_audit",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    /** `POST /agents/me/tasks`, with the ids replaced by their names: the shape, not the instance. */
    action: text("action").notNull(),
    /** The HTTP status the action got. 2xx is allowed; 403 is the interesting one. */
    status: integer("status").notNull(),
    /** `allowed` or the error code the refusal carried, so a reader does not have to interpret a number. */
    result: text("result").notNull(),
    runId: uuid("run_id"),
    taskId: uuid("task_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("agent_action_audit_company_created_idx").on(t.companyId, t.createdAt),
    index("agent_action_audit_agent_idx").on(t.agentId, t.createdAt),
  ],
);


/**
 * A note somebody wrote on the company's own feed.
 *
 * Its own table, and worth saying why rather than reusing one: `task_activity` requires a task, and a note
 * about the company is not about a task; `agent_action_audit` requires an agent, and the author here is a
 * person. Writing a person's id into a column that references `agents` would be a foreign-key violation at
 * best and a lie in the data at worst.
 */
export const companyNotes = flywheel.table(
  "company_notes",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("company_notes_company_created_idx").on(t.companyId, t.createdAt)],
);

/**
 * A person changed what an agent may do. One row per change, so the audit says who turned it and when.
 *
 * `permission` names the switch: `can_assign_tasks` today. `allowed` is the value after the change.
 */
export const agentPermissionChanges = flywheel.table(
  "agent_permission_changes",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    changedByUserId: uuid("changed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    permission: text("permission").notNull(),
    allowed: boolean("allowed").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("agent_permission_changes_company_created_idx").on(t.companyId, t.createdAt)],
);


// ---- P6b W6: what the agents actually produced ----

/**
 * One thing an agent made, as the gallery shows it.
 *
 * A row of its own rather than a view over `assets`, because not every artifact is an uploaded file: a
 * written report is a `document`, and a short answer is `text` with no bytes anywhere. The three cases are
 * the three nullable columns, exactly one of which is set — which the check below states rather than trusts.
 *
 * `produced_by_run_id` is the point of the table. An artifact is evidence that a run did something, and the
 * gallery's whole value is being able to look at the output and get to the run that made it.
 */
export const artifacts = flywheel.table(
  "artifacts",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    kind: artifactKind("kind").notNull(),
    title: text("title").notNull(),
    /** Set for `image`, `video` and `file`: the bytes. */
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "cascade" }),
    /** Set for `document`: a keyed document with revisions. */
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "cascade" }),
    /** Set for `text`: the artifact *is* the text, and there is nothing else to point at. */
    body: text("body"),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    deliveryRevisionId: uuid("delivery_revision_id").references((): AnyPgColumn => documentRevisions.id),
    producedByRunId: uuid("produced_by_run_id").references(() => runs.id, { onDelete: "set null" }),
    producedByAgentId: uuid("produced_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    /** The work product this artifact belongs to. Null for an artifact of no work product. */
    workProductId: uuid("work_product_id").references((): AnyPgColumn => workProducts.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("artifacts_delivery_revision_idx").on(t.workProductId, t.deliveryRevisionId).where(sql`${t.deliveryRevisionId} is not null`),
    index("artifacts_company_created_idx").on(t.companyId, t.createdAt),
    index("artifacts_task_idx").on(t.companyId, t.taskId),
    /**
     * Exactly one of the three, and the right one for the kind. A row with both an asset and a body is a row
     * two parts of the product would render differently, which is the kind of thing that is discovered by a
     * user seeing the wrong thing rather than by a test.
     */
    check(
      "artifacts_one_source",
      sql`(case when ${t.assetId} is not null then 1 else 0 end + case when ${t.documentId} is not null then 1 else 0 end + case when ${t.body} is not null then 1 else 0 end) = 1`,
    ),
    check("artifacts_kind_source", sql`(${t.kind} = 'document') = (${t.documentId} is not null) and (${t.kind} = 'text') = (${t.body} is not null)`),
  ],
);


// ---- P6b W8: a watched set of work, and what is written about it ----

/**
 * A card that watches some work and says what changed.
 *
 * `query` is a structured filter over tasks — statuses, an assignee, labels — and it is what makes
 * the card work with no model at all. `interest_prompt` holds an English prompt to compile into the same shape.
 * It is advisory until there is something to compile it
 * with (see D5 in the plan: a surface that needs a model degrades to the part that does not).
 *
 * `fingerprint` is how "what changed" is answered without storing a copy of every task: a digest per watched
 * task of the fields a reader would notice. Comparing digests finds the changes; storing the tasks would
 * make this table grow with the board.
 */
export const statusCards = flywheel.table(
  "status_cards",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    title: text("title").notNull(),
    interestPrompt: text("interest_prompt").notNull().default(""),
    query: jsonb("query").$type<Record<string, unknown>>().notNull().default({}),
    state: statusCardState("state").notNull().default("active"),
    /** The digest per watched task at the last refresh. Absent until the card has been refreshed once. */
    fingerprint: jsonb("fingerprint").$type<Record<string, string>>(),
    fingerprintAt: tz("fingerprint_at"),
    /** The written summary, when there is a model to write one. Null is a card that still works. */
    summary: text("summary"),
    summaryAt: tz("summary_at"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    archivedAt: tz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("status_cards_company_archived_idx").on(t.companyId, t.archivedAt), actorPair("status_cards_created_by_pair", t.createdByKind, t.createdById)],
);

/**
 * One change the card noticed: a task that joined the watched set, left it, or moved within it.
 *
 * Rows rather than a count, because "three things changed" is not an answer anybody can act on and "ACME-12
 * moved to review" is. Kept after the summary is written, so the card can show what the summary was about.
 */
export const statusCardUpdates = flywheel.table(
  "status_card_updates",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    cardId: uuid("card_id")
      .notNull()
      .references(() => statusCards.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    taskIdentifier: text("task_identifier"),
    /** `joined`, `left`, or `changed`. Text with a check rather than an enum: three values that may grow. */
    changeKind: text("change_kind").notNull(),
    detail: text("detail").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    index("status_card_updates_card_idx").on(t.cardId, t.createdAt),
    check("status_card_updates_kind", sql`${t.changeKind} in ('joined', 'left', 'changed')`),
  ],
);

/**
 * A written summary that belongs to a thing rather than to a card: the company or an agent.
 *
 * Keyed by scope and slot so one subject can carry several — "what happened this week" and "what is at risk"
 * are different slots on the same subject. Revisions are kept because a summary that silently replaces
 * itself gives a reader no way to see what changed since they last looked.
 */
export const summarySlots = flywheel.table(
  "summary_slots",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    scopeKind: summaryScopeKind("scope_kind").notNull(),
    /** Null for the company scope, which has no id of its own beyond the company. */
    scopeId: uuid("scope_id"),
    slotKey: text("slot_key").notNull(),
    body: text("body").notNull().default(""),
    revision: integer("revision").notNull().default(1),
    generatedAt: tz("generated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("summary_slots_scope_uq").on(t.companyId, t.scopeKind, sql`coalesce(${t.scopeId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.slotKey)],
);

/** Every version of a slot's text, so a reader can see what changed since they last looked. */
export const summarySlotRevisions = flywheel.table(
  "summary_slot_revisions",
  {
    id: uuid("id").primaryKey(),
    slotId: uuid("slot_id")
      .notNull()
      .references(() => summarySlots.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // A unique index rather than a composite primary key: the row already has an `id`, and a table cannot
    // have two primary keys — which is what the first version of this tried, and what Postgres refused.
    uniqueIndex("summary_slot_revisions_slot_revision_uq").on(t.slotId, t.revision),
    index("summary_slot_revisions_slot_idx").on(t.slotId, t.createdAt),
  ],
);


// ---- P6b W13: plugins — a product inside the product, kept at arm's length ----

/**
 * A plugin installed on this instance.
 *
 * The manifest is stored as read at install, so the host decides everything from a row rather than from a
 * file somebody may have edited since. `pluginDir` is where the files live under the instance directory;
 * `schemaName` is the Postgres schema that is the plugin's whole database, derived from the id and fixed for
 * the life of the plugin so an upgrade keeps its tables.
 */
export const plugins = flywheel.table(
  "plugins",
  {
    id: uuid("id").primaryKey(),
    /** `vendor.name`, from the manifest. One install per id per instance. */
    pluginKey: text("plugin_key").notNull().unique(),
    version: text("version").notNull(),
    manifest: jsonb("manifest").$type<Record<string, unknown>>().notNull(),
    status: pluginStatus("status").notNull().default("installed"),
    pluginDir: text("plugin_dir").notNull(),
    schemaName: text("schema_name").notNull().unique(),
    /** Why it is in `error`, in the hook's own words. Null otherwise. */
    lastError: text("last_error"),
    installedByUserId: uuid("installed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("plugins_status_idx").on(t.status)],
);

/**
 * Config values the operator set, instance-wide or per company.
 *
 * A field the manifest marks `secret` is stored here as the **vault key** the value lives under, never the
 * value. A listing returns that key and nothing more, and the worker reads the value through the vault at
 * the moment it needs it.
 */
export const pluginConfig = flywheel.table(
  "plugin_config",
  {
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    /** Null is the instance-wide value. */
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").$type<unknown>(),
    /** Set on a secret field: the vault key the value is under, in that company's vault. */
    secretKey: text("secret_key"),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("plugin_config_scope_key_uq").on(t.pluginId, sql`coalesce(${t.companyId}, '00000000-0000-0000-0000-000000000000')`, t.key),
    /** A value or a vault key, never both: a secret with a plain value beside it is a secret that leaked. */
    check("plugin_config_one_of", sql`(${t.value} is null) or (${t.secretKey} is null)`),
  ],
);

/** Which companies have the plugin on. Enabling is per company; installing is per instance. */
export const pluginCompanySettings = flywheel.table(
  "plugin_company_settings",
  {
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.pluginId, t.companyId] })],
);

/** Small durable key-value state a worker keeps, scoped to a company or the instance. */
export const pluginState = flywheel.table(
  "plugin_state",
  {
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").$type<unknown>().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("plugin_state_scope_key_uq").on(t.pluginId, sql`coalesce(${t.companyId}, '00000000-0000-0000-0000-000000000000')`, t.key)],
);

/** Which of the plugin's own migrations have been applied in its schema, in order. */
export const pluginMigrations = flywheel.table(
  "plugin_migrations",
  {
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    appliedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.pluginId, t.key] })],
);

/** One run of a plugin job, whether scheduled or pressed. Written on start and finished in place. */
export const pluginJobRuns = flywheel.table(
  "plugin_job_runs",
  {
    id: uuid("id").primaryKey(),
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    jobKey: text("job_key").notNull(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    status: pluginJobRunStatus("status").notNull().default("queued"),
    triggeredBy: text("triggered_by").notNull().default("schedule"),
    result: jsonb("result").$type<unknown>(),
    error: text("error"),
    startedAt: tz("started_at"),
    finishedAt: tz("finished_at"),
    createdAt: createdAt(),
  },
  (t) => [index("plugin_job_runs_job_idx").on(t.pluginId, t.jobKey, t.createdAt)],
);

/** When each scheduled job is next due. Kept beside the runs so the sweep selects by index. */
export const pluginJobSchedules = flywheel.table(
  "plugin_job_schedules",
  {
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    jobKey: text("job_key").notNull(),
    nextDueAt: tz("next_due_at"),
    lastRunAt: tz("last_run_at"),
  },
  (t) => [primaryKey({ columns: [t.pluginId, t.jobKey] }), index("plugin_job_schedules_due_idx").on(t.nextDueAt)],
);

/**
 * The plugin's log, as the worker wrote it.
 *
 * Capped per plugin by a retention sweep, because a plugin that logs every tick would otherwise own the
 * disk. A line is a line: the host never parses it for instructions.
 */
export const pluginLogs = flywheel.table(
  "plugin_logs",
  {
    id: uuid("id").primaryKey(),
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    companyId: uuid("company_id"),
    level: pluginLogLevel("level").notNull(),
    message: text("message").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("plugin_logs_plugin_idx").on(t.pluginId, t.createdAt)],
);

/**
 * One webhook delivery, with how it went.
 *
 * Recorded before the worker sees it and finished in place. There is no retry column, on purpose: a delivery
 * the worker rejected is rejected, and the sender retries on its own terms or not at all. A host that retried
 * into a worker that keeps failing would be the loop the rule forbids.
 */
export const pluginWebhookDeliveries = flywheel.table(
  "plugin_webhook_deliveries",
  {
    id: uuid("id").primaryKey(),
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    endpointKey: text("endpoint_key").notNull(),
    companyId: uuid("company_id"),
    status: pluginDeliveryStatus("status").notNull().default("received"),
    /** Which signature header was present, never its value. */
    signatureHeaderPresent: boolean("signature_header_present").notNull().default(false),
    bodyBytes: integer("body_bytes").notNull().default(0),
    responseStatus: integer("response_status"),
    error: text("error"),
    createdAt: createdAt(),
    finishedAt: tz("finished_at"),
  },
  (t) => [index("plugin_webhook_deliveries_idx").on(t.pluginId, t.endpointKey, t.createdAt)],
);

/** A thing the plugin made in a company, so uninstall can list it and the operator can decide what happens to it. */
export const pluginManagedResources = flywheel.table(
  "plugin_managed_resources",
  {
    id: uuid("id").primaryKey(),
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    resourceKey: text("resource_key").notNull(),
    /** The row it points at. Not a foreign key, because the kind varies; checked by the service on read. */
    resourceId: uuid("resource_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("plugin_managed_resources_uq").on(t.pluginId, t.companyId, t.kind, t.resourceKey), index("plugin_managed_resources_resource_idx").on(t.resourceId)],
);

/**
 * What each lifecycle hook said, kept.
 *
 * A failed hook is the reason a plugin is in `error`, and the sentence here is what the manager shows. A
 * succeeded one is kept too, because "when was this last enabled, and did the hook run" is a question an
 * operator asks when something is odd.
 */
export const pluginLifecycleAcknowledgments = flywheel.table(
  "plugin_lifecycle_acknowledgments",
  {
    id: uuid("id").primaryKey(),
    pluginId: uuid("plugin_id")
      .notNull()
      .references(() => plugins.id, { onDelete: "cascade" }),
    event: pluginLifecycleEvent("event").notNull(),
    companyId: uuid("company_id"),
    ok: boolean("ok").notNull(),
    error: text("error"),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("plugin_lifecycle_ack_idx").on(t.pluginId, t.createdAt)],
);

// ---- P6b W12: skills — the company's operating doctrine, as files an agent reads ----

/**
 * A skill: a named set of instructions an agent is given.
 *
 * The inventory calls this load-bearing rather than cosmetic, and it is right: the company's operating
 * doctrine lives here — how work is delegated, how a review is done, what the channel rules are — and an
 * agent without it does not know how the business works. A skill is a directory with a `SKILL.md` at its
 * root whose frontmatter names and describes it, plus whatever other files it needs; the body of `SKILL.md`
 * is what reaches the prompt.
 *
 * `slug` is the name in the frontmatter and the address in the URL. A team owns its skills, and a slug is unique in
 * the team. A skill with no team is an organization skill. Its slug is unique among the organization skills.
 */
export const skills = flywheel.table(
  "skills",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    /** The team that owns the skill. A team delete deletes its skills. Null is an organization skill. */
    teamId: uuid("team_id").references((): AnyPgColumn => teams.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    origin: skillOrigin("origin").notNull().default("authored"),
    /** The catalog entry or the source path it came from, so an update can find it again. Null when authored here. */
    originRef: text("origin_ref"),
    sourceId: uuid("source_id").references((): AnyPgColumn => skillSources.id, { onDelete: "set null" }),
    /** Where the skill's files are kept. The current version's files are what the prompt reads. */
    currentVersionId: uuid("current_version_id").references((): AnyPgColumn => skillVersions.id, { onDelete: "set null" }),
    /** The frontmatter's own fields, kept so a search over tags needs no parse. */
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    license: text("license"),
    /** Off keeps the skill without giving it to anybody; on is the default and a skill with no agents does nothing either way. */
    enabled: boolean("enabled").notNull().default(true),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("skills_team_slug_uq").on(t.teamId, t.slug),
    uniqueIndex("skills_company_slug_no_team_uq").on(t.companyId, t.slug).where(sql`${t.teamId} is null`),
    index("skills_company_team_idx").on(t.companyId, t.teamId),
    index("skills_company_origin_idx").on(t.companyId, t.origin),
    actorPair("skills_created_by_pair", t.createdByKind, t.createdById),
  ],
);

/**
 * One version of a skill: a frozen set of files.
 *
 * Every edit makes a version rather than rewriting the current one, for the same reason documents keep
 * revisions: an agent that was given the skill last week should be able to show what it read, and a change
 * that broke something should be one click from undone.
 */
export interface SkillCatalogBase {
  version: string | null;
  digest: string;
  files: { path: string; body: string }[];
}

export const skillVersions = flywheel.table(
  "skill_versions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    /** The frontmatter's `version` field, when the author set one. The number above is ours and always moves. */
    declaredVersion: text("declared_version"),
    catalogBase: jsonb("catalog_base").$type<SkillCatalogBase>(),
    summary: text("summary"),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    /** PRD 4.11: the hypothesis, goal or test the change names as its reason. Null for a change that names none. */
    reasonHypothesisId: uuid("reason_hypothesis_id").references((): AnyPgColumn => hypotheses.id, { onDelete: "set null" }),
    reasonGoalId: uuid("reason_goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    reasonExperimentId: uuid("reason_experiment_id").references((): AnyPgColumn => experiments.id, { onDelete: "set null" }),
    /** The task of the run in which an agent wrote the version. Null for a version that a person or the product wrote. */
    taskId: uuid("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [unique("skill_versions_skill_number_unique").on(t.skillId, t.versionNumber), check("skill_versions_number_positive", sql`${t.versionNumber} >= 1`), actorPair("skill_versions_author_pair", t.authorKind, t.authorId)],
);

/** Only one release at a time waits for a scoped copy. Its incoming files survive later deployments. */
export const skillCatalogReviews = flywheel.table("skill_catalog_reviews", {
  skillId: uuid("skill_id").primaryKey().references(() => skills.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  incoming: jsonb("incoming").$type<SkillCatalogBase>().notNull(),
});

/**
 * A file in a version. `path` is relative to the skill root and `SKILL.md` must be one of them.
 *
 * Stored as text, not as assets: skills are prose and small scripts that a person edits in the studio and an
 * agent reads in its prompt, and a blob store between those two would be a round trip that buys nothing.
 */
export const skillFiles = flywheel.table(
  "skill_files",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => skillVersions.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("skill_files_version_path_unique").on(t.versionId, t.path), check("skill_files_path_relative", sql`${t.path} !~ '^/' and ${t.path} !~ '(^|/)\.\.(/|$)'`)],
);

/**
 * Which agents a skill is given to.
 *
 * This is the "Enabled for 25 agents" on the card, and it is the join that puts a skill into a prompt: at
 * run time the executor reads the enabled skills of the running agent and renders their `SKILL.md` bodies.
 */
export const agentSkills = flywheel.table(
  "agent_skills",
  {
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.skillId] }), index("agent_skills_skill_idx").on(t.skillId)],
);

/** One star per person per skill: what "Most useful" sorts by. */
export const skillStars = flywheel.table(
  "skill_stars",
  {
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.skillId, t.userId] })],
);

export const skillComments = flywheel.table(
  "skill_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    createdAt: createdAt(),
  },
  (t) => [index("skill_comments_skill_idx").on(t.skillId, t.createdAt), actorPair("skill_comments_author_pair", t.authorKind, t.authorId)],
);

/**
 * A git repository skills are pulled from.
 *
 * The credential is a **vault key**, never a value: the secret lives in the company's vault like every other
 * one, and a source row holds the name of the key it reads. Clone and fetch shell out to `git` with an
 * argument array, into a directory under the instance data dir, and the credential reaches `git` through a
 * short-lived askpass helper so it is never on a command line or in a log.
 */
export const skillSources = flywheel.table(
  "skill_sources",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    name: text("name").notNull(),
    remoteUrl: text("remote_url").notNull(),
    branch: text("branch").notNull().default("main"),
    /** A path inside the repository where the skills live. Empty is the root. */
    subpath: text("subpath").notNull().default(""),
    credentialKey: text("credential_key"),
    lastRefreshedAt: tz("last_refreshed_at"),
    lastCommit: text("last_commit"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("skill_sources_company_idx").on(t.companyId)],
);

/**
 * A saved input for trying a skill, and the record of each try.
 *
 * A test run hands the skill plus the input to the company's harness in a one-off run that writes no task.
 * It is the studio's "does this do what I meant" button, and the run row is what the studio shows back.
 */
export const skillTestInputs = flywheel.table(
  "skill_test_inputs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    prompt: text("prompt").notNull(),
    /** What a good answer should contain, checked as substrings. Empty means "just show me". */
    expects: jsonb("expects").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("skill_test_inputs_skill_idx").on(t.skillId)],
);

export const skillTestRuns = flywheel.table(
  "skill_test_runs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").references(() => skillVersions.id, { onDelete: "set null" }),
    inputId: uuid("input_id").references(() => skillTestInputs.id, { onDelete: "set null" }),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    status: skillTestStatus("status").notNull().default("queued"),
    /**
     * The task the test runs on, and the harness run that does the work.
     *
     * A test run is a real task on the agent with the skill forced in: the same wake, the same executor,
     * the same finaliser as any other work, because a test that ran through a different path would prove
     * only that the different path works. The task is deleted when the test run is.
     */
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    runId: uuid("run_id"),
    output: text("output"),
    /** Which of the expected substrings the output contained. */
    checks: jsonb("checks").$type<{ expected: string; found: boolean }[]>().notNull().default([]),
    error: text("error"),
    startedAt: tz("started_at"),
    finishedAt: tz("finished_at"),
    createdAt: createdAt(),
  },
  (t) => [index("skill_test_runs_skill_idx").on(t.skillId, t.createdAt)],
);

/**
 * The company's rule about which skills an agent may be given.
 *
 * A list of allowed origins and an optional allowlist of slugs. An empty
 * policy allows everything, which is the default — the policy exists for the company that wants to say
 * "only what we wrote ourselves" and must not be a step for the one that does not.
 */
export const skillPolicies = flywheel.table("skill_policies", {
  companyId: uuid("company_id")
    .primaryKey()
    .references(() => companies.id, { onDelete: "cascade" }),
  allowedOrigins: jsonb("allowed_origins").$type<string[]>().notNull().default(["authored", "catalog", "source"]),
  /** Null allows any slug; a list allows only those. */
  allowedSlugs: jsonb("allowed_slugs").$type<string[] | null>(),
  updatedAt: updatedAt(),
});

// ---- P6b W11: pipelines, the stages a function's tasks move through ----

/**
 * A pipeline: a named sequence of stages that work moves through.
 *
 * Addressed by a key rather than an id, for the same reason a decision queue is — `/pipelines/support` is a
 * URL people paste to each other, and a uuid in that sentence is unusable.
 *
 * `intakeForm` is a set of fields. No task reads it since Task 3.19. Stored as a definition rather than as
 * columns because every pipeline wants different ones, and a column per field would mean a migration per
 * pipeline somebody invents.
 */
export const pipelines = flywheel.table(
  "pipelines",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    enabled: boolean("enabled").notNull().default(true),
    /**
     * P2: the business function whose steps these are. Null for a pipeline somebody drew by hand.
     *
     * A function names its own stages, so the stages belong to the function and not to the preset it came from.
     * The pipeline is where they already live, so the function points at one rather than growing a second table.
     */
    businessFunctionId: uuid("business_function_id").references((): AnyPgColumn => businessFunctions.id, { onDelete: "set null" }),
    /** `[{ key, label, kind: "text" | "number" | "choice", required, options }]`. Empty is a pipeline with no intake form. */
    intakeForm: jsonb("intake_form").$type<Record<string, unknown>[]>().notNull().default([]),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("pipelines_company_key_uq").on(t.companyId, t.key), actorPair("pipelines_created_by_pair", t.createdByKind, t.createdById)],
);

/**
 * One stage of a pipeline.
 *
 * `ownerAgentId` is who works this stage. A task moved to the stage is assigned to that agent.
 *
 * `isTerminal` marks a stage a task can finish in. A pipeline with no terminal stage is one nothing ever
 * leaves, so the service refuses to let the last one be deleted.
 */
export const pipelineStages = flywheel.table(
  "pipeline_stages",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    pipelineId: uuid("pipeline_id")
      .notNull()
      .references(() => pipelines.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    review: jsonb("review").$type<StageReview>(),
    /** The installed catalog step and its last accepted overview. A stage created by the lead has no base. */
    catalogOverview: jsonb("catalog_overview").$type<{
      solutionKey: string;
      stepKey: string;
      variables: Record<string, string>;
      body: string;
      revision?: number;
      review?: { taskId: string; incoming: string; local: string; revision?: number };
    }>(),
    position: integer("position").notNull().default(0),
    ownerAgentId: uuid("owner_agent_id").references(() => agents.id, { onDelete: "set null" }),
    isTerminal: boolean("is_terminal").notNull().default(false),
    /** A task that has sat here longer than this needs somebody. Null is a stage with no expectation. */
    slaMinutes: integer("sla_minutes"),
    /** The skill the tasks of this stage use: a skill of the pipeline's team or of the organization. Null: none. */
    skillId: uuid("skill_id").references((): AnyPgColumn => skills.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("pipeline_stages_pipeline_key_uq").on(t.pipelineId, t.key),
    index("pipeline_stages_pipeline_position_idx").on(t.pipelineId, t.position),
  ],
);

/**
 * Which stage may follow which.
 *
 * The whole point of a pipeline: a task moves along edges somebody drew, not anywhere at all. A transition
 * that is not a row here is refused, and the refusal names the stages rather than their ids — "Triage cannot
 * go straight to Done" is actionable and "no transition 4f3c… → 91ab…" is not.
 */
export const pipelineTransitions = flywheel.table(
  "pipeline_transitions",
  {
    companyId: companyId(),
    pipelineId: uuid("pipeline_id")
      .notNull()
      .references(() => pipelines.id, { onDelete: "cascade" }),
    fromStageId: uuid("from_stage_id")
      .notNull()
      .references(() => pipelineStages.id, { onDelete: "cascade" }),
    toStageId: uuid("to_stage_id")
      .notNull()
      .references(() => pipelineStages.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.fromStageId, t.toStageId] }),
    index("pipeline_transitions_pipeline_idx").on(t.pipelineId),
    /** A stage that follows itself is not a transition. The task has not moved. */
    check("pipeline_transitions_not_self", sql`${t.fromStageId} <> ${t.toStageId}`),
  ],
);

// ---- P6b W10: recurring work, and the clock or the webhook that starts it ----

/** The parts of a stage that keep a history. Each change to one of them writes a row in `stage_changes`. */
export type StageChangeField = "description" | "owner" | "skill";

/**
 * One change to the description, the owner or the skill of a stage, by a person or by the team lead.
 *
 * `earlierValue` and `newValue` hold the text of a description, the id of an owner agent or the id of a skill. Null
 * means the stage had none. `taskId` is the task of the run that made the change. `noteSourceId` is the note of the
 * person that the task is about. Both are null for a change that a person makes.
 */
export const stageChanges = flywheel.table(
  "stage_changes",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => pipelineStages.id, { onDelete: "cascade" }),
    field: text("field").$type<StageChangeField>().notNull(),
    earlierValue: text("earlier_value"),
    newValue: text("new_value"),
    actorKind: actorKind("actor_kind").notNull(),
    actorId: uuid("actor_id").notNull(),
    taskId: uuid("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    noteSourceId: text("note_source_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("stage_changes_stage_created_idx").on(t.stageId, t.createdAt),
    index("stage_changes_company_created_idx").on(t.companyId, t.createdAt),
    check("stage_changes_field_check", sql`${t.field} in ('description', 'owner', 'skill')`),
  ],
);

/**
 * A recurring piece of work, written once.
 *
 * The inventory's finding, and the one that reorders the roadmap: in the company that is actually in daily
 * use this is how most work starts — 28 routines, and the task list has a `Hide routine runs` filter because
 * their output otherwise fills it. A routine is not a scheduler entry with a script attached; it is a
 * standing instruction to an agent, and each firing *materialises a task* so the work has the same thread,
 * the same comments, the same approvals and the same audit trail as work anybody asked for by hand.
 *
 * `instructions` is what the agent is told; `taskTitle` is what the materialised task is called, with
 * `{date}` and `{time}` substituted so a month of runs does not read as one repeated line.
 */
export const routines = flywheel.table(
  "routines",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** What the agent is actually asked to do. The materialised task's description. */
    instructions: text("instructions").notNull().default(""),
    /** Substituted when a run materialises: `{date}`, `{time}`, `{name}`. */
    taskTitle: text("task_title").notNull(),
    /** Whose routine it is. Null is a routine nobody owns yet, which is a legitimate half-written state. */
    ownerRole: text("owner_role"),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    /**
     * The function this routine runs for, when a solution made it.
     *
     * It is what holds a routine back while the function is still setting up. A function waits on the person
     * for the two things only they can give, and a routine that fired anyway worked on a channel that did not
     * exist yet. Null for a routine somebody wrote by hand, which answers to nobody and runs on its clock.
     */
    businessFunctionId: uuid("business_function_id").references(() => businessFunctions.id, { onDelete: "set null" }),
    /** The documents that each task of the routine gets as attached, in the order of the list. A deleted document stays in the list, and a run leaves it out. */
    documentIds: uuid("document_ids").array().notNull().default(sql`'{}'::uuid[]`),
    priority: integer("priority").notNull().default(0),
    /**
     * Off is a first-class state, not a deletion.
     *
     * Every row carries this toggle, because the common act is "stop this for now" and a
     * routine somebody deleted to stop it is a routine they have to write again.
     */
    enabled: boolean("enabled").notNull().default(true),
    /**
     * Do not materialise a second task while the last one is still open.
     *
     * On by default. A daily routine whose task takes three days otherwise leaves three open copies of the
     * same work, and the operator has to work out which one anybody is doing.
     */
    skipWhenOpen: boolean("skip_when_open").notNull().default(true),
    /**
     * Task 8.1: the delivery policy. `on_overlap` replaces `skip_when_open` as the source of truth.
     *
     * The server writes `skip_when_open` in step with it, so a reader of the old column still reads the truth.
     */
    onOverlap: routineOnOverlap("on_overlap").notNull().default("skip"),
    onMissed: routineOnMissed("on_missed").notNull().default("skip"),
    /** Skip a firing when no task of the routine's function changed since its last task. */
    skipWhenQuiet: boolean("skip_when_quiet").notNull().default(false),
    /** Part 6, Task 6.2: why the routine was created after the install. Null for a routine the install wrote. */
    reason: text("reason"),
    /**
     * The key of a routine that the server keeps for every business function, such as "plan-the-schedule".
     *
     * Nobody can delete a kept routine. The person can turn it off. Null for every other routine.
     * The code makes sure that each function has at most one routine for each key.
     */
    keptKey: text("kept_key"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("routines_company_enabled_idx").on(t.companyId, t.enabled),
    index("routines_company_agent_idx").on(t.companyId, t.agentId),
    index("routines_function_kept_key_idx").on(t.businessFunctionId, t.keptKey),
    actorPair("routines_created_by_pair", t.createdByKind, t.createdById),
    check("routines_priority_range", sql`${t.priority} BETWEEN 0 AND 4`),
  ],
);

/**
 * Every version of the definition, so a change can be undone.
 *
 * The whole definition is snapshotted rather than a diff: a routine is small, and a restore has to be able to
 * put back exactly what was there without replaying a chain. Revision 1 is written by the same transaction
 * that creates the routine, so there is never a routine with no history.
 */
export const routineRevisions = flywheel.table(
  "routine_revisions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    routineId: uuid("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    definition: jsonb("definition").$type<Record<string, unknown>>().notNull(),
    summary: text("summary"),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    /** PRD 4.11: the hypothesis, goal or test the change names as its reason. Null for a change that names none. */
    reasonHypothesisId: uuid("reason_hypothesis_id").references((): AnyPgColumn => hypotheses.id, { onDelete: "set null" }),
    reasonGoalId: uuid("reason_goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    reasonExperimentId: uuid("reason_experiment_id").references((): AnyPgColumn => experiments.id, { onDelete: "set null" }),
    /** Audit provenance survives the deletion of the originating task. */
    taskId: uuid("task_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("routine_revisions_routine_number_unique").on(t.routineId, t.revisionNumber),
    check("routine_revisions_number_positive", sql`${t.revisionNumber} >= 1`),
    actorPair("routine_revisions_author_pair", t.authorKind, t.authorId),
  ],
);

/**
 * Plan 2026-11-24, Part B: the skills a routine gives to the run of its task. The run reads them with the agent's
 * own skills. A routine names a skill of its function's team or an organization skill.
 */
export const routineSkills = flywheel.table(
  "routine_skills",
  {
    routineId: uuid("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.routineId, t.skillId] }), index("routine_skills_skill_idx").on(t.skillId)],
);

/**
 * What starts a routine: a clock this instance keeps, or a request from outside it.
 *
 * `nextDueAt` is stored rather than computed on read, for two reasons. The sweep then selects the due rows by
 * index instead of evaluating every schedule every half minute; and a schedule that was edited takes effect
 * from the edit rather than from whenever the sweep next happened to look.
 *
 * A public trigger holds a `publicId` — the address in the URL — and the **hash** of its secret, never the
 * secret. Rotating writes a new hash, which is what makes the old one dead at once rather than at the next
 * cache expiry.
 */
export const routineTriggers = flywheel.table(
  "routine_triggers",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    routineId: uuid("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    kind: routineTriggerKind("kind").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** `{ kind: "interval", everyMinutes }` or `{ kind: "cron", expression, timeZone }`. Null on a public trigger. */
    schedule: jsonb("schedule").$type<Record<string, unknown>>(),
    nextDueAt: tz("next_due_at"),
    lastFiredAt: tz("last_fired_at"),
    /** The address in the public URL. Not a uuid: it is pasted into other people's systems and read aloud. */
    publicId: text("public_id"),
    secretHash: text("secret_hash"),
    secretRotatedAt: tz("secret_rotated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("routine_triggers_public_id_uq").on(t.publicId),
    index("routine_triggers_due_idx").on(t.enabled, t.nextDueAt),
    index("routine_triggers_routine_idx").on(t.routineId),
    /**
     * The two kinds are shaped differently and the database says so.
     *
     * A schedule trigger with a public id would be an address nothing serves; a public trigger with a
     * schedule would fire on a clock nobody set. Both are states the product has no reading for.
     */
    check("routine_triggers_schedule_shape", sql`(${t.kind} = 'schedule') = (${t.schedule} is not null)`),
    check("routine_triggers_public_shape", sql`(${t.kind} = 'public') = (${t.publicId} is not null and ${t.secretHash} is not null)`),
  ],
);

/**
 * One firing, whether or not it produced anything.
 *
 * A fire that did nothing is still a run, and is still written down: "it is off", "the last one is still
 * open" and "it fired at 09:00 and failed" are three different answers to *why is there no task today*, and
 * an empty table answers none of them. This is the row `View all runs` lists and the audit line links to.
 */
export const routineRuns = flywheel.table(
  "routine_runs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    routineId: uuid("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    triggerId: uuid("trigger_id").references(() => routineTriggers.id, { onDelete: "set null" }),
    trigger: routineRunTrigger("trigger").notNull(),
    outcome: routineRunOutcome("outcome").notNull(),
    /** The task it wrote, when it wrote one. */
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    /** One sentence: why it skipped, or why it could not. Empty on a plain materialisation. */
    detail: text("detail").notNull().default(""),
    startedByKind: actorKind("started_by_kind"),
    startedById: uuid("started_by_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("routine_runs_company_created_idx").on(t.companyId, t.createdAt),
    index("routine_runs_routine_created_idx").on(t.routineId, t.createdAt),
    actorPair("routine_runs_started_by_pair", t.startedByKind, t.startedById),
    /** A materialised run names its task, and a run that materialised nothing has none to name. */
    check("routine_runs_task_shape", sql`(${t.outcome} = 'materialised') = (${t.taskId} is not null)`),
  ],
);

/** A submitted review stays attributable when the interaction reopens for another revision. */
export const documentReviewSubmissions = flywheel.table("document_review_submissions", {
  id: uuid("id").primaryKey(),
  companyId: companyId(),
  interactionId: uuid("interaction_id").notNull().references(() => taskInteractions.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  threadId: uuid("thread_id"),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  originalRevisionId: uuid("original_revision_id").notNull().references(() => documentRevisions.id, { onDelete: "cascade" }),
  reviewerRevisionId: uuid("reviewer_revision_id").notNull().references(() => documentRevisions.id, { onDelete: "cascade" }),
  actorId: uuid("actor_id").notNull(),
  outcome: text("outcome").$type<"approve" | "request_revision" | "feedback">().notNull(),
  note: text("note"),
  fingerprint: text("fingerprint").notNull(),
  decision: jsonb("decision").$type<TaskInteraction>(),
  createdAt: createdAt(),
}, t => [index("document_review_history_idx").on(t.documentId, t.createdAt)]);

/**
 * A comment anchored to a passage of a document.
 *
 * Written here rather than only for routines because it is a property of documents. Routines are the
 * first owner in this product that needs them. A thread names the revision it was made against and quotes the passage, so it still reads correctly
 * after the document has moved on — the quote is what the reader sees, not an offset into text that changed.
 */
export const documentAnnotations = flywheel.table(
  "document_annotations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    /** The revision the passage was quoted from. Kept so a stale thread can say so rather than mislead. */
    revisionId: uuid("revision_id").references(() => documentRevisions.id, { onDelete: "set null" }),
    /** The passage itself, copied. An offset into a body that has since changed anchors nothing. */
    quote: text("quote").notNull(),
    reviewSubmissionId: uuid("review_submission_id").references(() => documentReviewSubmissions.id, { onDelete: "cascade" }),
    anchor: jsonb("anchor").$type<{ start: number; end: number; prefix: string; suffix: string; detached: boolean; source: "original" | "draft" }>(),
    resolvedAt: tz("resolved_at"),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("document_annotations_document_idx").on(t.documentId, t.createdAt),
    actorPair("document_annotations_created_by_pair", t.createdByKind, t.createdById),
    /** Resolved by somebody, or not resolved: a resolution with nobody behind it is a record of nothing. */
    check("document_annotations_resolved_shape", sql`(${t.resolvedAt} is null) = (${t.resolvedByUserId} is null)`),
  ],
);

/** The thread under one annotation. The first comment is written with the thread, so a thread is never empty. */
export const documentAnnotationComments = flywheel.table(
  "document_annotation_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    annotationId: uuid("annotation_id")
      .notNull()
      .references(() => documentAnnotations.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    responseKind: text("response_kind").$type<"addressed" | "needs_decision">(),
    responseRevisionId: uuid("response_revision_id").references(() => documentRevisions.id),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("document_annotation_comments_annotation_idx").on(t.annotationId, t.createdAt), actorPair("document_annotation_comments_author_pair", t.authorKind, t.authorId)],
);

// ---- P6b W14: portability — a company as a bundle that carries no secret ----

/**
 * An export, kept.
 *
 * The bundle is stored whole so a download a week later is the same bytes, and so the fidelity report that
 * went with it is the one that was true then. Nothing in `bundle` is a secret value, a password hash, a
 * session token or an API key: `portability.test.ts` scans the serialised bundle for each class.
 */
export const companyExports = flywheel.table(
  "company_exports",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    bundle: jsonb("bundle").$type<Record<string, unknown>>().notNull(),
    counts: jsonb("counts").$type<Record<string, number>>().notNull(),
    warnings: jsonb("warnings").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    fidelity: jsonb("fidelity").$type<Record<string, unknown>>().notNull(),
    bundleBytes: integer("bundle_bytes").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("company_exports_company_idx").on(t.companyId, t.createdAt)],
);

/**
 * One import, previewed or applied, with what it planned and what it did.
 *
 * `companyId` is the company the request came through; `targetCompanyId` is where the rows landed, which is
 * the same company or a new one. The request is kept without its bundle (that can be a megabyte) but with
 * the bundle's size and source, so the job page can say what was imported and from where.
 */
export const companyImportJobs = flywheel.table(
  "company_import_jobs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    targetCompanyId: uuid("target_company_id").references(() => companies.id, { onDelete: "set null" }),
    status: importJobStatus("status").notNull().default("previewed"),
    request: jsonb("request").$type<Record<string, unknown>>().notNull(),
    preview: jsonb("preview").$type<Record<string, unknown>>(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    finishedAt: tz("finished_at"),
  },
  (t) => [index("company_import_jobs_company_idx").on(t.companyId, t.createdAt)],
);

// ---- P5b close: the public MCP server's leftovers — device codes, receipts, subscriptions, file tickets ----

/**
 * A device-code sign-in in flight (RFC 8628): the assistant polls with the device code while a person types the
 * user code into a page here. Both codes are stored hashed; the user code is short and typed, so it also has
 * an expiry of minutes and a cap on how many may be pending at once.
 */
export const publicMcpDeviceRequests = flywheel.table(
  "public_mcp_device_requests",
  {
    id: uuid("id").primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => publicMcpClients.id, { onDelete: "cascade" }),
    deviceCodeHash: text("device_code_hash").notNull().unique(),
    userCodeHash: text("user_code_hash").notNull().unique(),
    requestedScopes: jsonb("requested_scopes").$type<string[]>().notNull().default([]),
    resource: text("resource").notNull().default(""),
    status: text("status").notNull().default("pending"),
    grantId: uuid("grant_id"),
    /** The nonce the page carried, so a decision is one taken on a page this server rendered. */
    consentNonceHash: text("consent_nonce_hash"),
    intervalSeconds: integer("interval_seconds").notNull().default(5),
    nextPollAt: tz("next_poll_at").notNull().defaultNow(),
    expiresAt: tz("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [check("public_mcp_device_status", sql`${t.status} in ('pending', 'approved', 'denied', 'consumed')`), index("public_mcp_device_expiry_idx").on(t.expiresAt)],
);

/**
 * The idempotency ledger for writes through the door. A client that never saw the answer to a write retries
 * with the same `requestId` and the same arguments and gets the recorded answer; the same id with different
 * arguments is refused, because that is not a retry.
 */
export const publicMcpReceipts = flywheel.table(
  "public_mcp_receipts",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => publicMcpGrants.id, { onDelete: "cascade" }),
    operation: text("operation").notNull(),
    requestId: uuid("request_id").notNull(),
    argumentsHash: text("arguments_hash").notNull(),
    status: text("status").notNull().default("reserved"),
    result: jsonb("result").$type<unknown>(),
    createdAt: createdAt(),
    finishedAt: tz("finished_at"),
  },
  (t) => [uniqueIndex("public_mcp_receipts_request_uq").on(t.grantId, t.operation, t.requestId), check("public_mcp_receipts_status", sql`${t.status} in ('reserved', 'completed')`)],
);

/**
 * A client asking to be told when something changes: a task's thread, or every task's. The signing secret is
 * in the vault under a key named by the row and is answered to the client once, at subscription.
 */
export const publicMcpSubscriptions = flywheel.table(
  "public_mcp_subscriptions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => publicMcpGrants.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    /** Activity at or before this moment has been delivered or was there before the subscription. */
    cursorAt: tz("cursor_at").notNull(),
    expiresAt: tz("expires_at").notNull(),
    stoppedAt: tz("stopped_at"),
    stopReason: text("stop_reason"),
    createdAt: createdAt(),
  },
  (t) => [index("public_mcp_subscriptions_company_idx").on(t.companyId, t.stoppedAt), index("public_mcp_subscriptions_grant_idx").on(t.grantId)],
);

/** One event on its way to one subscription: three attempts, then the subscription is stopped and says so. */
export const publicMcpDeliveries = flywheel.table(
  "public_mcp_deliveries",
  {
    id: uuid("id").primaryKey(),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => publicMcpSubscriptions.id, { onDelete: "cascade" }),
    event: jsonb("event").$type<Record<string, unknown>>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: tz("next_attempt_at").notNull().defaultNow(),
    lastStatus: integer("last_status"),
    deliveredAt: tz("delivered_at"),
    failedAt: tz("failed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("public_mcp_deliveries_due_idx").on(t.nextAttemptAt, t.deliveredAt, t.failedAt)],
);

/** A short-lived, single-use URL to put a file on a task or take one off it. The token is stored hashed. */
export const publicMcpFileTickets = flywheel.table(
  "public_mcp_file_tickets",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => publicMcpGrants.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id"),
    contentType: text("content_type"),
    maxBytes: integer("max_bytes"),
    usedAt: tz("used_at"),
    expiresAt: tz("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [check("public_mcp_file_tickets_kind", sql`${t.kind} in ('upload', 'download')`), index("public_mcp_file_tickets_expiry_idx").on(t.expiresAt)],
);

// ---- Browsers: a browser an agent drives on a task, which a person can watch and take over ----

/**
 * One browser conversation an agent owns on a task, with one provider. The provider's own ids are kept so
 * every later question (is it still open, what did it cost, where is the live view) is asked of the
 * provider by them; nothing here is a credential or a viewer address.
 */
/**
 * A saved login: the storage state (cookies, localStorage) of a site a person signed in to through the live
 * view, plus the device it was made on, so the site sees the same browser every time. The state and the egress
 * proxy live in the vault (`BROWSER_IDENTITY_<ID>_STATE`, `BROWSER_IDENTITY_<ID>_PROXY`); this row is the name,
 * the origins, the device and the last word on whether the login still holds.
 */
export const browserIdentities = flywheel.table(
  "browser_identities",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Origins the state covers, e.g. https://www.youtube.com; cookies are filtered to their registrable domains. */
    origins: jsonb("origins").$type<string[]>().notNull().default([]),
    /** Loaded by a check; landing on a known sign-in page means the login has lapsed. */
    checkUrl: text("check_url").notNull(),
    device: jsonb("device").$type<{ userAgent: string; width: number; height: number; timezone: string; locale: string }>().notNull(),
    hasProxy: boolean("has_proxy").notNull().default(false),
    hasState: boolean("has_state").notNull().default(false),
    status: text("status").notNull().default("unknown"),
    statusDetail: text("status_detail"),
    lastCheckedAt: tz("last_checked_at"),
    lastSavedAt: tz("last_saved_at"),
    lastUsedAt: tz("last_used_at"),
    /**
     * The function this saved login belongs to. Null: the login is shared by every function that uses the shared
     * profile. A later install of a catalog entry signs its own logins in, and they carry its id. No foreign key:
     * a login of a deleted function stays with no function to use it, and never becomes shared.
     */
    teamId: uuid("team_id"),
    profileQuarantined: boolean("profile_quarantined").notNull().default(false),
    businessFunctionId: uuid("business_function_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("browser_identities_status", sql`${t.status} in ('unknown', 'signed_in', 'needs_sign_in')`),
    index("browser_identities_connection_idx").on(t.companyId, t.connectionId),
  ],
);

/** The task's place in the browser-process queue. A released place is reserved briefly while its wake runs. */
export const browserCapacityWaits = flywheel.table(
  "browser_capacity_waits",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    scope: uuid("scope"),
    identityId: uuid("identity_id"),
    profileId: text("profile_id").notNull(),
    reservedUntil: tz("reserved_until"),
    createdAt: createdAt(),
  },
  (t) => [unique("browser_capacity_waits_task_profile").on(t.taskId, t.profileId), index("browser_capacity_waits_company_idx").on(t.companyId, t.createdAt)],
);

export const browserSessions = flywheel.table(
  "browser_sessions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    /** A taskless access verifier owns its own tab even when the source task has other open sessions. */
    verificationRunId: uuid("verification_run_id"),
    /** Null for a browser a person opened to sign an identity in; an agent's session always names its agent. */
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    /** The saved login this browser was opened with, if any; its state is written back when the browser closes. */
    identityId: uuid("identity_id").references(() => browserIdentities.id, { onDelete: "set null" }),
    /** The function whose own profile and cookie jar this browser runs in. Null: the connection's shared profile and jar. */
    teamId: uuid("team_id"),
    profileQuarantined: boolean("profile_quarantined").notNull().default(false),
    businessFunctionId: uuid("business_function_id"),
    /**
     * The lease this browser runs under (P4b D3), kept on the row so every close path — the agent's `browser_end`,
     * the sweep, the idle clock, a connection being removed — releases the same lease the open took, and a
     * replica that did not open the browser can still release it. `set null`: the lease row outlives nothing here.
     */
    environmentLeaseId: uuid("environment_lease_id").references((): AnyPgColumn => environmentLeases.id, { onDelete: "set null" }),
    processProfileId: text("process_profile_id"),
    processHost: text("process_host"),
    handoffAt: tz("handoff_at"),
    provider: text("provider").notNull(),
    providerSessionId: text("provider_session_id"),
    /**
     * Where a self-hosted browser's process was started (P4b D4): `local`, `relay`, `ssh` or `sandbox`. Kept after
     * the close, for the record of where the session ran; null for a hosted browser and for rows older than it.
     */
    launcher: text("launcher"),
    /**
     * The vault key the session's endpoint is under (`BROWSER_SESSION_<hex>_ENDPOINT`), so any replica can
     * rebuild a handle from the row alone. The endpoint's per-session token is in the vault and never here.
     * Nulled on close, when the vault entry goes.
     */
    endpointRef: text("endpoint_ref"),
    /** True when another replica could attach to the endpoint: a relay, a pod. A loopback Chromium is not. */
    portable: boolean("portable").notNull().default(false),
    /**
     * True when the browser runs in the full image (P4b D8): its relay can stream the whole virtual display and
     * replay input on it, so a connection set to the full view can be served it. Copied from the endpoint at
     * launch, like `launcher` and `portable`, so the list and the stream read it without opening the vault.
     */
    desktop: boolean("desktop").notNull().default(false),
    /**
     * How far the self-hosted session's time has been booked to the ledger (D7). Set to the moment the row went
     * `running`, so a row's time `starting` — a pod being made, a launch that died — is never charged.
     */
    billedThroughAt: tz("billed_through_at"),
    /**
     * Sweeps in a row that could not attach to the session's endpoint. On the row and not in a process's memory,
     * because any replica sweeps any due row (D4): one replica's two failures and another's third must add up to
     * the same browser being closed, and a success on any replica must start the count over for all of them.
     */
    attachFailures: integer("attach_failures").notNull().default(0),
    status: text("status").notNull().default("starting"),
    /** `cancel` stops the run and keeps the browser; `end` closes it. Null means nobody has asked. */
    stopRequested: text("stop_requested"),
    idleDeadline: tz("idle_deadline"),
    keepOpen: boolean("keep_open").notNull().default(false),
    /**
     * Part E, Task E5: when a tab last said that a person watches this browser. On the row, so a restarted server and
     * every replica see it. A start at the browser limit never closes a browser that a person watches.
     */
    watchedAt: tz("watched_at"),
    error: text("error"),
    nextPollAt: tz("next_poll_at").notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("browser_sessions_status", sql`${t.status} in ('starting', 'running', 'idle', 'stopping', 'closed', 'failed')`),
    check("browser_sessions_provider", sql`${t.provider} in ('browser_use_cloud', 'self_hosted')`),
    index("browser_sessions_task_idx").on(t.companyId, t.taskId),
    index("browser_sessions_poll_idx").on(t.nextPollAt),
    uniqueIndex("browser_sessions_provider_uq").on(t.providerSessionId),
  ],
);

/** One piece of browsing the agent asked for, in one session; its cost is accounted as it is learned. */
export const browserRuns = flywheel.table(
  "browser_runs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => browserSessions.id, { onDelete: "cascade" }),
    /** The agent run that asked; the one that is kept alive while the browser works. */
    runId: uuid("run_id"),
    /** The agent's own idempotency key, so a retried tool call does not start a second paid run. */
    requestKey: text("request_key"),
    providerRunId: text("provider_run_id"),
    status: text("status").notNull().default("creating"),
    eventCursor: integer("event_cursor").notNull().default(0),
    accountedCents: integer("accounted_cents").notNull().default(0),
    progress: text("progress"),
    result: text("result"),
    createdAt: createdAt(),
    finishedAt: tz("finished_at"),
  },
  (t) => [
    check("browser_runs_status", sql`${t.status} in ('creating', 'queued', 'running', 'completed', 'failed', 'cancelled')`),
    uniqueIndex("browser_runs_request_uq").on(t.sessionId, t.requestKey),
    uniqueIndex("browser_runs_provider_uq").on(t.providerRunId),
    index("browser_runs_session_idx").on(t.sessionId, t.createdAt),
  ],
);

/** A browser the provider opened for a session: what the live view and the viewport address. */
export const browserInstances = flywheel.table(
  "browser_instances",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => browserSessions.id, { onDelete: "cascade" }),
    providerBrowserId: text("provider_browser_id").notNull(),
    status: text("status").notNull().default("active"),
    expiresAt: tz("expires_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("browser_instances_provider_uq").on(t.providerBrowserId), index("browser_instances_session_idx").on(t.sessionId)],
);

/** Per-connection settings: which saved profiles an agent may open, and the most one run may cost. */
export const browserSettings = flywheel.table("browser_settings", {
  connectionId: uuid("connection_id")
    .primaryKey()
    .references(() => toolConnections.id, { onDelete: "cascade" }),
  companyId: companyId(),
  profileMappings: jsonb("profile_mappings").$type<Record<string, { profileId: string; jarScope: string | null }>>().notNull().default({}),
  allowedProfileIds: jsonb("allowed_profile_ids").$type<string[]>().notNull().default([]),
  maxCostUsd: text("max_cost_usd"),
  /** `page` or `full` (D8): which live view the tab shows for this connection's self-hosted browsers, where the image allows it. */
  view: text("view").notNull().default("page"),
  updatedAt: updatedAt(),
});

// ---- P10b: the evidence a number rests on, and the accounts the team needs ----

/**
 * "Connect this account for me": an agent naming an account the work needs, and why.
 *
 * Its own table rather than an interaction or a secret proposal (plan D7). The ask is about an *account*, not a
 * value, and it is answered through the two doors the product already has — a connector, or a saved login on the
 * company's browser connection — which the web renders from `origins`. No credential passes through here, in
 * this shape or any other: `company_secret_proposals` stays the only door for a value. `connection_id` records
 * which connection answered it, so the key result that was waiting on the account can start reading its number.
 */
export const accessRequests = flywheel.table(
  "access_requests",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    account: text("account").notNull(),
    target: jsonb("target").$type<AccessRequestTarget>(),
    lastCheck: jsonb("last_check").$type<AccessResourceCheck>(),
    verificationBlock: jsonb("verification_block").$type<{ attemptId: string; reason: "check_incomplete" | "verifier_unavailable"; generation: string; ownerGrantAttemptId?: string }>(),
    handoff: jsonb("handoff").$type<{
      selectedResource?: { resourceId: string; name: string };
      registeredService?: string;
      id: string;
      attemptId: string;
      userId: string;
      connectionId: string;
      identityId?: string;
      browser?: { taskId: string; browserId: string };
      connector?: { identity: string; provider: "composio"; alias: string; accountId?: string };
      ready: boolean;
    }>(),
    purpose: text("purpose").notNull(),
    /** The sign-in pages the account is used on, so the browser door opens on the right one. */
    origins: jsonb("origins").$type<string[]>().notNull().default([]),
    requestedByKind: actorKind("requested_by_kind"),
    requestedById: uuid("requested_by_id"),
    status: accessRequestStatus("status").notNull().default("pending"),
    // A declined access grant can still have answered the agent's informational question.
    informationAnswered: boolean("information_answered").notNull().default(false),
    connectionId: uuid("connection_id").references(() => toolConnections.id, { onDelete: "set null" }),
    /**
     * P2.5: the saved login this ask signs in on. Null until somebody presses "Sign in once".
     *
     * `signIn()` finds or makes the saved login by overlapping origins and then wrote the id nowhere, so a
     * second visit derived it again. A person who renamed the sites of that login got a second one.
     */
    identityId: uuid("identity_id").references(() => browserIdentities.id, { onDelete: "set null" }),
    /** Part 3: the task this ask answers. Saving the login marks it done. Null for an ask with no task. */
    taskId: uuid("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    /** The tool the agent asked for, by catalogue identity. With it, the request lists the ways to connect. */
    identity: text("identity"),
    /** The kind of tool the agent asked for. With it, the request lists the tools of the kind. */
    kind: text("kind"),
    /** The run that asked. The answer wakes the agent on the task of that run. Null for a request that no run made. */
    sourceRunId: uuid("source_run_id"),
    /**
     * What the agent saw in the browser with a saved login that already signs in: the page it opened and what the
     * page showed. The boss reads it on the request. Null for each other request.
     */
    seenInBrowser: text("seen_in_browser"),
    /**
     * The function whose own saved logins answer this ask: a later install of a catalog entry, which signs in apart.
     * Null: the shared saved logins answer it.
     */
    teamId: uuid("team_id"),
    businessFunctionId: uuid("business_function_id"),
    /**
     * What the boss reads as the account, when it differs from `account`. An ask of a function that shares its entry
     * with another function keys `account` by the function's slug, and shows the function's name here. Null: the
     * boss reads `account`.
     */
    shownAs: text("shown_as"),
    decidedByKind: actorKind("decided_by_kind"),
    decidedById: uuid("decided_by_id"),
    decidedAt: tz("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [
    /** One open ask per account: an agent that asks twice is asking the same question twice (as the secret proposals' index says). */
    uniqueIndex("access_requests_open_uq").on(t.companyId, t.account).where(sql`${t.status} = 'pending'`),
    actorPair("access_requests_requester_pair", t.requestedByKind, t.requestedById),
    actorPair("access_requests_decider_pair", t.decidedByKind, t.decidedById),
  ],
);

/** Other live tasks waiting for the same scoped resource and operation. */
export const accessRequestDependents = flywheel.table("access_request_dependents", {
  requestId: uuid("request_id").notNull().references(() => accessRequests.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
}, t => [primaryKey({ columns: [t.requestId, t.taskId] })]);


// ---- P2: teams, business functions, their types and their promises ----

/**
 * A team: the group of agents a person reads the company by.
 *
 * Nothing grouped agents before this. `agents.reportsToAgentId` says who an agent answers to, which is a chain
 * and not a place, so a rail built from it draws the Boss at the top and everybody under him. A team owns its
 * business functions, and `leadAgentId` is the one agent a person asks about the whole team.
 */
export const teams = flywheel.table(
  "teams",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    /** Set null rather than cascade: a team outlives the agent who led it, and the rail still draws it. */
    leadAgentId: uuid("lead_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    /**
     * The team's own Hindsight bank, `flywheel-<org>-<team>-<team fingerprint>` in open source. Every memory of the team goes into it.
     * Null until the server makes the bank: a team from before the team banks gets one on its first memory.
     */
    hindsightBankId: text("hindsight_bank_id"),
    /** True once the boss sets the slug in the team's settings. Accepting the lead's plan then leaves the slug alone. */
    slugSetByHand: boolean("slug_set_by_hand").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("teams_company_slug_uq").on(t.companyId, t.slug)],
);

/** A key remains reserved after its team is deleted so old task links keep their meaning. */
export const taskNamespaces = flywheel.table("task_namespaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: companyId(),
  key: text("key").notNull(),
  issuer: text("issuer").$type<"company" | "team" | "project" | "historical">().notNull(),
  teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
  nextTaskNumber: integer("next_task_number").notNull().default(1),
}, (t) => [
  unique("task_namespaces_company_key_unique").on(t.companyId, t.key),
  unique("task_namespaces_team_unique").on(t.teamId),
  check("task_namespaces_key_format", sql`${t.key} ~ '^[A-Z]{2,6}$'`),
  check("task_namespaces_issuer", sql`${t.issuer} in ('company','team','project','historical') and (${t.teamId} is null or ${t.issuer} = 'team')`),
  check("task_namespaces_number_positive", sql`${t.nextTaskNumber} > 0`),
]);

/**
 * The slugs a team used before. A link to an old address of a team opens the team at its current slug.
 *
 * A slug is unique in the organization across `teams.slug` and this table, so an old address names one team. When a
 * team takes back one of its own old slugs, the row goes.
 */
export const teamPreviousSlugs = flywheel.table(
  "team_previous_slugs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("team_previous_slugs_company_slug_uq").on(t.companyId, t.slug), index("team_previous_slugs_team_idx").on(t.teamId)],
);

/**
 * A business function: one copy of a solution, running for one company.
 *
 * `teamId` is not null, because one team owns a function. Two teams that publish to the same channel share the
 * channel and not the function, and the channel becomes its own row later.
 *
 * The seven trait booleans are what a screen reads. The solution carries a preset name instead, because a
 * person writes solutions by hand and seven booleans per entry is a transcription error waiting to happen.
 * Instantiation expands the name into the booleans once, and the function can differ from the preset afterwards.
 */
export const businessFunctions = flywheel.table(
  "business_functions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    /** Null follows the catalog pilot default. Custom functions can opt in independently. */
    lookbacksEnabled: boolean("lookbacks_enabled"),
    dashboardDefinition: jsonb("dashboard_definition").$type<DashboardDefinition>(),
    dashboardRevision: integer("dashboard_revision").notNull().default(0),
    /** Which solution it came from. Text, because a solution is a typed constant and not a row. */
    solutionKey: text("solution_key").notNull().default(""),
    status: businessFunctionStatus("status").notNull().default("setting_up"),
    /** The installed kickoff declaration. Null uses the original entry for older functions. */
    kickoffPath: jsonb("kickoff_path").$type<SolutionGettingStartedStep[]>(),
    /** Its stages, as a pipeline. Null until the stages exist. */
    pipelineId: uuid("pipeline_id").references(() => pipelines.id, { onDelete: "set null" }),
    /**
     * The agent that leads this function: it writes the plan and hires the function's roles. Each function in a team
     * has its own. In a new team it is also the team's lead. Set null, the same as `teams.lead_agent_id`.
     */
    leadAgentId: uuid("lead_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    /** Is there something to look at before it goes out? Draws the gallery and the player. */
    reviewableOutput: boolean("reviewable_output").notNull().default(false),
    /** Is a named person holding this up? Draws the Waiting on you queue. */
    owedToAPerson: boolean("owed_to_a_person").notNull().default(false),
    /** Does the work move through steps? Draws the board columns. */
    hasStages: boolean("has_stages").notNull().default(false),
    /** Does it wait on somebody outside the company? Draws a waiting-on column and a chase button. */
    waitsOutside: boolean("waits_outside").notNull().default(false),
    /** Is there a clock on it? Draws "9 days late", and time to resolve. */
    hasWindow: boolean("has_window").notNull().default(false),
    /** Does the team test what it tries? The server keeps the tests, and the team compares the values of a choice side by side, with sample sizes. */
    hasArms: boolean("has_arms").notNull().default(false),
    /** Are there hundreds, all alike? Draws a list instead of a gallery. */
    manyInstances: boolean("many_instances").notNull().default(false),
    /** Operating plans are editable strategy documents. They never commission work. */
    optionalPlanning: boolean("optional_planning").notNull().default(false),
    /** Commissioning timestamp for workflows with an explicit planning gate. */
    planAcceptedAt: tz("plan_accepted_at"),
    /** The revision of the plan the person accepted. No foreign key: a revision is never deleted alone. */
    planDeliveryScopes: jsonb("plan_delivery_scopes").$type<DeliveryScope[]>(),
    planAcceptedRevisionId: uuid("plan_accepted_revision_id"),
    /**
     * UX fixes, Task 5: the name the lead gave the function in its plan. Null until the lead names it.
     * The function and its team take it when the person accepts the plan.
     */
    planName: text("plan_name"),
    /**
     * Teams that test, Task E3: what the lead decided in its plan about testing. Null until the lead says. The person's
     * acceptance of the plan turns `has_arms` on from it. After that the person changes testing in the settings.
     */
    testsAsked: boolean("tests_asked"),
    /**
     * The agents the lead said it hires next, as it gave them with the plan. Null until the lead gives the list. The
     * card that asks the boss to accept the plan shows them.
     */
    planHires: jsonb("plan_hires").$type<{ role: string; name: string }[]>(),
    /** The function's overrides of the pacing settings. They win over the organization's. */
    pacing: jsonb("pacing").$type<Record<string, unknown>>().notNull().default({}),
    /** The agent that reads the results of the function's work. Null means the lead reads them. */
    resultReaderAgentId: uuid("result_reader_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    /** The last day the daily job ran for the function. Null until it runs once. */
    outcomeDailyOn: date("outcome_daily_on", { mode: "string" }),
    /**
     * Media parity, Task B2: the keys of the catalog roles the install granted code access. Each hire of one of
     * these roles gets Bash and the file tools. Null for a function made before the grant, and for one made by hand.
     */
    codeAccessRoles: text("code_access_roles").array(),
    /**
     * The folder of the function's own work, relative to the organization's shared directory. "." is the shared
     * directory itself: migration 0154 gave it to each function made before functions had folders, so their files
     * stay where they are. Null is `functions/<slug>` in the shared directory.
     */
    workDir: text("work_dir"),
    /**
     * True when the function signs in apart: its own saved logins, browser profile and cookie jar. The install writes
     * it, true when an earlier function of the same catalog entry is in the organization. It is stored, so deleting
     * the earlier function does not move this one onto the shared logins. Migration 0156 set it for older rows.
     */
    signsInApart: boolean("signs_in_apart").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("business_functions_company_slug_uq").on(t.companyId, t.slug),
    index("business_functions_team_idx").on(t.companyId, t.teamId),
  ],
);

/**
 * Part 1: the first time a function reached each milestone, such as `installed` or `plan_accepted`.
 *
 * One row per function and key. A later reach of the same key writes nothing, so `reached_at` is the first time.
 */
export const functionMilestones = flywheel.table(
  "function_milestones",
  {
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    reachedAt: tz("reached_at").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [primaryKey({ columns: [t.businessFunctionId, t.key] })],
);

/**
 * Part 3: the getting-started steps of a function, from the entry's path. A row is written when the server opens the
 * step's task for the lead, and marked done when the step is done.
 *
 * One row per function and step key. The task, the boss's checkpoint and the work it showed stay null until they exist,
 * and go back to null when they are deleted.
 */
export const functionPathSteps = flywheel.table(
  "function_path_steps",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    stepKey: text("step_key").notNull(),
    status: pathStepStatus("status").notNull().default("open"),
    taskId: uuid("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    checkpointInteractionId: uuid("checkpoint_interaction_id").references((): AnyPgColumn => taskInteractions.id, { onDelete: "set null" }),
    workProductId: uuid("work_product_id").references((): AnyPgColumn => workProducts.id, { onDelete: "set null" }),
    openedAt: tz("opened_at").notNull().defaultNow(),
    doneAt: tz("done_at"),
  },
  (t) => [
    uniqueIndex("function_path_steps_function_step_uq").on(t.businessFunctionId, t.stepKey),
    // The server looks a step up by its task each time a task is done.
    index("function_path_steps_task_idx").on(t.taskId),
  ],
);

/**
 * A type the function tracks or produces, with its own list of fields.
 *
 * The fields are data and not columns. A `short_video` holds a duration and a sha256; an `invoice` holds a
 * vendor, an amount and a due date. Neither table could hold the other, and a column per field would mean a
 * migration per type somebody invents.
 *
 * `maxBytes` is per type. One global number cannot be right for both a 58-second video and a PDF invoice.
 */
export const deliverableTypes = flywheel.table(
  "deliverable_types",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    activeVersion: integer("active_version").notNull().default(1),
    workMemoryPolicy: jsonb("work_memory_policy").$type<WorkMemoryPolicy>(),
    label: text("label").notNull(),
    /** `[{ name, kind: "text" | "number" | "date" | "money" | "file" | "boolean", required }]`. Validated on write. */
    fields: jsonb("fields").$type<DeliverableField[]>().notNull().default([]),
    /** The act that finishes one, such as `publish`. Null for a type nothing completes. */
    completedBy: text("completed_by"),
    /** The one file the type delivers: "video" or "image". Null for a type that delivers text (MYORGA-818). */
    deliverableMedia: text("deliverable_media"),
    /** The size limit for this type's bytes. Null leaves the deliverable ceiling in place. */
    maxBytes: bigint("max_bytes", { mode: "number" }),
    /** Nothing reads this column now. It once held the key of a document that had to be written before a work product of this type. */
    needsDocument: text("needs_document"),
    /** True for a type named under PRODUCES: what leaves the company. False for a type the function only tracks. */
    isDeliverable: boolean("is_deliverable").notNull().default(true),
    /**
     * Part 6, Task 6.2: why the type was declared after the install. Null for a type the install wrote.
     *
     * The progress route lists a type with a reason as a change to the team.
     */
    reason: text("reason"),
    /** The stages one of this type moves through. Null for a type with no stages, such as one the install did not give a lifecycle. */
    pipelineId: uuid("pipeline_id").references((): AnyPgColumn => pipelines.id, { onDelete: "set null" }),
    /** How many hours after one goes out its result can be read. Null for a type with no result to read. */
    resultAfterHours: integer("result_after_hours"),
    /**
     * Task G1: the hours after one goes out at which its result is read, one check for each. Null reads once, at
     * `resultAfterHours`.
     */
    resultReadsAtHours: integer("result_reads_at_hours").array(),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("deliverable_types_function_key_uq").on(t.businessFunctionId, t.key)],
);

/**
 * One thing the function makes or tracks: an article, a ticket, an invoice. It is an instance of a type.
 *
 * The work product carries the stage. A task works on a work product and carries only its status. So one
 * article can go through drafting, review and publishing with a task for each step, and the stage stays on the
 * article.
 *
 * `source` is where it came from: `agent`, `person`, `routine` or `external`. `external_ref` is the id in the
 * outside system for an `external` one, such as a ticket number.
 */
export const workProducts = flywheel.table(
  "work_products",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    typeId: uuid("type_id")
      .notNull()
      .references(() => deliverableTypes.id, { onDelete: "cascade" }),
    definitionVersion: integer("definition_version").notNull().default(1),
    finalPolicyId: uuid("final_policy_id").references((): AnyPgColumn => finalStagePolicies.id, {onDelete:"set null"}),
    title: text("title").notNull(),
    /** The values of the type's fields. Checked against the type's field list on every write. */
    fields: jsonb("fields").$type<Record<string, unknown>>().notNull().default({}),
    /** The stage of the type's pipeline it is in. Null for a type with no stages. */
    stageId: uuid("stage_id").references((): AnyPgColumn => pipelineStages.id, { onDelete: "set null" }),
    enteredStageAt: tz("entered_stage_at"),
    /** When it left the organization. Null until it is sent out. */
    sentOutAt: tz("sent_out_at"),
    /** When it closed without going out. Null while it is open. */
    closedAt: tz("closed_at"),
    /** Why it was stopped before its last stage. Null for a work product that was not stopped. */
    stopReason: text("stop_reason"),
    /** The revision selected for delivery. Legacy selections can predate an attributable authorization. */
    deliveryAuthorization: jsonb("delivery_authorization").$type<{ revisionId: string | null; kind: "review" | "policy"; scope?: DeliveryScope; blocker?: string; interactionId: string | null; ruleId: string | null }>(),
    approvedRevisionId: uuid("approved_revision_id").references((): AnyPgColumn => documentRevisions.id, { onDelete: "set null" }),
    firstDeliveredRevisionId: uuid("first_delivered_revision_id").references((): AnyPgColumn => documentRevisions.id),
    firstDeliveredAt: tz("first_delivered_at"),
    source: text("source").notNull(),
    externalRef: text("external_ref"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    /** The task whose agent created it. Null for one a person, a routine or an outside system created. */
    createdByTaskId: uuid("created_by_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("work_products_company_function_stage_idx").on(t.companyId, t.businessFunctionId, t.stageId),
    index("work_products_company_type_sent_out_idx").on(t.companyId, t.typeId, t.sentOutAt.desc()),
    check("work_products_source", sql`${t.source} in ('agent', 'person', 'routine', 'external')`),
    actorPair("work_products_created_by_pair", t.createdByKind, t.createdById),
  ],
);

/** The creating task's exact approval. A single decision cannot commission two different cases. */
export const workProductCommissions = flywheel.table("work_product_commissions", {
  workProductId: uuid("work_product_id").primaryKey().references(() => workProducts.id, { onDelete: "cascade" }),
  companyId: companyId(),
  approvalId: uuid("approval_id").notNull().references(() => taskInteractions.id, { onDelete: "cascade" }),
}, t => [uniqueIndex("work_product_commissions_approval_uq").on(t.approvalId)]);

/** Persisted before a team bank receives a query or a work-memory document. */
export const workProductMemoryBanks = flywheel.table("work_product_memory_banks", {
  companyId: companyId(),
  bankId: text("bank_id").notNull(),
  providerFingerprint: text("provider_fingerprint").notNull(),
}, t => [primaryKey({ columns: [t.companyId, t.bankId] })]);

/** Upgrade receipts preserve the legacy address and report link even if the source work is later deleted. */
export const legacyLookbackDocuments = flywheel.table("legacy_lookback_documents", {
  companyId: companyId(), workProductId: uuid("work_product_id").notNull(),
  teamId: uuid("team_id").notNull(), businessFunctionId: uuid("business_function_id").notNull(),
  reportRevisionId: uuid("report_revision_id").notNull(), localReportUrl: text("local_report_url").notNull(),
  sourceBankId: text("source_bank_id"), sourceProviderFingerprint: text("source_provider_fingerprint"),
  status: text("status").$type<"verify_original" | "verified" | "retiring" | "retired" | "review">().notNull().default("verify_original"),
  replacementRevision: integer("replacement_revision"),
  detail: text("detail"), nextAttemptAt: tz("next_attempt_at").defaultNow().notNull(),
}, t => [
  primaryKey({columns: [t.companyId, t.workProductId]}),
  index("legacy_lookback_due_idx").on(t.nextAttemptAt).where(sql`${t.status} not in ('retired', 'review')`),
  check("legacy_lookback_doc_status", sql`${t.status} in ('verify_original','verified','retiring','retired','review')`),
]);

/** Delivery receipts survive deletion of the work, its function and its team. */
export const workProductMemoryCases = flywheel.table("work_product_memory_cases", {
  id: uuid("id").primaryKey(),
  companyId: companyId(),
  workProductId: uuid("work_product_id").notNull(),
  teamId: uuid("team_id").notNull(),
  businessFunctionId: uuid("business_function_id").notNull(),
  typeId: uuid("type_id").notNull(),
  typeKey: text("type_key").notNull(),
  bankId: text("bank_id").notNull(),
  title: text("title").notNull(),
  outcome: text("outcome"),
  summary: jsonb("summary").$type<Pick<SubmitWorkMemory, "problem" | "details" | "observedOutcome">>(),
  authorId: uuid("author_id"),
  nominationReason: text("nomination_reason"),
  lookbackRevisionId: uuid("lookback_revision_id"),
  candidateAccount: jsonb("candidate_account").$type<{summary:Pick<SubmitWorkMemory,"problem"|"details"|"observedOutcome">|null;sourceRevisionId:string|null;sourceDate:string|null;sourceFingerprint:string|null;nominationReason:string|null;approvalId:string|null;authorId:string|null}>(),
  approvalId: uuid("approval_id"),
  sourceRevisionId: uuid("source_revision_id"),
  sourceDate: tz("source_date"),
  sourceFingerprint: text("source_fingerprint"),
  receiptRefs: jsonb("receipt_refs").$type<{ kind: "document_revision" | "approval" | "release" | "closure" | "observation" | "fact"; id: string; at: string }[]>().notNull().default([]),
  canonicalUrl: text("canonical_url"),
  desiredOperation: text("desired_operation").$type<"retain" | "remove">().notNull(),
  desiredRevision: integer("desired_revision").notNull(),
  acknowledgedRevision: integer("acknowledged_revision").notNull().default(0),
  status: text("status").$type<"pending_evidence" | "queued" | "delivered" | "removed">().notNull(),
  deliveredAt: tz("delivered_at"),
  nextDeliveryAt: tz("next_delivery_at").notNull().defaultNow(),
  lastDeliveryError: text("last_delivery_error"),
}, t => [
  uniqueIndex("work_product_memory_destination_uq").on(t.workProductId, t.bankId),
  index("work_product_memory_due_idx").on(t.nextDeliveryAt).where(sql`${t.desiredRevision} > ${t.acknowledgedRevision}`),
  index("work_product_memory_audit_idx").on(t.nextDeliveryAt, t.id),
  index("work_product_memory_scope_idx").on(t.companyId, t.teamId, t.businessFunctionId),
]);

/** One prospective review of a terminal product. Task creation and report delivery claim this row independently. */
const lookbackColumns = (archived = false) => ({
  generation: integer("generation").notNull().default(1),
  evidenceKey: text("evidence_key"),
  companyId: companyId(),
  workProductId: uuid("work_product_id").notNull().references(() => workProducts.id, { onDelete: "cascade" }),
  teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
  businessFunctionId: uuid("business_function_id").notNull().references(() => businessFunctions.id, { onDelete: "cascade" }),
  terminalOutcome: text("terminal_outcome").$type<"sent_out" | "closed" | "stopped" | "handed_over" | "published" | "completed">().notNull(),
  closedAt: tz("closed_at").notNull(),
  stages: jsonb("stages").$type<{ id: string; name: string }[]>().notNull(),
  leadTaskId: uuid("lead_task_id").references(() => tasks.id, { onDelete: archived ? "set null" : "no action" }),
  nextDispatchAt: tz("next_dispatch_at").notNull().defaultNow(),
  lastDispatchError: text("last_dispatch_error"),
  retiredReason: text("retired_reason").$type<"team_transferred" | "task_cancelled" | "task_closed" | "superseded" | "outcome_unverified">(),
  disposition: text("disposition").$type<"finding" | "no_finding">(),
  accountRevisionId: uuid("account_revision_id").references(() => documentRevisions.id, { onDelete: archived ? "set null" : "no action" }),
  reportRevisionId: uuid("report_revision_id").references(() => documentRevisions.id, { onDelete: archived ? "set null" : "no action" }),
  findings: jsonb("findings").$type<{ stageIds: string[]; sourceRefs: string[]; sourceLinks?: string[] }[]>().notNull().default([]),
  retentionStatus: text("retention_status").$type<"none" | "pending" | "delivered">().notNull().default("none"),
  retainedRevisionId: uuid("retained_revision_id").references(() => documentRevisions.id, { onDelete: archived ? "set null" : "no action" }),
  nextDeliveryAt: tz("next_delivery_at").notNull().defaultNow(),
  lastDeliveryError: text("last_delivery_error"),
  completionDigest: text("completion_digest"),
});

export const workProductLookbacks = flywheel.table(
  "work_product_lookbacks",
  lookbackColumns(),
  (t) => [
    primaryKey({ columns: [t.companyId, t.workProductId] }),
    uniqueIndex("work_product_lookbacks_lead_task_idx").on(t.leadTaskId),
    index("work_product_lookbacks_dispatch_idx").on(t.closedAt).where(sql`${t.leadTaskId} is null`),
    index("work_product_lookbacks_next_dispatch_idx").on(t.nextDispatchAt).where(sql`${t.disposition} is null and ${t.retiredReason} is null`),
    index("work_product_lookbacks_delivery_idx").on(t.nextDeliveryAt).where(sql`${t.retentionStatus} = 'pending'`),
    check("work_product_lookbacks_outcome", sql`${t.terminalOutcome} in ('sent_out', 'closed', 'stopped', 'handed_over', 'published', 'completed')`),
    check("work_product_lookbacks_disposition", sql`${t.disposition} in ('finding', 'no_finding')`),
    check("work_product_lookbacks_retention", sql`${t.retentionStatus} in ('none', 'pending', 'delivered')`),
  ],
);

/** Earlier reviews keep their task, citations, and independent retention acknowledgement. */
export const workProductLookbackHistory = flywheel.table("work_product_lookback_history", lookbackColumns(true), t => [
  primaryKey({ columns: [t.companyId, t.workProductId, t.generation] }),
  uniqueIndex("lookback_history_task_idx").on(t.leadTaskId),
]);

export const allWorkProductLookbacks = flywheel.view("all_work_product_lookbacks").as(q =>
  q.select().from(workProductLookbacks).unionAll(q.select().from(workProductLookbackHistory)));

/**
 * What happened to a work product: created, moved, sent back, sent out, closed, fields changed.
 *
 * One row per event. A move and a send back both record the stage they left and the stage they entered.
 */
export const workProductActivity = flywheel.table(
  "work_product_activity",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    workProductId: uuid("work_product_id")
      .notNull()
      .references(() => workProducts.id, { onDelete: "cascade" }),
    observationId: uuid("observation_id").references((): AnyPgColumn => workProductEvidence.id, {onDelete:"set null"}),
    kind: text("kind").notNull(),
    /** No foreign key: the history keeps the stage id after the stage is deleted. */
    fromStageId: uuid("from_stage_id"),
    toStageId: uuid("to_stage_id"),
    actorKind: actorKind("actor_kind"),
    actorId: uuid("actor_id"),
    /** The task that caused the event. Null for an event no task caused. */
    taskId: uuid("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("work_product_activity_product_created_idx").on(t.workProductId, t.createdAt),
    check("work_product_activity_kind", sql`${t.kind} in ('created', 'moved', 'sent_back', 'sent_out', 'closed', 'fields_changed', 'outcome_corrected', 'outcome_confirmed')`),
    actorPair("work_product_activity_actor_pair", t.actorKind, t.actorId),
  ],
);

/**
 * What the function promises: the timing, and the cap on work in progress.
 *
 * One table with a `kind` column, not three. Every screen that asks what a function promises has to read all
 * three shapes, and the work in progress cap applies to all three and would otherwise be written three times.
 * The columns the kind does not use are null.
 *
 * One row per function: a function that promised two timings would have two answers to "when does this go out".
 */
export const commitments = flywheel.table(
  "commitments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .unique()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    kind: commitmentKind("kind").notNull(),
    /** `clock_slot`: the times of day work goes out, as `["08:00", "11:00"]`. Empty for the other two kinds. */
    times: jsonb("times").$type<string[]>().notNull().default([]),
    /** `clock_slot`: the zone those times are read in. A slot with no zone is a slot nobody can place. */
    timezone: text("timezone"),
    /** `rate`: how many per period. */
    count: integer("count"),
    /** `rate`: the period those go in. */
    periodMinutes: integer("period_minutes"),
    /** `response_window`: how long after something happens the answer is owed. */
    withinMinutes: integer("within_minutes"),
    /** How many finished items may wait at once. Applies to all three kinds. Null is no cap. */
    wipCap: integer("wip_cap"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("commitments_company_idx").on(t.companyId)],
);

/**
 * One clock slot that passed, and what happened to it.
 *
 * A row per slot rather than a count, because a skipped slot is written down with its reason and never made up:
 * the live channel shows 25 skipped slots out of 37, and a counter cannot say why any of them went. A `rate`
 * function needs none of this, because it does the work later.
 */
export const commitmentSlots = flywheel.table(
  "commitment_slots",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    slotAt: tz("slot_at").notNull(),
    status: commitmentSlotStatus("status").notNull(),
    /** The task that filled it. Null for a skipped slot, and null again if that task is later deleted. */
    taskId: uuid("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    reason: text("reason").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("commitment_slots_function_at_uq").on(t.businessFunctionId, t.slotAt),
    index("commitment_slots_company_at_idx").on(t.companyId, t.slotAt),
    /** A skipped slot says why. A slot with no reason is the thing this table exists to stop. */
    check("commitment_slots_skip_reason", sql`${t.status} <> 'skipped' or length(btrim(${t.reason})) > 0`),
  ],
);

/**
 * One number the function reports, and what reads it.
 *
 * A measure is what a REPORTS line becomes: the name, the unit, what supplies it, and the time of day it is
 * read. Picking a solution writes one row per line, so the numbers a function reports are data and not code.
 *
 * `fromName` is the words a tile shows: `YouTube Studio`, or `deal rows`. `readAtClock` is null for a number
 * counted from our own rows, because nobody reads one at a time of day.
 */
export const measures = flywheel.table(
  "measures",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    meaning: jsonb("meaning").$type<MeasureMeaning>(),
    sourceBinding: jsonb("source_binding").$type<MetricSourceDeclaration>(),
    predecessorMeasureId: uuid("predecessor_measure_id").references((): AnyPgColumn => measures.id),
    definitionVersion: integer("definition_version").notNull().default(1),
    better: measureBetter("better").notNull().default("higher"),
    unit: measureUnit("unit").notNull().default("count"),
    source: reportSource("source").notNull(),
    fromName: text("from_name").notNull().default(""),
    /**
     * The page the number is read on, as `https://studio.youtube.com`. Null for every source but `browser`.
     *
     * The server compares it to the origin the agent's browser is on now, and writes a fact saying `browser`
     * only when the two match. The check below is what keeps `browser` provable: a row that declares `browser`
     * and names no page would be a source nothing could check.
     */
    origin: text("origin"),
    /** The time of day it is read, as `07:00`. Null for a number counted from our own rows. */
    readAtClock: text("read_at_clock"),
    /** The zone that time of day is read in. The function's own promise supplies it; `UTC` when it has none. */
    timezone: text("timezone").notNull().default("UTC"),
    /** Part 6, Task 6.2: why the measure was declared after the install. Null for a measure the install wrote. */
    reason: text("reason"),
    /** How many days a reading with no work product waits before it is settled. */
    settleDays: integer("settle_days").notNull().default(0),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("measures_function_key_uq").on(t.businessFunctionId, t.key),
    index("measures_company_idx").on(t.companyId),
    check("measures_browser_origin", sql`${t.source} <> 'browser' or ${t.origin} is not null`),
  ],
);

/**
 * One reading of one measure.
 *
 * A fact is immutable. A correction is a later row with a later `readAt`, never an edit. The old model let
 * four writers move one number and only one of them recorded a reading, so the current value and the newest
 * reading could disagree, and a redraft destroyed the history. Nothing updates a row here.
 *
 * `readAt` is when the number was true. `createdAt` is when we wrote it. They differ whenever a reading is
 * written down after the fact, which is why both columns exist rather than one.
 *
 * `source` says what read it, and the service writes it from who wrote the fact. An agent that posts
 * `connector` gets `agent`, which is the rule the old model had no way to keep.
 */
export const facts = flywheel.table(
  "facts",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    measureId: uuid("measure_id")
      .notNull()
      .references(() => measures.id, { onDelete: "cascade" }),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    /** The task this number is about. Null for a number about the whole function. */
    taskId: uuid("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    /** The work product this number is about. Null for a number about no one work product. */
    workProductId: uuid("work_product_id").references((): AnyPgColumn => workProducts.id, { onDelete: "set null" }),
    sourceSubjectId: text("source_subject_id"),
    observationKey: text("observation_key"),
    effectiveDate: date("effective_date"),
    revision: integer("revision").notNull().default(1),
    currency: text("currency"),
    value: numeric("value", { precision: 30, scale: 6 }).notNull(),
    /** Labels such as `{"variant":"B"}`. An A/B test needs them and nothing else does yet. */
    dimensions: jsonb("dimensions").$type<Record<string, string>>().notNull().default({}),
    /** How many the number is over. Null for a number that is not a sample. */
    sampleSize: integer("sample_size"),
    source: reportSource("source").notNull(),
    readAt: tz("read_at").notNull(),
    recordedByKind: actorKind("recorded_by_kind"),
    recordedById: uuid("recorded_by_id"),
    createdAt: createdAt(),
  },
  (t) => [
    /** Every query is "the newest facts for this measure", so the index is the measure and the reading time. */
    uniqueIndex("facts_observation_revision_uq").on(t.companyId, t.measureId, t.observationKey, t.revision).where(sql`${t.observationKey} IS NOT NULL`),
    index("facts_measure_effective_date_idx").on(t.companyId, t.measureId, t.effectiveDate),
    index("facts_measure_read_at_idx").on(t.measureId, t.readAt.desc()),
    index("facts_function_read_at_idx").on(t.businessFunctionId, t.readAt.desc()),
    actorPair("facts_recorded_by_pair", t.recordedByKind, t.recordedById),
    /**
     * Part 4: one reading per work product, measure and read time. A retry of the same reading is refused, from
     * any task of the work product. A reading of a task with no work product is one per task.
     */
    uniqueIndex("facts_work_product_measure_read_at_unique").on(t.workProductId, t.measureId, t.readAt).where(sql`${t.workProductId} IS NOT NULL AND ${t.revision} = 1`),
    uniqueIndex("facts_task_measure_read_at_unique").on(t.taskId, t.measureId, t.readAt).where(sql`${t.taskId} IS NOT NULL AND ${t.workProductId} IS NULL AND ${t.revision} = 1`),
  ],
);

/**
 * A KPI: which facts to read, over what period, and how to combine them.
 *
 * A row and not code. Adding a number writes a row, so no screen and no service branches on a KPI name.
 *
 * `dependsOn` holds measure keys. A count over our own rows can be worthless even when the rows are there:
 * percent of invoices paid with no human touch means nothing until the bank confirmed the money arrived. So
 * the KPI names what it rests on, and the reading is unverified while any of them is an agent's word.
 */
export const resultCheckMeasures = flywheel.table("result_check_measures", {
  companyId: companyId(),
  businessFunctionId: uuid("business_function_id").notNull().references(() => businessFunctions.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  measureId: uuid("measure_id").notNull().references(() => measures.id, { onDelete: "cascade" }),
  status: text("status").$type<"recorded" | "source_unavailable" | "missed">(),
  reason: text("reason"),
  factId: uuid("fact_id").references(() => facts.id, { onDelete: "restrict" }),
  updatedAt: updatedAt(),
}, (t) => [
  primaryKey({ columns: [t.taskId, t.measureId] }),
  index("result_check_measures_scope_idx").on(t.companyId, t.businessFunctionId, t.measureId),
  check("result_check_measures_outcome", sql`coalesce((${t.status} is null and ${t.factId} is null and ${t.reason} is null) or (${t.status} = 'recorded' and ${t.factId} is not null) or (${t.status} in ('source_unavailable','missed') and ${t.reason} is not null and ${t.factId} is null), false)`),
]);

export const kpis = flywheel.table(
  "kpis",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    measureId: uuid("measure_id")
      .notNull()
      .references(() => measures.id, { onDelete: "cascade" }),
    windowDays: integer("window_days").notNull().default(7),
    calculation: jsonb("calculation").$type<MetricCalculation>(),
    combine: kpiCombine("combine").notNull().default("latest"),
    /**
     * The measure the numerator is divided by. Required by `ratio` and null for the other three.
     *
     * Cascade and not set null: a ratio with no denominator breaks the check below, so losing the denominator
     * measure takes the KPI with it rather than leaving a row the database refuses to accept.
     */
    ratioDenominatorMeasureId: uuid("ratio_denominator_measure_id").references((): AnyPgColumn => measures.id, { onDelete: "cascade" }),
    dependsOn: jsonb("depends_on").$type<string[]>().notNull().default([]),
    target: numeric("target", { precision: 30, scale: 6 }),
    /** The value the team started from, and the day it was read. Null until the lead sets a target. */
    baseline: numeric("baseline", { precision: 30, scale: 6 }),
    baselineAt: date("baseline_at"),
    /** The day the team means to reach the target. */
    targetBy: date("target_by"),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("kpis_function_key_uq").on(t.businessFunctionId, t.key),
    index("kpis_company_idx").on(t.companyId),
    /** A ratio needs the number it divides by. A ratio without one is a tile that can never show a value. */
    check("kpis_ratio_needs_denominator", sql`${t.combine} <> 'ratio' or ${t.ratioDenominatorMeasureId} is not null`),
  ],
);

/**
 * One test a team runs: the question from the plan, the choice it varies, the two values, the number that decides,
 * and the decision. The work products carry the values in their choice field, and the readings carry them as
 * dimensions. This row holds what nothing else holds: when it started, when it is read, and what the team decided.
 */
export const experiments = flywheel.table(
  "experiments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id").notNull().references(() => businessFunctions.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    choiceField: text("choice_field").notNull(),
    values: jsonb("values").$type<[string, string]>().notNull(),
    measureId: uuid("measure_id").notNull().references(() => measures.id, { onDelete: "cascade" }),
    expected: text("expected").notNull(),
    startedAt: date("started_at").notNull(),
    reviewOn: date("review_on").notNull(),
    /** An extension moves `reviewOn` and keeps the test running, so no status says "extended". */
    status: text("status").$type<"running" | "kept" | "dropped">().notNull().default("running"),
    result: text("result"),
    /** The value that won. Set only when the status is `kept`. */
    keptValue: text("kept_value"),
    reviewTaskId: uuid("review_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    createdByAgentId: uuid("created_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    /** The hypothesis the test tests. Null for a test that names none. */
    hypothesisId: uuid("hypothesis_id").references((): AnyPgColumn => hypotheses.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("experiments_function_idx").on(t.businessFunctionId),
    index("experiments_review_idx").on(t.status, t.reviewOn),
    index("experiments_hypothesis_idx").on(t.hypothesisId),
  ],
);

/**
 * The north star: the one outcome a function works toward. A function has at most one active north star. A change
 * ends the old row and writes a new one, so the history stays.
 */
export const northStars = flywheel.table(
  "north_stars",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id").notNull().references(() => businessFunctions.id, { onDelete: "cascade" }),
    /** The north star in one line. */
    statement: text("statement").notNull(),
    /** The fuller text, in markdown. Null for a north star that has only its one line. */
    body: text("body"),
    /**
     * The key of the first measure in `north_star_measures`. A key, so the row survives a measure that is declared
     * again. The triggers and the daily rows read this measure.
     */
    measureKey: text("measure_key").notNull(),
    /** A north star has no finish line. The server no longer reads or writes this column. The previous version does. */
    doneValue: doublePrecision("done_value"),
    status: northStarStatus("status").notNull().default("active"),
    /**
     * The person who confirmed the north star: who set it, approved it, or picked its goal on the Start form. Null
     * when no rule asked a person, and for a row written before the column. `createdAt` is when.
     */
    confirmedByUserId: uuid("confirmed_by_user_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("north_stars_function_active_uq").on(t.businessFunctionId).where(sql`${t.status} = 'active'`)],
);

/**
 * The measures of a north star, in the order the boss or the lead gave them. The first one equals
 * `north_stars.measure_key`.
 */
export const northStarMeasures = flywheel.table(
  "north_star_measures",
  {
    northStarId: uuid("north_star_id").notNull().references(() => northStars.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    measureKey: text("measure_key").notNull(),
  },
  (t) => [primaryKey({ columns: [t.northStarId, t.position] }), uniqueIndex("north_star_measures_key_uq").on(t.northStarId, t.measureKey)],
);

/** The values of the first measure of a north star on one day. The daily job writes one row each day. */
export const northStarDays = flywheel.table(
  "north_star_days",
  {
    northStarId: uuid("north_star_id").notNull().references(() => northStars.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    /** Null when the measure has no settled reading on the day. */
    current: doublePrecision("current"),
    trend: doublePrecision("trend"),
    /** The server no longer reads or writes this column. The previous version does. */
    projectedDoneOn: date("projected_done_on", { mode: "string" }),
  },
  (t) => [primaryKey({ columns: [t.northStarId, t.day] })],
);

/**
 * A hypothesis: what the team believes moves a measure, and why. A goal or a test tests one. The slug is the key of
 * the memory tag `hypothesis:<slug>`, so it is unique in the team.
 */
export const hypotheses = flywheel.table(
  "hypotheses",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    businessFunctionId: uuid("business_function_id").notNull().references(() => businessFunctions.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    statement: text("statement").notNull(),
    measureKey: text("measure_key").notNull(),
    /** The direction and the size of the effect, and the day by which it should show. */
    expected: jsonb("expected").$type<Record<string, unknown>>().notNull(),
    scope: hypothesisScope("scope").notNull(),
    status: hypothesisStatus("status").notNull().default("proposed"),
    /** Links to goals, tests, readings, findings and changes. */
    evidence: jsonb("evidence").$type<Record<string, unknown>[]>().notNull().default([]),
    /** Set when the status becomes held, failed or dropped. */
    decision: text("decision"),
    decidedOn: date("decided_on", { mode: "string" }),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("hypotheses_team_slug_uq").on(t.teamId, t.slug),
    index("hypotheses_function_idx").on(t.businessFunctionId, t.status),
    actorPair("hypotheses_created_by_pair", t.createdByKind, t.createdById),
  ],
);

/** A goal: a short target that moves the north star. Each goal tests one hypothesis. */
export const goals = flywheel.table(
  "goals",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id").notNull().references(() => businessFunctions.id, { onDelete: "cascade" }),
    /** No cascade: a hypothesis is dropped by its status, and a delete must not erase the history that names it. */
    hypothesisId: uuid("hypothesis_id").notNull().references(() => hypotheses.id),
    measureKey: text("measure_key").notNull(),
    metricKpiId: uuid("metric_kpi_id").references(() => kpis.id, { onDelete: "restrict" }),
    startValue: doublePrecision("start_value").notNull(),
    /**
     * Task G3: true when the start value came from a reading of the measure, false when the agent gave it. Null for a
     * goal set before the column existed. A reading that arrives later replaces a start that is not measured.
     */
    startMeasured: boolean("start_measured"),
    target: doublePrecision("target").notNull(),
    startOn: date("start_on", { mode: "string" }).notNull(),
    endOn: date("end_on", { mode: "string" }).notNull(),
    shape: goalShape("shape").notNull().default("linear"),
    approach: text("approach").notNull(),
    status: goalStatus("status").notNull().default("proposed"),
    /** The reason given when the goal ends. Null while it runs. */
    decision: text("decision"),
    /** PRD 4.6: since when the team adds no work for the goal (`hold_plan`). The daily check skips the goal while it is set. */
    planQuietSince: tz("plan_quiet_since"),
    /** The reason of the last `hold_plan`. It clears with `planQuietSince`. */
    planQuietReason: text("plan_quiet_reason"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("goals_function_status_idx").on(t.businessFunctionId, t.status),
    actorPair("goals_created_by_pair", t.createdByKind, t.createdById),
  ],
);

/**
 * The pace of a goal on one day, from the time the server judged a goal. No code reads or writes it now. The table
 * stays, so the version before this one can run on the schema.
 */
export const goalPaces = flywheel.table(
  "goal_paces",
  {
    goalId: uuid("goal_id").notNull().references(() => goals.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    current: doublePrecision("current"),
    expectedNow: doublePrecision("expected_now").notNull(),
    /** A rate: per day for linear, the daily growth for compound. Null with no data. */
    neededRate: doublePrecision("needed_rate"),
    /** The shape of the needed rate. A compound goal falls back to linear when a value is 0 or below. */
    neededRateKind: text("needed_rate_kind").$type<"linear" | "compound">(),
    actualRate: doublePrecision("actual_rate"),
    actualRateKind: text("actual_rate_kind").$type<"linear" | "compound">(),
    projected: doublePrecision("projected"),
    status: paceStatus("status").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.goalId, t.day] }),
    check("goal_paces_needed_rate_kind", sql`${t.neededRateKind} in ('linear', 'compound')`),
    check("goal_paces_actual_rate_kind", sql`${t.actualRateKind} in ('linear', 'compound')`),
  ],
);

/** A team test: it compares periods with a change against periods without it, to test a hypothesis of scope team. */
export const teamTests = flywheel.table(
  "team_tests",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id").notNull().references(() => businessFunctions.id, { onDelete: "cascade" }),
    /** No cascade: a hypothesis is dropped by its status, and a delete must not erase the history that names it. */
    hypothesisId: uuid("hypothesis_id").notNull().references(() => hypotheses.id),
    measureKey: text("measure_key").notNull(),
    change: text("change").notNull(),
    startOn: date("start_on", { mode: "string" }).notNull(),
    periodDays: integer("period_days").notNull(),
    /** True for alternate periods: change, revert, change. */
    alternate: boolean("alternate").notNull().default(false),
    reviewOn: date("review_on", { mode: "string" }).notNull(),
    reviewTaskId: uuid("review_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    status: teamTestStatus("status").notNull().default("running"),
    /** The median, the spread and the count of each period. Null until the review day. */
    result: jsonb("result").$type<Record<string, unknown>>(),
    decision: text("decision"),
    /** PRD 4.10: the other causes the team checked, such as a season or an outside event. Null until decided. */
    otherCausesChecked: text("other_causes_checked"),
    /** The reason of the decision, with the numbers. Null until decided. */
    reason: text("reason"),
    decidedAt: tz("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("team_tests_function_idx").on(t.businessFunctionId), index("team_tests_review_idx").on(t.status, t.reviewOn)],
);

/**
 * A rule: one sentence from the person that every agent obeys until the person changes it.
 *
 * A change never edits a row. It writes a new row that names the old one in `replacesRuleId`, and it sets
 * `retiredAt` on the old one. So the history of a rule is its chain of rows, and the current row has no
 * `retiredAt`. A drop and an accept are changes too: each writes a new row with the new status.
 *
 * `cleanInARow`, `changesAsked` and `lastOfferedAt` are the trust count of a rule that holds an act.
 */
export const rules = flywheel.table(
  "rules",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    /** Null means every team in the organization. */
    businessFunctionId: uuid("business_function_id").references(() => businessFunctions.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    /** Why this row was written: why an agent proposed it, or why a person changed or dropped it. */
    reason: text("reason"),
    /** The act the server holds. Null means the rule is in the prompt only. */
    act: actKind("act"),
    /** `hold`: the server stops the act until a person approves. `allow`: the server lets the named tool through. */
    effect: ruleEffect("effect").notNull().default("hold"),
    /** The tool an allow rule lets through. Null on a hold. */
    tool: jsonb("tool").$type<RuleTool>(),
    setting: jsonb("setting").$type<RuleSetting>(),
    source: ruleSource("source").notNull(),
    status: ruleStatus("status").notNull(),
    /** Approvals with no change asked, in a row. A change asked sets it back to zero. */
    cleanInARow: integer("clean_in_a_row").notNull().default(0),
    /** How many times a person asked for a change or refused. Never reset. */
    changesAsked: integer("changes_asked").notNull().default(0),
    /** When the product last offered to loosen this rule. Null until it has offered once. */
    lastOfferedAt: tz("last_offered_at"),
    /**
     * Part E2: the allow rule that the last clean yes on a held tool call could write. The rule offers it. Null when
     * the last yes was not on a tool call, or its call ran more than one tool.
     */
    lastApprovedTool: jsonb("last_approved_tool").$type<{ tool: RuleTool; text: string }>(),
    /** The stage a person's rule applies to. Null: every stage. */
    stageKey: text("stage_key"),
    /** The role a person's rule applies to. Null: every role. */
    roleKey: text("role_key"),
    /** A yes or no question a review answers to see if work follows the rule. Null: no check. */
    checkQuestion: text("check_question"),
    /** The words of the person in each note that said this rule. The server writes none. Only `eval/replay-feedback` reads it. */
    quotes: jsonb("quotes").$type<Array<{ sourceId: string; taskId: string | null; quote: string; at: string }>>().notNull().default([]),
    /** The task of the run in which an agent proposed this rule. Null on each other row. */
    proposedOnTaskId: uuid("proposed_on_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    /** The row this row replaces. Null on the first row of a rule. */
    replacesRuleId: uuid("replaces_rule_id").references((): AnyPgColumn => rules.id, { onDelete: "cascade" }),
    /** When a later row replaced this row. Null on the current row. */
    retiredAt: tz("retired_at"),
    createdByKind: actorKind("created_by_kind").notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("rules_company_function_idx").on(t.companyId, t.businessFunctionId),
    /** One row replaces a row once. A second row would split the history in two. */
    uniqueIndex("rules_replaces_uq").on(t.replacesRuleId),
  ],
);

/**
 * A task that a person rule opened for a team's lead. One task for each rule, team and kind. An organization rule has
 * one for each team. The server writes the kind `method`: change the method, because the rule's check failed twice.
 * An older row can hold the kind `plan`.
 */
export const ruleTasks = flywheel.table(
  "rule_tasks",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    /** The key of the person rule: the id of the first row of its chain. */
    ruleKey: uuid("rule_key").notNull(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"plan" | "method">().notNull().default("plan"),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("rule_tasks_rule_team_kind_uq").on(t.ruleKey, t.teamId, t.kind), index("rule_tasks_company_idx").on(t.companyId), check("rule_tasks_kind_check", sql`${t.kind} in ('plan', 'method')`)],
);

/**
 * A failed check of a rule of the person. The key of a rule is the id of the first row of its chain.
 *
 * The server writes the kind `check_failed`. `sourceId` is `review:<id>`: the answer of the review that failed the
 * check. An older row can hold another kind.
 */
export const ruleHits = flywheel.table(
  "rule_hits",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id"),
    /** The key of the rule. An older row can hold null. */
    ruleKey: uuid("rule_key"),
    sourceId: text("source_id").notNull(),
    kind: text("kind").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("rule_hits_company_created_idx").on(t.companyId, t.createdAt),
    index("rule_hits_source_idx").on(t.companyId, t.sourceId),
  ],
);

/** Part C: the answer of one review to the check of one rule, on one revision of a work product. */
export const reviewChecks = flywheel.table(
  "review_checks",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    workProductId: uuid("work_product_id").notNull(),
    revisionId: uuid("revision_id").notNull(),
    ruleKey: uuid("rule_key").notNull(),
    agentId: uuid("agent_id").notNull(),
    passed: boolean("passed").notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("review_checks_wp_rev_idx").on(t.companyId, t.workProductId, t.revisionId)],
);

/** The decisions of the decision model. D1 sorts a note of the person. */
export const DECIDE_KINDS = ["d1"] as const;
export type DecideKind = (typeof DECIDE_KINDS)[number];
export const DECIDE_OUTCOMES = ["decided", "asked", "unreachable"] as const;
export type DecideOutcome = (typeof DECIDE_OUTCOMES)[number];

/** The SQL list of a set of values, for a check. The values are constants of this file. */
const sqlList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));

/** What a decision row keeps of its question: the state, the instructions and the options sent to the model. */
export interface DecideState {
  state: string;
  instructions: string;
  options: string[];
}

/**
 * Spec §5: one call to the decision model, so a person can read why Flywheel did a thing. `answer` is null when the model
 * was unreachable. `subjectRef` names what the decision was about, such as `comment:<id>`.
 */
export const decisions = flywheel.table(
  "decisions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    decision: text("decision").$type<DecideKind>().notNull(),
    state: jsonb("state").$type<DecideState>().notNull(),
    answer: text("answer"),
    confidence: doublePrecision("confidence"),
    probabilities: jsonb("probabilities").$type<Record<string, number>>(),
    threshold: doublePrecision("threshold").notNull(),
    outcome: text("outcome").$type<DecideOutcome>().notNull(),
    subjectRef: text("subject_ref"),
    /** The backend that answered: `decide_model`, `fake`, or the harness kind. Null when no backend answered. */
    backend: text("backend"),
    createdAt: createdAt(),
  },
  (t) => [
    index("decisions_company_created_idx").on(t.companyId, t.createdAt),
    index("decisions_subject_idx").on(t.companyId, t.subjectRef),
    check("decisions_decision_check", sql`${t.decision} in (${sqlList(DECIDE_KINDS)})`),
    check("decisions_outcome_check", sql`${t.outcome} in (${sqlList(DECIDE_OUTCOMES)})`),
  ],
);

/**
 * Part E1: how many acts of one kind the hold rules of one scope have seen. A rule with a sample of one in N holds the
 * Nth act. The count is per act and per scope, so the rules of one scope with that act share it. Only an act under a
 * rule with a sample adds one. The acts with a sequence of their own, such as a deliverable or a plan, count from their
 * own rows and use no row here.
 *
 * `scope` is the function id of the rule, or `organization` for a rule for every team. A rule change never writes
 * here, so a change and an act never wait on each other's row.
 */
export const actSamples = flywheel.table(
  "act_samples",
  {
    companyId: companyId(),
    act: actKind("act").notNull(),
    scope: text("scope").notNull(),
    seen: integer("seen").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.act, t.scope] })],
);

/** The boss's response to an invitation that lets the team continue. */
export const inboxFeedbackReceipts = flywheel.table(
  "inbox_feedback_receipts",
  {
    requestId: uuid("request_id")
      .notNull()
      .references(() => taskInteractions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    answer: text("answer"),
    outcome: text("outcome").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.requestId, t.userId] })],
);

export const catalogStartReceipts = flywheel.table(
  "catalog_start_receipts",
  {
    companyId: companyId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deliveryKey: uuid("delivery_key").notNull(),
    inputHash: text("input_hash").notNull(),
    result: jsonb("result").$type<SolutionInstantiated>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId, t.deliveryKey] })],
);

/** Subject threads share the task comment stream. A separate recipient preserves the one legacy chat per boss and agent. */
export const inboxSubjects = flywheel.table(
  "inbox_subjects",
  {
    taskId: uuid("task_id")
      .primaryKey()
      .references(() => tasks.id, { onDelete: "cascade" }),
    companyId: companyId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    origin: uuid("origin").notNull(),
    assignmentId: uuid("assignment_id"),
  },
  (t) => [
    unique("inbox_subject_origin_uq").on(t.companyId, t.userId, t.origin),
    foreignKey({ columns: [t.assignmentId], foreignColumns: [tasks.id], name: "inbox_subjects_assignment_id_fkey" }).onDelete("set null"),
  ],
);

export const requestThreads = flywheel.table(
  "request_threads",
  {
    handoff: jsonb("handoff").$type<{
      attemptId: string;
      ownerMessageId: string;
      intent: RequestReplyIntent;
      recovery?: {
        ownerMessageId: string;
        attemptId: string;
        agentId: string;
        deliveries: number;
        lastAt: string;
        generation?: string;
        blocked?: { id: string; lastRunId: string | null; reason: "no_disposition" };
      };
      documentReview?: { submissionId: string; documentId: string; originalRevisionId: string; reviewerRevisionId: string; reviewerRevisionNumber: number; annotationIds: string[] };
      payload?: ApprovePayload;
    }>(),
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    ownerAgentId: uuid("owner_agent_id").references(() => agents.id, { onDelete: "set null" }),
    recipientUserId: uuid("recipient_user_id").references(() => users.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    sourceTaskId: uuid("source_task_id").references(() => tasks.id, { onDelete: "set null" }),
    readCapability: text("read_capability").$type<Capability>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("request_threads_company_id_uq").on(t.companyId, t.id)],
);

export const requestThreadMessages = flywheel.table(
  "request_thread_messages",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    threadId: uuid("thread_id").notNull(),
    sequence: bigint("sequence", { mode: "number" }).generatedAlwaysAsIdentity(),
    sender: jsonb("sender").$type<RequestMessageSender>().notNull(),
    receipt: jsonb("receipt").$type<DecisionReceipt>(),
    sharedDocument: jsonb("shared_document").$type<SharedMessageDocument>(),
    requestFingerprint: text("request_fingerprint"),
    body: text("body").notNull(),
    deliveryKey: uuid("delivery_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ columns: [t.companyId, t.threadId], foreignColumns: [requestThreads.companyId, requestThreads.id], name: "request_message_thread_fk" }).onDelete("cascade"),
    unique("request_message_company_delivery_uq").on(t.companyId, t.deliveryKey),
    index("request_message_product_baseline_idx").on(t.companyId, sql`(${t.receipt}->'baseline'->>'workProductId')`, t.threadId, t.sequence.desc())
      .where(sql`${t.receipt}->'baseline'->>'workProductId' is not null`),
    unique("request_message_thread_sequence_uq").on(t.threadId, t.sequence),
    unique("request_message_thread_id_uq").on(t.threadId, t.id),
  ],
);

export const requestThreadAttempts = flywheel.table(
  "request_thread_attempts",
  {
    id: uuid("id").primaryKey(),
    threadId: uuid("thread_id").notNull(),
    messageId: uuid("message_id").notNull().unique(),
    status: text("status").$type<RequestAttemptStatus>().notNull().default("open"),
    actions: jsonb("actions").$type<RequestThreadAction[]>().notNull(),
    sourceKind: text("source_kind"),
    sourceId: text("source_id"),
    outcome: text("outcome"),
    review: jsonb("review").$type<RequestReviewEvidence>(),
    reviewedDocument: jsonb("reviewed_document").$type<ReviewedDocumentRevision>(),
    closedAt: tz("closed_at"),
  },
  (t) => [
    foreignKey({ columns: [t.threadId, t.messageId], foreignColumns: [requestThreadMessages.threadId, requestThreadMessages.id], name: "request_attempt_message_fk" }).onDelete("cascade"),
    uniqueIndex("request_attempt_open_uq").on(t.threadId).where(sql`${t.status} = 'open'`),
    check("request_attempt_source_pair", sql`(${t.sourceKind} is null) = (${t.sourceId} is null)`),
    check("request_attempt_status", sql`${t.status} in ('open', 'answered', 'accepted', 'refused', 'superseded', 'cancelled')`),
  ],
);

export const requestReviewObligations = flywheel.table(
  "request_review_obligations",
  {
    companyId: companyId(),
    threadId: uuid("thread_id").primaryKey(),
    workProductId: uuid("work_product_id").notNull().references(() => workProducts.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    ownerAgentId: uuid("owner_agent_id").references(() => agents.id, { onDelete: "set null" }),
    revisionId: uuid("revision_id").notNull(),
    interactionId: uuid("interaction_id").notNull(),
    gateKey: text("gate_key"),
    activeGate: text("active_gate"),
    effectKind: text("effect_kind").$type<RequestReviewEvidence["effectKind"]>().notNull(),
    status: text("status").$type<"ready" | "revising" | "approved" | "withdrawn">().notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.companyId, t.threadId], foreignColumns: [requestThreads.companyId, requestThreads.id], name: "request_review_thread_fk" }).onDelete("cascade"),
    uniqueIndex("request_review_active_gate").on(t.companyId, t.workProductId, t.activeGate).where(sql`${t.activeGate} IS NOT NULL`),
    index("request_review_work_product_idx").on(t.companyId, t.workProductId),
    index("request_review_task_idx").on(t.companyId, t.taskId),
    index("request_review_interaction_idx").on(t.companyId, t.interactionId),
    index("request_review_ready_idx").on(t.companyId, t.threadId).where(sql`${t.status} = 'ready'`),
    check("request_review_status", sql`${t.status} in ('ready', 'revising', 'approved', 'withdrawn')`),
  ],
);

/** Agent transmissions can reuse an existing attempt without appending a notification-bearing message. */
export const requestDecisionDeliveries = flywheel.table("request_decision_deliveries", {
  companyId: companyId(),
  deliveryKey: uuid("delivery_key").notNull(),
  threadId: uuid("thread_id").notNull(),
  agentId: uuid("agent_id").notNull(),
  interactionId: uuid("interaction_id").notNull(),
  attemptId: uuid("attempt_id"),
  fingerprint: text("fingerprint").notNull(),
  coverEdit: jsonb("cover_edit").$type<{ previousSubject: string; previousBody: string; subject: string; body: string }>(),
  createdAt: createdAt(),
}, t => [
  primaryKey({ columns: [t.companyId, t.deliveryKey] }),
  foreignKey({ columns: [t.companyId, t.threadId], foreignColumns: [requestThreads.companyId, requestThreads.id], name: "request_delivery_thread_fk" }).onDelete("cascade"),
]);

export const requestThreadCommands = flywheel.table(
  "request_thread_commands",
  {
    companyId: companyId(),
    threadId: uuid("thread_id").notNull(),
    deliveryKey: uuid("delivery_key").notNull(),
    actorUserId: uuid("actor_user_id").notNull(),
    input: jsonb("input").notNull(),
    result: jsonb("result").$type<{ messageId: string | null; attemptId: string | null; status: RequestAttemptStatus | null }>().notNull(),
    wakeId: uuid("wake_id"),
    wakeAttempts: integer("wake_attempts").notNull().default(0),
    nextWakeAt: tz("next_wake_at"),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.deliveryKey] }),
    foreignKey({ columns: [t.companyId, t.threadId], foreignColumns: [requestThreads.companyId, requestThreads.id], name: "request_command_thread_fk" }).onDelete("cascade"),
    index("request_command_wake_due_idx").on(t.nextWakeAt).where(sql`${t.nextWakeAt} is not null`),
  ],
);

export const requestThreadReaders = flywheel.table(
  "request_thread_readers",
  {
    threadId: uuid("thread_id").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    sequence: bigint("sequence", { mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.threadId, t.userId] }),
    foreignKey({ columns: [t.threadId, t.sequence], foreignColumns: [requestThreadMessages.threadId, requestThreadMessages.sequence], name: "request_reader_message_fk" }).onDelete("cascade"),
  ],
);

export const requestThreadSources = flywheel.table(
  "request_thread_sources",
  {
    companyId: companyId(),
    threadId: uuid("thread_id").notNull(),
    sourceKind: text("source_kind").notNull(),
    sourceId: text("source_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.sourceKind, t.sourceId] }),
    foreignKey({ columns: [t.companyId, t.threadId], foreignColumns: [requestThreads.companyId, requestThreads.id], name: "request_source_thread_fk" }).onDelete("cascade"),
    index("request_source_thread_idx").on(t.threadId),
  ],
);

export const requestThreadAttachments = flywheel.table(
  "request_thread_attachments",
  {
    id: uuid("id").primaryKey(),
    messageId: uuid("message_id").notNull().references(() => requestThreadMessages.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
  },
  (t) => [
    unique("request_attachment_message_asset_uq").on(t.messageId, t.assetId),
  ],
);

/** One handling assignment per original feedback event, including direct replies on existing tasks. */
export const feedbackDecisions = flywheel.table("feedback_decisions", {
  id: uuid("id").primaryKey(),
  companyId: companyId(),
  teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
  functionId: uuid("function_id").notNull().references(() => businessFunctions.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  sourceId: text("source_id").notNull(),
  revision: integer("revision").notNull().default(0),
  delivered: integer("delivered").notNull().default(0),
  nextDelivery: tz("next_delivery"),
}, t => [unique("feedback_decision_source_uq").on(t.companyId,t.sourceId), index("feedback_decision_task_idx").on(t.taskId), index("feedback_decision_delivery_idx").on(t.nextDelivery)]);

export const feedbackDecisionRevisions = flywheel.table("feedback_decision_revisions", {
  decisionId: uuid("decision_id").notNull().references(() => feedbackDecisions.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  content: jsonb("content").$type<FeedbackDecisionReport>().notNull(),
  createdAt: createdAt(),
}, t => [primaryKey({columns:[t.decisionId,t.number]})]);

/** Snapshots are immutable. The number on a work product selects its historical field definitions. */
export const workTypeVersions = flywheel.table("work_type_versions", {
  companyId: companyId(),
  typeId: uuid("type_id").notNull().references(() => deliverableTypes.id, { onDelete: "cascade" }),
  version: integer("version").notNull(), fields: jsonb("fields").$type<DeliverableField[]>().notNull(),
  reason: text("reason").notNull(), actorId: uuid("actor_id"), createdAt: createdAt(),
}, t => [primaryKey({columns:[t.typeId, t.version]})]);

export const evidenceTypes = flywheel.table("evidence_types", {
  id: uuid("id").primaryKey(), companyId: companyId(),
  businessFunctionId: uuid("business_function_id").notNull().references(() => businessFunctions.id, {onDelete:"cascade"}),
  key: text("key").notNull(), activeVersion: integer("active_version").notNull().default(1),
}, t => [uniqueIndex("evidence_type_key_uq").on(t.businessFunctionId,t.key)]);

export const evidenceTypeVersions = flywheel.table("evidence_type_versions", {
  id: uuid("id").primaryKey(), companyId: companyId(),
  evidenceTypeId: uuid("evidence_type_id").notNull().references(() => evidenceTypes.id, {onDelete:"cascade"}),
  version: integer("version").notNull(),
  definition: jsonb("definition").$type<EvidenceDefinition>().notNull(),
  reason: text("reason").notNull(), actorId: uuid("actor_id"), createdAt: createdAt(),
}, t => [uniqueIndex("evidence_type_version_uq").on(t.evidenceTypeId,t.version)]);

export const finalStagePolicies = flywheel.table("final_stage_policies", {
  id: uuid("id").primaryKey(), companyId: companyId(),
  typeId: uuid("type_id").notNull().references(() => deliverableTypes.id, {onDelete:"cascade"}),
  // Retiring a stage preserves the historical policy and its observations.
  stageId: uuid("stage_id").notNull(),
  evidenceVersionId: uuid("evidence_version_id").notNull().references(() => evidenceTypeVersions.id, {onDelete:"cascade"}),
  version: integer("version").notNull(), createdAt: createdAt(),
}, t => [uniqueIndex("final_stage_policy_version_uq").on(t.typeId,t.stageId,t.version)]);

export const workProductEvidence = flywheel.table("work_product_evidence", {
  id: uuid("id").primaryKey(), companyId: companyId(),
  businessFunctionId: uuid("business_function_id").notNull().references(() => businessFunctions.id, {onDelete:"cascade"}),
  workProductId: uuid("work_product_id").notNull().references(() => workProducts.id, {onDelete:"cascade"}),
  policyId: uuid("policy_id").notNull().references(() => finalStagePolicies.id, {onDelete:"cascade"}),
  revisionId: uuid("revision_id").references(() => documentRevisions.id),
  observedUrl: text("observed_url"), sourceDocumentRevisionId: uuid("source_document_revision_id").references(() => documentRevisions.id),
  /** Frozen original record when an external or legacy observation is imported. */
  sourceRecord: jsonb("source_record").$type<Record<string, unknown>>(),
  writeResult: jsonb("write_result").$type<{completed:boolean;taskId:string}>(),
  target: jsonb("target").$type<Record<string, string | number | boolean>>().notNull(),
  reporter: text("reporter").notNull(), actorId: uuid("actor_id").notNull(), runId: uuid("run_id"), taskId: uuid("task_id"),
  observedAt: tz("observed_at").notNull(), recordedAt: tz("recorded_at").notNull().defaultNow(),
  values: jsonb("values").$type<Record<string,string|number|boolean>>().notNull(), note: text("note"),
  replacesObservationId: uuid("replaces_observation_id").references((): AnyPgColumn => workProductEvidence.id),
  idempotencyKey: text("idempotency_key").notNull(),
}, t => [uniqueIndex("work_evidence_replay_uq").on(t.workProductId,t.idempotencyKey),
  index("work_evidence_history_idx").on(t.workProductId,t.observedAt,t.recordedAt,t.id)]);

export const workEvidenceTargets = flywheel.table("work_evidence_targets", {
  companyId: companyId(), workProductId: uuid("work_product_id").notNull().references(() => workProducts.id,{onDelete:"cascade"}),
  policyId: uuid("policy_id").notNull().references(() => finalStagePolicies.id,{onDelete:"cascade"}),
  observationId: uuid("observation_id").notNull().references(() => workProductEvidence.id,{onDelete:"cascade"}),
},t => [primaryKey({columns:[t.workProductId,t.policyId]})]);

/** Each external identity claimed under an installed policy belongs to one work product, even after replacement. */
export const workEvidenceClaims = flywheel.table("work_evidence_claims", {
  companyId: companyId(),
  namespace: text("namespace").notNull(),
  identityHash: text("identity_hash").notNull(),
  identity: jsonb("identity").$type<Record<string, string | number | boolean>>().notNull(),
  workProductId: uuid("work_product_id").notNull().references(() => workProducts.id, { onDelete: "cascade" }),
}, t => [
  primaryKey({ columns: [t.companyId, t.namespace, t.identityHash] }),
  index("work_evidence_claims_product_idx").on(t.workProductId),
  check("work_evidence_claim_hash", sql`${t.identityHash} = encode(sha256(convert_to(${t.identity}::text,'UTF8')),'hex')`),
]);

/** Release bytes and resolved installation revisions are retained across activation and rollback. */
export const packageReleases = flywheel.table("package_releases", {
  id: uuid("id").primaryKey(),
  packageId: text("package_id").notNull(),
  version: text("version").notNull(),
  digest: text("digest").notNull(),
  release: jsonb("release").$type<PackageRelease>().notNull(),
  createdAt: createdAt(),
}, t => [uniqueIndex("package_release_identity_uq").on(t.packageId, t.version)]);

export const packageInstallations = flywheel.table("package_installations", {
  id: uuid("id").primaryKey(), companyId: companyId(),
  teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
  businessFunctionId: uuid("business_function_id").notNull().unique().references(() => businessFunctions.id, { onDelete: "cascade" }),
  sources: jsonb("sources").$type<{
    documents: Record<string, string>;
    skills: Record<string, string>;
    routines: Record<string, string>;
    variables: Record<string, string>;
    types?: Record<string, string>;
    measures?: Record<string, string>;
    kpis?: Record<string, string>;
    dashboardBase?: DashboardDefinition | null;
  }>(),
  activeRevisionId: uuid("active_revision_id"),
  createdAt: createdAt(),
});

export const packageInstallationRevisions = flywheel.table("package_installation_revisions", {
  id: uuid("id").primaryKey(),
  installationId: uuid("installation_id").notNull().references(() => packageInstallations.id, { onDelete: "cascade" }),
  releaseId: uuid("release_id").notNull().references(() => packageReleases.id),
  baseRevisionId: uuid("base_revision_id").references((): AnyPgColumn => packageInstallationRevisions.id),
  selection: jsonb("selection").$type<PackageSelection>().notNull(),
  targets: jsonb("targets").$type<Record<string,string>>().notNull(),
  definition: jsonb("definition").$type<EffectiveDefinition>().notNull(),
  createdAt: createdAt(),
});

export const packageApplyReceipts = flywheel.table("package_apply_receipts", {
  companyId: companyId(), requestKey: text("request_key").notNull(),
  actorId: uuid("actor_id").notNull(), inputDigest: text("input_digest").notNull(),
  result: jsonb("result").$type<SolutionInstantiated>().notNull(),
}, t => [primaryKey({ columns: [t.companyId, t.requestKey] })]);

export const packageProvisioningIntents = flywheel.table("package_provisioning_intents", {
  id: uuid("id").primaryKey(),
  revisionId: uuid("revision_id").notNull().references(() => packageInstallationRevisions.id, { onDelete: "cascade" }),
  targetId: text("target_id").notNull(), artifactId: text("artifact_id").notNull(), lockDigest: text("lock_digest").notNull(),
  state: text("state").notNull().default("pending"), createdAt: createdAt(),
}, t => [uniqueIndex("package_provision_intent_uq").on(t.revisionId,t.targetId,t.artifactId)]);

export const packageTargetArtifacts = flywheel.table("package_target_artifacts", {
  targetId: text("target_id").notNull(),
  lockDigest: text("lock_digest").notNull(),
  state: text("state").notNull(),
  attempts: integer("attempts").notNull().default(0),
  leaseId: uuid("lease_id"),
  leaseUntil: tz("lease_until"),
  failure: text("failure"),
  probe: text("probe"),
}, t => [primaryKey({ columns: [t.targetId, t.lockDigest] })]);

export const packageRunRevisions = flywheel.table("package_run_revisions", {
  runId: uuid("run_id").primaryKey().references(() => runs.id, { onDelete: "cascade" }),
  revisionId: uuid("revision_id").notNull().references(() => packageInstallationRevisions.id),
  stageKey: text("stage_key"),
  input: jsonb("input").$type<{
    fields: Record<string, unknown>;
    attachments: { id: string; name: string; sha256: string; bytes: number; contentType: string }[];
  }>(),
});

export const packageSubmissions = flywheel.table("package_submissions", {
  id: uuid("id").primaryKey(),
  companyId: companyId(),
  targetId: text("target_id").notNull(),
  operationId: text("operation_id").notNull(),
  inputDigest: text("input_digest").notNull(),
  jobId: text("job_id"),
  state: text("state").notNull(),
  createdAt: createdAt(),
}, t => [uniqueIndex("package_submission_operation_uq").on(t.companyId,t.targetId,t.operationId)]);

export const packageAccountBindings = flywheel.table("package_account_bindings", {
  installationId: uuid("installation_id").notNull().references(() => packageInstallations.id, { onDelete: "cascade" }),
  slot: text("slot").notNull(),
  targetId: text("target_id").notNull(),
  connectionId: uuid("connection_id").notNull().references(() => toolConnections.id, { onDelete: "cascade" }),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  maxCostCents: integer("max_cost_cents"),
}, t => [
  primaryKey({ columns: [t.installationId, t.slot, t.targetId] }),
  check("package_binding_spend_positive", sql`${t.maxCostCents} is null or ${t.maxCostCents} > 0`),
]);

export const packageRevisionAccountBindings = flywheel.table("package_revision_account_bindings", {
  installationId: uuid("installation_id").notNull().references(() => packageInstallations.id, { onDelete: "cascade" }),
  revisionId: uuid("revision_id").notNull().references(() => packageInstallationRevisions.id, { onDelete: "cascade" }),
  slot: text("slot").notNull(),
  targetId: text("target_id").notNull(),
  connectionId: uuid("connection_id").notNull().references(() => toolConnections.id, { onDelete: "cascade" }),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  maxCostCents: integer("max_cost_cents"),
}, t => [
  primaryKey({ columns: [t.revisionId, t.slot, t.targetId] }),
  check("package_revision_binding_spend_positive", sql`${t.maxCostCents} is null or ${t.maxCostCents} > 0`),
]);

/** Immutable vendored source bytes, independent of any worker's observed software cache. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
export const packageVendoredChunks = flywheel.table("package_vendored_chunks", {
  digest: text("digest").notNull(),
  ordinal: integer("ordinal").notNull(),
  bytes: bytea("bytes").notNull(),
}, table => [primaryKey({ columns: [table.digest, table.ordinal] })]);

const slackDestination = () => ({
  companyId: companyId(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpointId: uuid("endpoint_id").notNull().references(() => chatEndpoints.id, { onDelete: "cascade" }),
  workspaceId: text("workspace_id").notNull(),
  memberId: text("member_id").notNull(),
  dmId: text("dm_id").notNull(),
});

export const slackInboxLinkChallenges = flywheel.table("slack_inbox_link_challenges", {
  ...slackDestination(), tokenHash: text("token_hash").notNull(), createdAt: createdAt(),
}, t => [primaryKey({ columns: [t.companyId, t.userId] })]);

export const slackInboxPreferences = flywheel.table("slack_inbox_preferences", {
  ...slackDestination(), generation: uuid("generation").notNull(), enabledAt: tz("enabled_at").notNull(),
  enabled: boolean("enabled").notNull(), lastError: text("last_error"),
}, t => [primaryKey({ columns: [t.companyId, t.userId] }), unique("slack_inbox_generation_uq").on(t.generation)]);

export const slackInboxMirrors = flywheel.table("slack_inbox_mirrors", {
  ...slackDestination(), id: uuid("id").primaryKey(), generation: uuid("generation").notNull(),
  sourceKind: text("source_kind").$type<"thread" | "task">().notNull(), sourceId: uuid("source_id").notNull(),
  rootTs: text("root_ts"),
}, t => [unique("slack_inbox_source_uq").on(t.generation, t.sourceKind, t.sourceId),
  unique("slack_inbox_dm_thread_uq").on(t.endpointId, t.dmId, t.rootTs)]);

export const slackInboxDeliveries = flywheel.table("slack_inbox_deliveries", {
  id: uuid("id").primaryKey(),
  mirrorId: uuid("mirror_id").notNull().references(() => slackInboxMirrors.id, { onDelete: "cascade" }),
  messageId: uuid("message_id").notNull(),
  sequence: bigint("sequence", { mode: "number" }).generatedAlwaysAsIdentity(),
  state: text("state").$type<"pending" | "sending" | "uncertain" | "sent" | "updating" | "skipped">().notNull().default("pending"),
  slackTs: text("slack_ts"), nextAt: tz("next_at").notNull().defaultNow(), attempts: integer("attempts").notNull().default(0),
  status: text("status"), createdAt: createdAt(),
}, t => [unique("slack_inbox_message_uq").on(t.mirrorId, t.messageId), index("slack_inbox_ready_idx").on(t.state, t.nextAt)]);

/** In-flight, administrator-owned HTTP MCP setup. The sealed payload includes temporary credentials. */
export const customMcpDrafts = flywheel.table("custom_mcp_drafts", {
  id: uuid("id").primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  payload: text("payload").notNull(),
  stateHash: text("state_hash").unique(),
  expiresAt: tz("expires_at").notNull(),
}, (t) => [index("custom_mcp_drafts_expiry_idx").on(t.expiresAt)]);

// One immutable receipt per internally released revision. Never grants an external delivery scope.
export const workProductInternalReleases = flywheel.table("work_product_internal_releases", {
  companyId: companyId(),
  workProductId: uuid("work_product_id").notNull().references(() => workProducts.id, {onDelete:"cascade"}),
  itemKey: text("item_key").notNull(),
  revisionId: uuid("revision_id").primaryKey().references(() => documentRevisions.id, {onDelete:"cascade"}),
  sourceRevisionId: uuid("source_revision_id").notNull().references(() => documentRevisions.id, {onDelete:"cascade"}),
  manifestRevisionId: uuid("manifest_revision_id").notNull().references(() => documentRevisions.id, {onDelete:"cascade"}),
  reviewRevisionId: uuid("review_revision_id").notNull().references(() => documentRevisions.id, {onDelete:"cascade"}),
  approvalId: uuid("approval_id").notNull().references(() => taskInteractions.id, {onDelete:"cascade"}),
  releasedBy: uuid("released_by").notNull(),
  createdAt: createdAt(),
}, t => [uniqueIndex("internal_release_approval_item").on(t.approvalId,t.itemKey),
  index("internal_release_item").on(t.companyId,t.itemKey)]);

// A producer owns changes. A reference includes a specific approved revision
// in a different task's review without conferring any rights on that task.
export const taskResults = flywheel.table("task_results", {
  companyId: companyId(),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  resultKey: text("result_key").notNull(),
  workProductId: uuid("work_product_id").notNull().references(() => workProducts.id, { onDelete: "cascade" }),
  bindingKind: text("binding_kind").$type<"producer" | "reference">().notNull(),
  referencedRevisionId: uuid("referenced_revision_id").references(() => documentRevisions.id),
}, t => [
  primaryKey({ columns: [t.companyId, t.taskId, t.resultKey] }),
  unique("task_results_member").on(t.taskId, t.workProductId),
  uniqueIndex("task_results_producer").on(t.workProductId).where(sql`${t.bindingKind} = 'producer'`),
  index("task_results_product").on(t.workProductId),
  check("task_results_kind", sql`(${t.bindingKind} = 'producer' and ${t.referencedRevisionId} is null) or
    (${t.bindingKind} = 'reference' and ${t.referencedRevisionId} is not null)`),
]);

export const workProductRevisionSources = flywheel.table("work_product_revision_sources", {
  companyId: companyId(),
  outputRevisionId: uuid("output_revision_id").notNull().references(() => documentRevisions.id, { onDelete: "cascade" }),
  ordinal: integer("ordinal").notNull(),
  sourceRevisionId: uuid("source_revision_id").notNull().references(() => documentRevisions.id),
}, t => [
  primaryKey({ columns: [t.outputRevisionId, t.ordinal] }),
  unique("revision_source_once").on(t.outputRevisionId, t.sourceRevisionId),
  check("revision_source_valid", sql`${t.ordinal} >= 0 and ${t.outputRevisionId} <> ${t.sourceRevisionId}`),
]);

/** Worker-owned inventory, including CLI versions during a rolling deployment. */
export const harnessRuntimes = flywheel.table("harness_runtimes", {
  id: text("id").primaryKey(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
  inventory: jsonb("inventory").$type<DetectedHarnessList>().notNull(),
  pathInstallations: jsonb("path_installations").$type<Record<string, DetectedHarness>>().notNull().default({}),
  revisions: jsonb("revisions").$type<Record<string, string>>().notNull(),
});

/** A separate refresh lease per observation keeps model and release failures independent. */
export const harnessObservations = flywheel.table("harness_observations", {
  id: text("id").primaryKey(),
  runtimeId: text("runtime_id").notNull().references(() => harnessRuntimes.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
  kind: text("kind").$type<DetectedHarnessKind>().notNull(),
  installation: text("installation").$type<"default" | "path">().notNull().default("default"),
  operation: text("operation").$type<"release" | "models">().notNull(),
  scope: text("scope").notNull(),
  version: text("version"),
  nextCheck: timestamp("next_check", { withTimezone: true }).notNull().defaultNow(),
  lease: uuid("lease"),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }),
  succeededAt: timestamp("succeeded_at", { withTimezone: true }),
  result: jsonb("result").$type<Partial<Pick<DetectedHarness, "releaseCheck" | "modelCheck" | "models" | "path" | "version">>>(),
  failed: boolean("failed").notNull().default(false),
}, (t) => [
  index("harness_observations_due").on(t.runtimeId, t.nextCheck),
  check("harness_observations_owner", sql`(${t.operation} = 'release' AND ${t.companyId} IS NULL AND ${t.agentId} IS NULL) OR (${t.operation} = 'models' AND ${t.companyId} IS NOT NULL)`),
]);
