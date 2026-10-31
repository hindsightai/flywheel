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
import type { AgentHarness, AgentPermissions, ApprovalEffect, ApprovalSubject, BlockedReasonParams, CaseAsk, ChatCapabilities, CompanySettingsInput, DeliverableField, HeartbeatPolicy, RunEffects, RunMarks, RunUsage, RuleSetting, SourceTrust, StopSetting } from "@hindsight-os/shared";

export const hos = pgSchema("hindsight_os");

// Enums (one Postgres type each, inside the schema).
export const actorKind = hos.enum("actor_kind", ["agent", "user", "system"]);
/**
 * What a person may do, in the five levels the product distinguishes.
 *
 * `operator` and `viewer` sit between `admin` and `member` deliberately: `operator` is somebody who runs the
 * work — answers decisions, resumes agents, retries runs — without being able to change who may do what, and
 * `viewer` can read everything and change nothing. Before P6b these two had nowhere to live and every person
 * was effectively an owner, because the column was read by nothing.
 *
 * Kept in step with MEMBER_ROLES in packages/shared/src/domain/roles.ts; the migrate test checks the type
 * against it, so a value added on one side and not the other fails the suite.
 */
export const memberRole = hos.enum("member_role", ["owner", "admin", "operator", "viewer", "member"]);
/** Kept in step with AGENT_ROLES in packages/shared/src/domain/roles.ts (the migrate test checks the enum against it). */
export const agentRole = hos.enum("agent_role", ["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general", "supervisor"]);
// `draft` stays: dropping a Postgres enum value needs a type rebuild. Migration 0001 cleared the rows and nothing writes it.
export const agentStatus = hos.enum("agent_status", ["draft", "active", "paused", "retired", "pending_approval"]);
export const documentOwnerKind = hos.enum("document_owner_kind", ["company", "agent", "task", "routine", "pipeline", "case"]);
export const documentFormat = hos.enum("document_format", ["markdown"]);
export const projectStatus = hos.enum("project_status", ["planned", "active", "completed", "cancelled"]);
/** D5: how a project is scheduled. `asap` is the default; `by_date` holds a day the world fixed; `recurring` repeats. */
export const projectScheduleKind = hos.enum("project_schedule_kind", ["asap", "by_date", "recurring"]);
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
  // ---- P5a secrets and tool access ----
  // Both labels are added by 0008 and first written by application code (Task 9, Task 5): the migrator runs one
  // transaction, so a label cannot be used by data or a default in the file that adds it.
  "tool_call",
  "secret_proposal",
  // ---- P10a the Chief of Staff ----
  // Added by 0053 and first written by application code: same one-transaction rule, so nothing in 0053 uses it.
  "key_result_edited",
]);
export const hindsightEntityKind = hos.enum("hindsight_entity_kind", ["company", "agent", "task", "comment", "project", "document"]);
export const hindsightKind = hos.enum("hindsight_kind", ["document", "memory", "operation", "attachment", "mental_model", "directive", "knowledge_page"]);

// ---- P2 runtime core ----
export const wakeReason = hos.enum("wake_reason", [
  "assigned", "reassigned", "commented", "mentioned", "children_completed", "continuation", "dependency_cleared", "reopened", "cancelled",
  "approval_approved", "checked_out", "scheduled", "timer", "manual", "retry", "recovery",
  /** P3: the answer-delivery wake. A real ALTER TYPE in 0006; P2 reserved `approval_approved` and nothing else. */
  "question_answered",
  /** P7: the supervisor agent is woken with a brief of what looks stuck. Added by 0047. */
  "supervision",
  /** Someone other than the assignee closed the task while a deliverable filed from it is open. Added by 0009. */
  "task_closed_by_other",
]);
export const wakeStatus = hos.enum("wake_status", ["pending", "claimed", "coalesced", "deferred", "refused", "done"]);
export const runStatus = hos.enum("run_status", ["queued", "running", "completed", "failed", "cancelled", "scheduled_retry"]);
export const runScope = hos.enum("run_scope", ["company", "task"]);
export const runEventKind = hos.enum("run_event_kind", ["status", "system", "assistant", "tool_use", "tool_result", "stderr", "usage", "adapter", "watchdog", "effect", "comment_delivered", "log"]);
export const logStream = hos.enum("log_stream", ["stdout", "stderr", "system"]);
export const watchdogDecisionKind = hos.enum("watchdog_decision_kind", ["snooze", "dismiss", "kill"]);
export const queuedCommentMode = hos.enum("queued_comment_mode", ["steer", "interrupt"]);
export const queuedCommentStatus = hos.enum("queued_comment_status", ["queued", "delivered", "discarded"]);
export const blockerResolution = hos.enum("blocker_resolution", ["wake_admitted", "run_advanced", "operator", "superseded", "supervisor"]);

// ---- P3 governance and money ----
/** `tool_action` is an approval-gated tool call, first written by application code. */
export const approvalKind = hos.enum("approval_kind", ["hire_agent", "generic", "tool_action"]);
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
export const costStatus = hos.enum("cost_status", ["reported", "estimated", "unpriced", "included"]);
/** `supervisor` (0047): a pause the supervisor agent made, which only it may lift — an operator's `manual` pause is out of its reach by construction. */
export const pauseReason = hos.enum("pause_reason", ["manual", "budget", "supervisor"]);
export const supervisorActionKind = hos.enum("supervisor_action_kind", [
  "retried", "reconciled", "released_and_rewoke", "waited_and_rewoke",
  // P7 (0047): what the supervisor agent does, through the ordinary door.
  "paged", "woke_with_instructions", "paused", "resumed", "cleared_error", "cancelled_run", "retried_run", "force_released", "raised_budget", "reassigned", "finding",
]);

// ---- P5a secrets and tool access ----
export const secretScope = hos.enum("secret_scope", ["company", "user"]);
export const secretVersionStatus = hos.enum("secret_version_status", ["current", "superseded", "revoked"]);
export const secretProposalStatus = hos.enum("secret_proposal_status", ["pending", "approved", "rejected", "expired"]);
export const toolRiskLevel = hos.enum("tool_risk_level", ["read", "write", "destructive"]);
export const toolPolicyType = hos.enum("tool_policy_type", ["allow", "block", "require_approval", "rate_limit", "trust_rule"]);
export const toolInvocationStatus = hos.enum("tool_invocation_status", ["pending", "awaiting_approval", "denied", "executing", "succeeded", "failed", "rate_limited"]);

// ---- P6b W1 identity ----
export const verificationPurpose = hos.enum("verification_purpose", ["email", "password_reset"]);
export const inviteType = hos.enum("invite_type", ["company_join", "bootstrap_ceo"]);
export const joinRequestKind = hos.enum("join_request_kind", ["human", "agent", "both"]);
export const joinRequestStatus = hos.enum("join_request_status", ["pending", "approved", "rejected"]);
export const instanceRole = hos.enum("instance_role", ["instance_admin"]);
export const cliAuthStatus = hos.enum("cli_auth_status", ["pending", "approved", "cancelled", "expired", "collected"]);

// ---- P6b W2 instance ----
export const backupStatus = hos.enum("backup_status", ["running", "succeeded", "failed"]);

// ---- P6b W3 inbox and announcements ----
export const inboxAgentMode = hos.enum("inbox_agent_mode", ["open", "allowlist", "muted"]);
export const resourceKind = hos.enum("resource_kind", ["project", "agent"]);

// ---- P6b W4 labels, attachments, folders, assets ----
export const folderKind = hos.enum("folder_kind", ["tasks", "documents", "artifacts", "routines", "cases", "skills"]);

// ---- P6b W6 artifacts ----
export const artifactKind = hos.enum("artifact_kind", ["image", "video", "document", "text", "file"]);

// ---- P6b W7 conversations ----
export const conversationState = hos.enum("conversation_state", ["waiting", "answered"]);

// ---- P6b W8 status cards ----
export const statusCardState = hos.enum("status_card_state", ["active", "paused", "error"]);
export const summaryScopeKind = hos.enum("summary_scope_kind", ["company", "project", "agent"]);

// ---- P6b W13 plugins ----
/** Where a plugin stands. `error` is a lifecycle hook that failed: the plugin is off and the manager says why. */
export const pluginStatus = hos.enum("plugin_status", ["installed", "enabled", "disabled", "error"]);
export const pluginJobRunStatus = hos.enum("plugin_job_run_status", ["queued", "running", "succeeded", "failed", "timed_out", "cancelled"]);
export const pluginLogLevel = hos.enum("plugin_log_level", ["debug", "info", "warn", "error"]);
export const pluginDeliveryStatus = hos.enum("plugin_delivery_status", ["received", "handled", "rejected", "failed"]);
export const pluginLifecycleEvent = hos.enum("plugin_lifecycle_event", ["install", "enable", "disable", "upgrade", "uninstall"]);
/** P6b W14: where an import stands. A preview is a job too, so the apply can name the preview it was shown. */
export const importJobStatus = hos.enum("import_job_status", ["previewed", "applied", "failed"]);

// ---- P6b W12 skills ----
/** Where a skill came from. `authored` here, `catalog` shipped with the product, `source` pulled from a git repository. */
export const skillOrigin = hos.enum("skill_origin", ["authored", "catalog", "source"]);
/** How a test run of a skill ended. */
export const skillTestStatus = hos.enum("skill_test_status", ["queued", "running", "passed", "failed", "cancelled"]);

// ---- P6b W11 cases and pipelines ----
/**
 * Where a case is in its life, separately from which stage it sits in.
 *
 * A stage says what is being done; this says whether anything is. A case can be `open` in the last stage of a
 * pipeline and `resolved` in the first, and conflating the two would make "how many are we working on" a
 * question about the pipeline's shape rather than about the work.
 */
export const caseStatus = hos.enum("case_status", ["open", "resolved", "cancelled"]);
/** What happened to a case, as its timeline records it. */
export const caseEventKind = hos.enum("case_event_kind", ["created", "transitioned", "claimed", "released", "blocked", "unblocked", "resolved", "reopened", "note", "automation", "linked", "unlinked"]);
/** How one stage automation attempt ended. */
export const automationOutcome = hos.enum("automation_outcome", ["ran", "skipped", "failed"]);

// ---- P6b W10 routines ----
/** How a routine starts: on a clock this instance keeps, or on a request from outside it. */
export const routineTriggerKind = hos.enum("routine_trigger_kind", ["schedule", "public"]);
/** What started one run of it. `manual` is somebody pressing Run now; `test` is a fire that materialises nothing. */
export const routineRunTrigger = hos.enum("routine_run_trigger", ["schedule", "public", "manual", "test"]);
/**
 * How the run ended.
 *
 * `materialised` wrote a task. `skipped` is a fire that was correct to do nothing about — the routine is off,
 * or the previous task it made is still open and a second would be noise. `refused` is a fire that should have
 * produced a task and could not, and it carries the sentence saying why.
 */
export const routineRunOutcome = hos.enum("routine_run_outcome", ["materialised", "skipped", "refused"]);
/** What a firing does while the last task the routine made is still open. `skip` is what `skip_when_open` did. */
export const routineOnOverlap = hos.enum("routine_on_overlap", ["skip", "queue_one", "queue_all"]);
/** What a routine does with the times it missed while it was off. */
export const routineOnMissed = hos.enum("routine_on_missed", ["skip", "catch_up"]);

// ---- P6b W9 decisions ----
export const decisionStatus = hos.enum("decision_status", ["open", "decided", "dismissed", "cancelled"]);
export const decisionUrgency = hos.enum("decision_urgency", ["whenever", "soon", "now"]);

// ---- P10b: OKRs that hold ----
/** An assumption stays `open` until a finding confirms or refutes it; the row keeps which, so a refuted one is not quietly forgotten. */
export const assumptionStatus = hos.enum("assumption_status", ["open", "confirmed", "refuted"]);
/** An ask for an account: `pending` until the operator connects it or says no. */
export const accessRequestStatus = hos.enum("access_request_status", ["pending", "connected", "declined"]);

// ---- P2: teams, business functions, and what they promise ----
/**
 * Where a business function stands.
 *
 * `setting_up` is a function whose starting work is still owed to a person, so the screen says what it waits on
 * rather than drawing numbers nothing has filled yet.
 */
export const businessFunctionStatus = hos.enum("business_function_status", ["setting_up", "running", "paused"]);
/** Which timing shape a commitment holds. One table, so the kind says which columns carry a value. */
export const commitmentKind = hos.enum("commitment_kind", ["clock_slot", "rate", "response_window"]);
/** How one clock slot ended. A skipped slot keeps its reason and is never made up. */
export const commitmentSlotStatus = hos.enum("commitment_slot_status", ["filled", "skipped"]);

// ---- P3: the fact store and the KPIs ----
/**
 * What read a number.
 *
 * Kept in step with REPORT_SOURCES in packages/shared/src/api/solutions.ts; the migrate test checks the type
 * against it, so a value added on one side and not the other fails the suite. `browser` is a machine reading a
 * rendered page: more trustworthy than an agent's word, less trustworthy than an API.
 */
export const reportSource = hos.enum("report_source", ["connector", "count", "agent", "browser"]);
/** What a number is measured in. The screen formats on this, so a percent never renders as a count. */
export const measureUnit = hos.enum("measure_unit", ["count", "percent", "money_cents", "seconds"]);
/** How the facts in a KPI's window become one number. */
export const kpiCombine = hos.enum("kpi_combine", ["latest", "sum", "average", "ratio"]);

// ---- P5: stops ----
/**
 * How often an act waits for a person.
 *
 * Kept in step with STOP_SETTINGS in packages/shared/src/api/solutions.ts; the migrate test checks the type
 * against it, so a value added on one side and not the other fails the suite.
 */
export const stopSetting = hos.enum("stop_setting", ["every_one", "a_sample", "never"]);

// ---- Rules ----
/**
 * The acts the server can hold for a rule. Kept in step with ACT_KINDS in packages/shared/src/domain/guardrails.ts.
 * The migrate test checks the type against it.
 */
export const actKind = hos.enum("act_kind", [
  "send_out_deliverable",
  "outside_tool_write",
  "message_many",
  "spend",
  "delete_outside",
  "account_change",
  "accept_terms",
  "new_kind_of_act",
  "hire_agent",
]);
/** Kept in step with RULE_SOURCES in packages/shared/src/api/rules.ts. The migrate test checks it. */
export const ruleSource = hos.enum("rule_source", ["entry", "guardrail", "person", "proposed"]);
/** Kept in step with RULE_STATUSES in packages/shared/src/api/rules.ts. The migrate test checks it. */
export const ruleStatus = hos.enum("rule_status", ["active", "proposed", "dropped"]);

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
 * A person.
 *
 * `email` stays nullable, which looks wrong for an auth table and is not: the local operator that `pnpm dev`
 * seeds has no email and never signs in, and making the column required would mean the one-command install
 * needed an address before it could start. A real account always has one — the sign-up contract requires it —
 * and the partial unique index below is what stops two accounts sharing it. Case is not an identity: the index
 * is on `lower(email)`, so `A@b.com` and `a@b.com` are the same person.
 *
 * `slug` is the handle in `/u/:slug`. It is required and unique for everybody including the seeded operator,
 * so a profile URL exists before anyone has signed in.
 */
export const users = hos.table(
  "users",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    displayName: text("display_name").notNull(),
    email: text("email"),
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

export const companies = hos.table(
  "companies",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    mission: text("mission").notNull().default(""),
    /**
     * The input shape, not the parsed one: a key added to the settings after a row was written is absent from
     * that row's JSON until its next write, and the server fills the default on read (`settingsOf`). Typing the
     * column as the parsed shape would promise a key the column does not hold.
     */
    settings: jsonb("settings").$type<CompanySettingsInput>().notNull(),
    taskKey: text("task_key").notNull(),
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    /**
     * P6b W11: the next number for a case that belongs to no pipeline.
     *
     * Its own counter rather than sharing the task one, because the two produce different identifiers —
     * `ACME-7` is a task and `CASE-7` is a case — and a shared counter would leave gaps in both sequences
     * that read as deleted work.
     */
    nextCaseNumber: integer("next_case_number").notNull().default(1),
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
    /** Paperclip's agents.lastHeartbeatAt: the last timer consideration; the next check-in is derived as lastCheckInAt + intervalSec. */
    lastCheckInAt: tz("last_check_in_at"),
    /**
     * P10c R20: a temporary agent. The company hires it for one project and retires it when that project closes.
     * Null for every permanent agent. No new role and no new claims: a temp is a lifespan, not a kind of worker.
     */
    hiredForProjectId: uuid("hired_for_project_id").references((): AnyPgColumn => projects.id, { onDelete: "set null" }),
    /**
     * P2: the team this agent works in. Null for an agent nobody put in one.
     *
     * The only thing that grouped agents before this was `reportsToAgentId`, which is who they answer to and not
     * where they sit. The rail reads this, so it is a column rather than a derived walk up the reporting chain.
     */
    teamId: uuid("team_id").references((): AnyPgColumn => teams.id, { onDelete: "set null" }),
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
    leadKind: actorKind("lead_kind"),
    leadId: uuid("lead_id"),
    startDate: date("start_date"),
    targetDate: date("target_date"),
    /**
     * D5: how this project is scheduled.
     *
     * Every row that predates this phase takes the default. A row carrying a target date is restated as
     * `by_date` by the same migration, because somebody had already chosen that day.
     */
    scheduleKind: projectScheduleKind("schedule_kind").notNull().default("asap"),
    /** P10c R9/R10: the project this one is part of. One level only; the service refuses a parent that has a parent. */
    parentProjectId: uuid("parent_project_id").references((): AnyPgColumn => projects.id, { onDelete: "set null" }),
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
     * Three columns rather than a parallel message store, which is how Paperclip models both a direct chat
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
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("tasks_company_identifier_unique").on(t.companyId, t.identifier),
    index("tasks_company_status_idx").on(t.companyId, t.status),
    index("tasks_company_project_idx").on(t.companyId, t.projectId),
    index("tasks_parent_idx").on(t.parentTaskId),
    index("tasks_company_blocked_idx").on(t.companyId, t.blockedReasonCode),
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
    /**
     * P2: what saying yes does. `{ kind: "publish_deliverable", caseId }` is the only shape so far. Null is an
     * approval that materialises nothing, which is every approval written before this column.
     */
    effect: jsonb("effect").$type<ApprovalEffect>(),
    /**
     * Where the effect got to: `pending`, `done` or `failed`.
     *
     * Separate from `status` because publishing can fail after the row says approved. A `tool_action` approval
     * already settles with `failed` and tells the agent why; a `generic` approval had no way to say it, so the
     * row read as approved while nothing went out.
     */
    effectState: text("effect_state"),
    /** Why the effect failed, in the sentence the person reads. Null while it has not. */
    effectError: text("effect_error"),
    /**
     * Task 6.2: how many times a person sent this approval back for a change.
     *
     * A resubmit sets `status` back to `pending` and clears the decision, so the row alone forgets the request.
     * This count stays. The share "approved with no change" reads it.
     */
    revisionsRequested: integer("revisions_requested").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("approvals_company_status_idx").on(t.companyId, t.status, t.kind),
    actorPair("approvals_requested_by_pair", t.requestedByKind, t.requestedById),
    actorPair("approvals_decided_by_pair", t.decidedByKind, t.decidedById),
    /** Three states and nothing else. An approval with no effect has no state either. */
    check("approvals_effect_state", sql`${t.effectState} is null or ${t.effectState} in ('pending', 'done', 'failed')`),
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
    /** P7: the supervisor agent's finding this act belongs to, when it made one. */
    findingId: uuid("finding_id"),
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

export const companySecretVersions = hos.table(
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

export const companySecretBindings = hos.table(
  "company_secret_bindings",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    scope: secretScope("scope").notNull().default("company"),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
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

export const companySecretProposals = hos.table(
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

export const secretAccessEvents = hos.table(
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

export const secretProviderConfigs = hos.table(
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

export const userSecretDefinitions = hos.table(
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

export const toolApplications = hos.table(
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

export const toolConnections = hos.table(
  "tool_connections",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    /**
     * `restrict`, so the database itself refuses to delete an application that still has connections. Paperclip
     * uses `no action` to let a company cascade past it; our `companies` cascade reaches both tables in one
     * statement too, and `restrict` is checked per row — so the application delete route deletes the connections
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
export const aggregatorAccounts = hos.table(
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

export const toolCatalogEntries = hos.table(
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

export const toolProfiles = hos.table(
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

export const toolProfileEntries = hos.table(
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

export const toolProfileBindings = hos.table(
  "tool_profile_bindings",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => toolProfiles.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    /** Null for the company binding; an agent id or a project id otherwise. */
    targetId: uuid("target_id"),
    priority: integer("priority").notNull().default(100),
    createdAt: createdAt(),
  },
  (t) => [
    check("tool_profile_bindings_target", sql`(${t.targetType} = 'company' and ${t.targetId} is null) or (${t.targetType} in ('agent', 'project') and ${t.targetId} is not null)`),
    uniqueIndex("tool_profile_bindings_target_profile_uq").on(t.companyId, t.targetType, t.targetId, t.profileId),
    index("tool_profile_bindings_target_idx").on(t.companyId, t.targetType, t.targetId),
  ],
);

export const toolPolicies = hos.table(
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

export const connectionGrants = hos.table(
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

export const connectionGrantDelegations = hos.table(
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

export const toolInvocations = hos.table(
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
    argumentsHash: text("arguments_hash").notNull(),
    /** Keys and byte count. The arguments themselves are never stored. */
    argumentsSummary: jsonb("arguments_summary").$type<{ keys: string[]; bytes: number }>(),
    catalogVersionHash: text("catalog_version_hash"),
    resultBytes: integer("result_bytes"),
    errorCode: text("error_code"),
    latencyMs: integer("latency_ms"),
    startedAt: tz("started_at"),
    completedAt: tz("completed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tool_invocations_company_created_idx").on(t.companyId, t.createdAt),
    index("tool_invocations_run_idx").on(t.companyId, t.runId),
    index("tool_invocations_connection_idx").on(t.companyId, t.connectionId, t.createdAt),
  ],
);

export const toolCallEvents = hos.table(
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

export const toolActionRequests = hos.table(
  "tool_action_requests",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    invocationId: uuid("invocation_id")
      .notNull()
      .references(() => toolInvocations.id, { onDelete: "cascade" }),
    approvalId: uuid("approval_id").references(() => approvals.id, { onDelete: "set null" }),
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
     * Paperclip calls its equivalent `signedArguments`; ours is literally the sealed arguments, and the signature
     * is the separate `signature` column below.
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

export const toolRateLimitCounters = hos.table(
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

export const toolRuntimeSlots = hos.table(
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

export const toolStdioTemplates = hos.table(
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
export const toolAuditEvents = hos.table(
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
export const toolMcpGateways = hos.table(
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
export const toolMcpGatewayTokens = hos.table(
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
export const toolMcpGatewaySessions = hos.table(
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
 * A named place work runs. Company-scoped, unlike Paperclip's instance-level `environments`, because instance
 * admins need real users (P6) and company-scoping now means P6 adds a nullable column rather than re-parenting.
 */
export const environments = hos.table(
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
export const environmentLeases = hos.table(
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
export const chatEndpoints = hos.table(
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
    /**
     * The credential the channel speaks with, and null where the provider issues no such thing.
     *
     * Nullable because a GitHub App has none at all: it signs a short assertion with the private key below and
     * trades that for an installation token good for an hour. A non-null value here for one would have to name
     * some other credential under a column that says "bot token", which is exactly the sort of thing a later
     * reader acts on.
     */
    botTokenSecretKey: text("bot_token_secret_key"),
    /**
     * What this provider's inbound requests are checked against — Slack's signing secret, Discord's Ed25519 public
     * key, the secret token Telegram hands back to us, AgentMail's webhook secret, GitHub's webhook secret — and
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
     * GitHub only: the vault key naming the App's private key.
     *
     * The key *is* the credential — it signs the assertion an installation token is traded for — and it is bound
     * to `connection_id` exactly as Slack's bot token is. A column of its own rather than reusing
     * `bot_token_secret_key`, because a PEM under a column called "bot token" is a lie a later reader would act on.
     */
    appPrivateKeySecretKey: text("app_private_key_secret_key"),
    /** GitHub only: the App's own numeric id, which its assertion is issued by. Public, and not a credential. */
    providerAppId: text("provider_app_id"),
    /**
     * GitHub only: `all` or `selected`, as GitHub reported it when the installation was read back. A cache of
     * GitHub's own answer, kept so a page can say which without a call; the repository list itself is not stored.
     */
    repositorySelection: text("repository_selection"),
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
    check("chat_endpoints_provider", sql`${t.provider} in ('slack', 'discord', 'telegram', 'teams', 'email', 'github')`),
    check("chat_endpoints_status", sql`${t.status} in ('draft', 'active', 'paused', 'attention', 'archived')`),
    check("chat_endpoints_repository_selection", sql`${t.repositorySelection} is null or ${t.repositorySelection} in ('all', 'selected')`),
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
export const chatExternalPrincipals = hos.table(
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
    check("chat_external_principals_provider", sql`${t.provider} in ('slack', 'discord', 'telegram', 'teams', 'email', 'github')`),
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
export const chatIdentityLinks = hos.table(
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
export const chatConversations = hos.table(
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
export const chatDeliveries = hos.table(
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
      sql`${t.outcomeCode} is null or ${t.outcomeCode} in ('delivered', 'at_mention_required', 'unlinked_person_refused', 'direct_messages_refused', 'group_chats_refused', 'endpoint_not_active', 'author_is_a_bot', 'unsupported_event', 'foreign_installation')`,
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
export const chatMessageLinks = hos.table(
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
// reads rows. Paperclip reaches the same conclusion with `tool_connection_app_snapshots` and `_syncs`.

/**
 * One observation: at `checkedAt`, this aggregator account held these accounts for this service.
 *
 * Never a secret. An account here is an id, an alias the human chose, and a status — the things a card shows so
 * an operator can tell *which* Google account is authorized. The credential itself stays in the vault.
 *
 * Scoped by `userId` **and** `credentialKey`, which is the part worth not simplifying away. An authorization
 * belongs to the person whose credential saw it: today `localOperatorResolver` returns one operator so the scope
 * is a formality, but real auth (P6b) arrives into a table that already knows whose observation this was, rather
 * than one that shows a colleague's authorizations on everyone's cards. `credentialKey` is a fingerprint of the
 * credential that made the observation, so swapping the aggregator key invalidates what the old one saw instead
 * of presenting it as current.
 */
export const connectorAppSnapshots = hos.table(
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
export const connectorAppSyncs = hos.table(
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
export const publicMcpClients = hos.table(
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
export const publicMcpRequests = hos.table(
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
export const publicMcpGrants = hos.table(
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
export const publicMcpTokens = hos.table(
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

// ---- P6b W1: real users, sessions, invites, roles and keys ----

/**
 * The password, and only ever its derived form.
 *
 * Separate from `users` for one reason that is worth the extra join: `SELECT * FROM users` happens in dozens of
 * places and a hash that travels with every one of them is a hash that eventually gets logged, serialised into a
 * response, or written into an export bundle. Keeping it in its own table makes reading it a deliberate act.
 *
 * `password_hash` holds a scrypt output with its parameters and salt encoded in the string. There is no column
 * for the password itself and no endpoint anywhere returns this row.
 */
export const userCredentials = hos.table("user_credentials", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  passwordUpdatedAt: tz("password_updated_at").notNull().defaultNow(),
  createdAt: createdAt(),
});

/**
 * A sign-in, stored the way every other bearer value in this schema is stored: the sha256 of the token and
 * nothing else, so a database copy cannot be replayed as a login.
 *
 * `revoked_at` rather than a delete, because "who was signed in when this happened" is a question an audit asks
 * about sessions that have since ended. Expiry and revocation are different facts and both are kept.
 */
export const sessions = hos.table(
  "sessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: tz("expires_at").notNull(),
    revokedAt: tz("revoked_at"),
    lastSeenAt: tz("last_seen_at"),
    userAgent: text("user_agent"),
    createdIp: text("created_ip"),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expiry_idx").on(t.expiresAt)],
);

/**
 * A one-time proof: an email confirmation, a password reset, anything that is "present this value once, before
 * it expires". The value is hashed like every other token here, and `consumed_at` is what makes it one-time —
 * a second presentation finds the row already spent rather than finding nothing, which is the difference
 * between "this link was used" and "this link never existed".
 */
export const verifications = hos.table(
  "verifications",
  {
    id: uuid("id").primaryKey(),
    purpose: verificationPurpose("purpose").notNull(),
    identifier: text("identifier").notNull(),
    valueHash: text("value_hash").notNull().unique(),
    expiresAt: tz("expires_at").notNull(),
    consumedAt: tz("consumed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("verifications_identifier_idx").on(t.purpose, t.identifier)],
);

/**
 * An invitation to join, in the two kinds the product has: `company_join` for an ordinary member, and
 * `bootstrap_ceo` for the first-run flow where accepting the invite is what brings a company's first agent into
 * existence.
 *
 * `company_id` is nullable because a `bootstrap_ceo` invite can be minted before the company exists.
 *
 * `email` is advisory, not an authentication factor. The token is the authority; the email is who we expected to
 * present it, and the landing page uses it to prefill. Treating it as a factor would mean an invite could be
 * defeated by typing somebody else's address.
 */
export const invites = hos.table(
  "invites",
  {
    id: uuid("id").primaryKey(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    type: inviteType("type").notNull(),
    email: text("email"),
    role: memberRole("role").notNull().default("member"),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: tz("expires_at").notNull(),
    acceptedAt: tz("accepted_at"),
    acceptedByUserId: uuid("accepted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    revokedAt: tz("revoked_at"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("invites_company_idx").on(t.companyId),
    check("invites_company_required", sql`${t.type} = 'bootstrap_ceo' or ${t.companyId} is not null`),
  ],
);

/**
 * Somebody asking to be let in, rather than being invited. `kind` is what they are asking for: a seat for
 * themselves, a key for an agent they run, or both — the three cases Paperclip's queue distinguishes, because
 * approving a person and approving a piece of software are not the same decision.
 */
export const joinRequests = hos.table(
  "join_requests",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    kind: joinRequestKind("kind").notNull(),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    note: text("note").notNull().default(""),
    status: joinRequestStatus("status").notNull().default("pending"),
    decidedAt: tz("decided_at"),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("join_requests_company_status_idx").on(t.companyId, t.status),
    unique("join_requests_one_open").on(t.companyId, t.requestedByUserId, t.status),
  ],
);

/**
 * Instance-wide authority, which is deliberately not a column on `users`.
 *
 * A row here is the whole grant, so revoking it is a delete and there is no "was admin, now false" state to get
 * wrong. The only value today is `instance_admin`; it is an enum rather than a boolean so a second instance-wide
 * role does not require a migration that rewrites the first one.
 */
export const instanceUserRoles = hos.table(
  "instance_user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: instanceRole("role").notNull(),
    grantedAt: createdAt(),
    grantedByUserId: uuid("granted_by_user_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] })],
);

/**
 * A capability granted to one person on top of their role.
 *
 * Grants only ever **add**. There is no deny row, and that is a design decision rather than an omission: a
 * system with both grants and denials needs a precedence rule, and a precedence rule is the thing people get
 * wrong in a security review. To take authority away you change the role.
 */
export const principalPermissionGrants = hos.table(
  "principal_permission_grants",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    capability: text("capability").notNull(),
    grantedByUserId: uuid("granted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    grantedAt: createdAt(),
  },
  (t) => [unique("principal_grants_uq").on(t.companyId, t.userId, t.capability), index("principal_grants_user_idx").on(t.userId)],
);

/**
 * An API key that acts as a person rather than as an agent.
 *
 * `agent_api_keys` already exists and answers "this run is that agent". This answers "this script is that
 * operator", which is a different subject with a different authority, and conflating the two would mean a
 * script inherited an agent's trust preset instead of its owner's role.
 *
 * `last_four` exists so a listing can identify a key; `key_hash` is the only copy of the value.
 */
export const boardApiKeys = hos.table(
  "board_api_keys",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    lastFour: text("last_four").notNull(),
    lastUsedAt: tz("last_used_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("board_api_keys_user_idx").on(t.userId)],
);

/**
 * A terminal asking a browser to sign it in.
 *
 * Two codes, because they do different jobs: `device_code` is the long secret the CLI polls with and is never
 * shown to a person, and `user_code` is the short string the person reads off their terminal and types into the
 * browser. One value doing both jobs would have to be either too long to type or too short to be a secret.
 *
 * `token_hash` is filled on approval and is the session the CLI collects exactly once.
 */
export const cliAuthChallenges = hos.table(
  "cli_auth_challenges",
  {
    id: uuid("id").primaryKey(),
    deviceCodeHash: text("device_code_hash").notNull().unique(),
    userCode: text("user_code").notNull().unique(),
    status: cliAuthStatus("status").notNull().default("pending"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull().default(""),
    tokenHash: text("token_hash"),
    collectedAt: tz("collected_at"),
    approvedAt: tz("approved_at"),
    expiresAt: tz("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("cli_auth_challenges_expiry_idx").on(t.expiresAt)],
);

/** Which company a person lands on, and anything else that is a preference rather than a permission. */
export const userCompanyPreferences = hos.table("user_company_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  lastCompanyId: uuid("last_company_id").references(() => companies.id, { onDelete: "set null" }),
  preferences: jsonb("preferences").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: updatedAt(),
});

/** Collapsed sections, pinned items: per person, per company, and of no interest to anything but the sidebar. */
export const userSidebarPreferences = hos.table(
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
export const instanceSettings = hos.table(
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
export const instanceDatabaseBackups = hos.table(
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
export const taskInboxArchives = hos.table(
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
export const userInboxAgentPolicies = hos.table(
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
export const announcements = hos.table(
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
export const announcementDismissals = hos.table(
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

/**
 * What somebody is following: a project, an agent, a goal.
 *
 * A row means "tell me about this". Its absence means the default, which is to tell them about what they are
 * assigned and nothing else — so following is opt-in and there is no row to write for the common case.
 */
export const resourceMemberships = hos.table(
  "resource_memberships",
  {
    companyId: companyId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    resourceKind: resourceKind("resource_kind").notNull(),
    resourceId: uuid("resource_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.userId, t.resourceKind, t.resourceId] }),
    index("resource_memberships_resource_idx").on(t.companyId, t.resourceKind, t.resourceId),
  ],
);


// ---- P6b W4: labels, attachments, folders and the bytes behind them ----

/** A name and a colour, unique per company. The colour is a token name, not a hex value — see the check. */
export const labels = hos.table(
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

export const taskLabels = hos.table(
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
export const assets = hos.table(
  "assets",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    provider: text("provider").notNull().default("local"),
    objectKey: text("object_key").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    /** What the uploader called it. Rendered as a label, never used to build a path. */
    originalFilename: text("original_filename"),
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
export const taskAttachments = hos.table(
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
 * A place to put things, per company, nested.
 *
 * `parent_id` restricts rather than cascades on delete: deleting a folder that still holds folders should
 * fail loudly, not take an unknown amount of somebody's filing with it. The service empties first.
 *
 * `system_key` marks the ones the product makes and nobody may delete — "My tasks" and the like.
 */
export const folders = hos.table(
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
export const folderItems = hos.table(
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
export const agentActionAudit = hos.table(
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
export const companyNotes = hos.table(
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
export const agentPermissionChanges = hos.table(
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
export const artifacts = hos.table(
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
    producedByRunId: uuid("produced_by_run_id").references(() => runs.id, { onDelete: "set null" }),
    producedByAgentId: uuid("produced_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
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
 * `query` is a structured filter over tasks — statuses, an assignee, labels, a project — and it is what makes
 * the card work with no model at all. Paperclip starts from an English "interest prompt" and compiles it into
 * the same shape; `interest_prompt` is kept for that, and is advisory until there is something to compile it
 * with (see D5 in the plan: a surface that needs a model degrades to the part that does not).
 *
 * `fingerprint` is how "what changed" is answered without storing a copy of every task: a digest per watched
 * task of the fields a reader would notice. Comparing digests finds the changes; storing the tasks would
 * make this table grow with the board.
 */
export const statusCards = hos.table(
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
export const statusCardUpdates = hos.table(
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
 * A written summary that belongs to a thing rather than to a card: the company, a project, a goal, an agent.
 *
 * Keyed by scope and slot so one subject can carry several — "what happened this week" and "what is at risk"
 * are different slots on the same project. Revisions are kept because a summary that silently replaces
 * itself gives a reader no way to see what changed since they last looked.
 */
export const summarySlots = hos.table(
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
export const summarySlotRevisions = hos.table(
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
export const plugins = hos.table(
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
export const pluginConfig = hos.table(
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
export const pluginCompanySettings = hos.table(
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
export const pluginState = hos.table(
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
export const pluginMigrations = hos.table(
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
export const pluginJobRuns = hos.table(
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
export const pluginJobSchedules = hos.table(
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
export const pluginLogs = hos.table(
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
export const pluginWebhookDeliveries = hos.table(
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
export const pluginManagedResources = hos.table(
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
export const pluginLifecycleAcknowledgments = hos.table(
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
 * `slug` is the name in the frontmatter and the address in the URL, unique per company.
 */
export const skills = hos.table(
  "skills",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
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
  (t) => [uniqueIndex("skills_company_slug_uq").on(t.companyId, t.slug), index("skills_company_origin_idx").on(t.companyId, t.origin), actorPair("skills_created_by_pair", t.createdByKind, t.createdById)],
);

/**
 * One version of a skill: a frozen set of files.
 *
 * Every edit makes a version rather than rewriting the current one, for the same reason documents keep
 * revisions: an agent that was given the skill last week should be able to show what it read, and a change
 * that broke something should be one click from undone.
 */
export const skillVersions = hos.table(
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
    summary: text("summary"),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    createdAt: createdAt(),
  },
  (t) => [unique("skill_versions_skill_number_unique").on(t.skillId, t.versionNumber), check("skill_versions_number_positive", sql`${t.versionNumber} >= 1`), actorPair("skill_versions_author_pair", t.authorKind, t.authorId)],
);

/**
 * A file in a version. `path` is relative to the skill root and `SKILL.md` must be one of them.
 *
 * Stored as text, not as assets: skills are prose and small scripts that a person edits in the studio and an
 * agent reads in its prompt, and a blob store between those two would be a round trip that buys nothing.
 */
export const skillFiles = hos.table(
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
export const agentSkills = hos.table(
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
export const skillStars = hos.table(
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

export const skillComments = hos.table(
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
export const skillSources = hos.table(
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
export const skillTestInputs = hos.table(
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

export const skillTestRuns = hos.table(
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
 * Paperclip's `company-skill-policy`: a list of allowed origins and an optional allowlist of slugs. An empty
 * policy allows everything, which is the default — the policy exists for the company that wants to say
 * "only what we wrote ourselves" and must not be a step for the one that does not.
 */
export const skillPolicies = hos.table("skill_policies", {
  companyId: uuid("company_id")
    .primaryKey()
    .references(() => companies.id, { onDelete: "cascade" }),
  allowedOrigins: jsonb("allowed_origins").$type<string[]>().notNull().default(["authored", "catalog", "source"]),
  /** Null allows any slug; a list allows only those. */
  allowedSlugs: jsonb("allowed_slugs").$type<string[] | null>(),
  updatedAt: updatedAt(),
});

// ---- P6b W11: cases, and the pipelines they move through ----

/**
 * A pipeline: a named sequence of stages that work moves through.
 *
 * Addressed by a key rather than an id, for the same reason a decision queue is — `/pipelines/support` is a
 * URL people paste to each other, and a uuid in that sentence is unusable.
 *
 * `intakeForm` is the set of fields a case arriving here must answer. Stored as a definition rather than as
 * columns because every pipeline wants different ones, and a column per field would mean a migration per
 * pipeline somebody invents.
 */
export const pipelines = hos.table(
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
    /**
     * The next case number in this pipeline, so a case has a human address (`SUP-14`).
     *
     * A counter rather than `count(*) + 1`, exactly as tasks do it: a count reuses the number of a deleted
     * case, and two people filing at once get the same one. Allocated under the pipeline's row lock.
     */
    nextCaseNumber: integer("next_case_number").notNull().default(1),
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
 * `ownerAgentId` is who works this stage, and `automation` is what happens when a case arrives in it. The
 * automation this product has is the one it can keep honestly: create a task, assigned to the stage's owner,
 * through the same code path that materialises a routine's task. Everything else Paperclip's pipeline
 * automation can do needs its LLM pipeline, which D5 keeps out.
 *
 * `isTerminal` marks a stage a case can finish in. A pipeline with no terminal stage is one nothing ever
 * leaves, so the service refuses to let the last one be deleted.
 */
export const pipelineStages = hos.table(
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
    position: integer("position").notNull().default(0),
    ownerAgentId: uuid("owner_agent_id").references(() => agents.id, { onDelete: "set null" }),
    /** `{ kind: "none" }` or `{ kind: "create_task", taskTitle, instructions, assignTo }`. */
    automation: jsonb("automation").$type<Record<string, unknown>>(),
    isTerminal: boolean("is_terminal").notNull().default(false),
    /** A case that has sat here longer than this needs somebody. Null is a stage with no expectation. */
    slaMinutes: integer("sla_minutes"),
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
 * The whole point of a pipeline: a case moves along edges somebody drew, not anywhere at all. A transition
 * that is not a row here is refused, and the refusal names the stages rather than their ids — "Triage cannot
 * go straight to Done" is actionable and "no transition 4f3c… → 91ab…" is not.
 */
export const pipelineTransitions = hos.table(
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
    /** A stage that follows itself is not a transition; it is a case that has not moved. */
    check("pipeline_transitions_not_self", sql`${t.fromStageId} <> ${t.toStageId}`),
  ],
);

/**
 * A case: one piece of work that moves through stages, or stands on its own.
 *
 * **One table, where Paperclip has two.** Its `cases` and `pipeline_cases` are the same object with and
 * without a pipeline, each with its own parallel documents, events, blockers and links — eight tables for
 * one idea. A nullable `pipeline_id` says the same thing, and means a case can be put into a pipeline later
 * without being copied into a different table first.
 *
 * `identifier` is the human address (`SUP-14`), allocated per pipeline key, or per company for a case with
 * no pipeline.
 */
export const cases = hos.table(
  "cases",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    pipelineId: uuid("pipeline_id").references(() => pipelines.id, { onDelete: "set null" }),
    stageId: uuid("stage_id").references(() => pipelineStages.id, { onDelete: "set null" }),
    identifier: text("identifier").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /**
     * P2: the business function this piece of work belongs to. Null for a case nobody filed under one.
     *
     * A work item is a case, so the link is here rather than in a table of its own. The function carries the
     * seven traits every screen reads, which is why a case needs to name it.
     */
    businessFunctionId: uuid("business_function_id").references((): AnyPgColumn => businessFunctions.id, { onDelete: "set null" }),
    /**
     * P2: which declared type this piece of work is. Null for a case the function did not type.
     *
     * A case whose type is a deliverable type is a deliverable. Everything else the function makes is a work
     * product. The solution decided which before the function started, so no agent judges it.
     */
    deliverableTypeId: uuid("deliverable_type_id").references((): AnyPgColumn => deliverableTypes.id, { onDelete: "set null" }),
    /**
     * P2: what this work item asks a person for. Null for work that asks nothing.
     *
     * Two verbs: `decide` carries the options, `do` carries the instruction. Setup is work items in the normal
     * queue, so the question lives on the work item rather than in a wizard of its own.
     */
    asks: jsonb("asks").$type<CaseAsk>(),
    /** The intake form's answers. Shaped by the pipeline's `intakeForm` and by the type's field list, validated on the way in. */
    fields: jsonb("fields").$type<Record<string, unknown>>().notNull().default({}),
    status: caseStatus("status").notNull().default("open"),
    priority: integer("priority").notNull().default(0),
    /** A case somebody is working. Claiming is how two agents do not both pick it up. */
    claimedByAgentId: uuid("claimed_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    claimedAt: tz("claimed_at"),
    /** A case can be a child of another: a complaint that turns out to be three complaints. */
    parentCaseId: uuid("parent_case_id").references((): AnyPgColumn => cases.id, { onDelete: "set null" }),
    /**
     * P4.3: the party outside the company this work waits on, and when the wait began.
     *
     * A blocker is our word for something we did. A customer holding an invoice is not that, so the outside
     * party gets its own pair of columns. The queue of a function that waits outside sorts by `waiting_since`,
     * which is a date the server wrote, rather than by a date a screen derived from a blocker.
     *
     * Named in the words of whoever handed the work over: `Trellis Foods accounts payable`. The party is
     * outside the company, so there is no row here to point at.
     */
    waitingOn: text("waiting_on"),
    waitingSince: tz("waiting_since"),
    enteredStageAt: tz("entered_stage_at"),
    resolvedAt: tz("resolved_at"),
    resolution: text("resolution"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("cases_company_identifier_unique").on(t.companyId, t.identifier),
    index("cases_company_status_idx").on(t.companyId, t.status),
    index("cases_company_function_idx").on(t.companyId, t.businessFunctionId),
    index("cases_pipeline_stage_idx").on(t.pipelineId, t.stageId),
    index("cases_parent_idx").on(t.parentCaseId),
    /** The queue of a function that waits outside, longest wait first. */
    index("cases_company_waiting_idx").on(t.companyId, t.waitingSince),
    actorPair("cases_created_by_pair", t.createdByKind, t.createdById),
    check("cases_priority_range", sql`${t.priority} BETWEEN 0 AND 4`),
    /** A party and a time, or neither. A party with no clock cannot be sorted by how long it has waited. */
    check("cases_waiting_shape", sql`(${t.waitingOn} is null) = (${t.waitingSince} is null)`),
    /** Claimed by somebody, at some time, or neither. A claim with no clock cannot be aged out. */
    check("cases_claim_shape", sql`(${t.claimedByAgentId} is null) = (${t.claimedAt} is null)`),
    /** Resolved means there is a time; an open case has none. The resolution sentence is optional either way. */
    check("cases_resolved_shape", sql`(${t.status} = 'resolved') = (${t.resolvedAt} is not null)`),
    /** A stage belongs to a pipeline, so a case in a stage is in a pipeline. */
    check("cases_stage_needs_pipeline", sql`${t.stageId} is null or ${t.pipelineId} is not null`),
  ],
);

/**
 * What happened to a case, in order.
 *
 * One table for every kind of event rather than a column per thing that can happen: the timeline is read in
 * one query and rendered as sentences, and a reader wants them interleaved, not joined.
 */
export const caseEvents = hos.table(
  "case_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    kind: caseEventKind("kind").notNull(),
    /** What the sentence needs: the stages a transition joined, the agent who claimed, the note's body. */
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    actorKind: actorKind("actor_kind"),
    actorId: uuid("actor_id"),
    createdAt: createdAt(),
  },
  (t) => [index("case_events_case_idx").on(t.caseId, t.createdAt), actorPair("case_events_actor_pair", t.actorKind, t.actorId)],
);

/** Why a case is not moving. The same shape as a task's blockers, for the same reason: a sentence, not a flag. */
export const caseBlockers = hos.table(
  "case_blockers",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    cause: text("cause").notNull(),
    detail: text("detail").notNull().default(""),
    since: tz("since").notNull().defaultNow(),
    resolvedAt: tz("resolved_at"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
  },
  (t) => [index("case_blockers_case_idx").on(t.caseId, t.since), index("case_blockers_open_idx").on(t.companyId, t.resolvedAt), actorPair("case_blockers_created_by_pair", t.createdByKind, t.createdById)],
);

/** The tasks doing a case's work. A case is the request; the tasks are what anybody actually does about it. */
export const caseTaskLinks = hos.table(
  "case_task_links",
  {
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    /** `work` is a task doing the case; `output` is one whose result is the answer. */
    role: text("role").notNull().default("work"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.caseId, t.taskId] }), index("case_task_links_task_idx").on(t.taskId)],
);

/** Labels on a case, from the same company-wide set tasks use. */
export const caseLabels = hos.table(
  "case_labels",
  {
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => labels.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.caseId, t.labelId] }), index("case_labels_label_idx").on(t.labelId)],
);

/** Files on a case. The same assets table and the same one-asset-one-attachment rule as a task's. */
export const caseAttachments = hos.table(
  "case_attachments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" })
      .unique(),
    createdAt: createdAt(),
  },
  (t) => [index("case_attachments_case_idx").on(t.companyId, t.caseId)],
);

/**
 * One attempt at a stage's automation.
 *
 * Written for every attempt, including the ones that did nothing, for the same reason a routine's firings are:
 * "the stage has no automation", "it ran and made SUP-3" and "it failed because the owner was retired" are
 * three different answers to *why has nothing happened*, and an empty table answers none of them. A failed
 * attempt is retryable, which is why it is a row rather than a log line.
 */
export const pipelineAutomationExecutions = hos.table(
  "pipeline_automation_executions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id").references(() => pipelineStages.id, { onDelete: "set null" }),
    outcome: automationOutcome("outcome").notNull(),
    detail: text("detail").notNull().default(""),
    /** The task it made, when it made one. */
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    attempt: integer("attempt").notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [index("pipeline_automation_case_idx").on(t.caseId, t.createdAt), index("pipeline_automation_stage_idx").on(t.stageId)],
);

// ---- P6b W10: recurring work, and the clock or the webhook that starts it ----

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
export const routines = hos.table(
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
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /**
     * The function this routine runs for, when a solution made it.
     *
     * It is what holds a routine back while the function is still setting up. A function waits on the person
     * for the two things only they can give, and a routine that fired anyway worked on a channel that did not
     * exist yet. Null for a routine somebody wrote by hand, which answers to nobody and runs on its clock.
     */
    businessFunctionId: uuid("business_function_id").references(() => businessFunctions.id, { onDelete: "set null" }),
    priority: integer("priority").notNull().default(0),
    /**
     * Off is a first-class state, not a deletion.
     *
     * Every row in Paperclip's list carries this toggle, because the common act is "stop this for now" and a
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
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("routines_company_enabled_idx").on(t.companyId, t.enabled),
    index("routines_company_agent_idx").on(t.companyId, t.agentId),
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
export const routineRevisions = hos.table(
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
    createdAt: createdAt(),
  },
  (t) => [
    unique("routine_revisions_routine_number_unique").on(t.routineId, t.revisionNumber),
    check("routine_revisions_number_positive", sql`${t.revisionNumber} >= 1`),
    actorPair("routine_revisions_author_pair", t.authorKind, t.authorId),
  ],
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
export const routineTriggers = hos.table(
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
export const routineRuns = hos.table(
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

/**
 * A comment anchored to a passage of a document.
 *
 * Written here rather than only for routines because it is a property of documents: Paperclip's annotation
 * threads hang off its keyed documents, and routines are simply the first owner in this product that needs
 * them. A thread names the revision it was made against and quotes the passage, so it still reads correctly
 * after the document has moved on — the quote is what the reader sees, not an offset into text that changed.
 */
export const documentAnnotations = hos.table(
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
export const documentAnnotationComments = hos.table(
  "document_annotation_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    annotationId: uuid("annotation_id")
      .notNull()
      .references(() => documentAnnotations.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("document_annotation_comments_annotation_idx").on(t.annotationId, t.createdAt), actorPair("document_annotation_comments_author_pair", t.authorKind, t.authorId)],
);

// ---- P6b W9: a decision as a durable record, not only a computed row ----

/**
 * Something that needs one answer from a person, written down.
 *
 * The inbox already computes decisions from approvals, questions, incidents and proposals — those stay
 * computed, because the thing waiting *is* the approval and a copy of it would be a second truth. This table
 * is for the ones nothing else owns: an agent or an operator raising a choice that has no other home, and the
 * durable record of how it was answered, which is what P7's "decided the same way as last time" will read.
 *
 * `options` is the set of answers offered. A decision with no options is a yes/no, and the product renders
 * two buttons rather than inventing a list.
 */
export const decisions = hos.table(
  "decisions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    /** The question, phrased as one. Paperclip's cards title themselves this way and it reads far better. */
    title: text("title").notNull(),
    detail: text("detail").notNull().default(""),
    options: jsonb("options").$type<{ id: string; label: string }[]>().notNull().default([]),
    status: decisionStatus("status").notNull().default("open"),
    urgency: decisionUrgency("urgency").notNull().default("soon"),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    raisedByKind: actorKind("raised_by_kind"),
    raisedById: uuid("raised_by_id"),
    /** Which option was chosen, and the sentence the decider left. Both null while it is open. */
    chosenOptionId: text("chosen_option_id"),
    reason: text("reason"),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id, { onDelete: "set null" }),
    decidedAt: tz("decided_at"),
    archivedAt: tz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("decisions_company_status_idx").on(t.companyId, t.status),
    index("decisions_company_archived_idx").on(t.companyId, t.archivedAt),
    actorPair("decisions_raised_by_pair", t.raisedByKind, t.raisedById),
    /**
     * A decided decision names its answer; an open one does not. Stated here because the two halves are
     * written by different code paths and a decided row with no answer is a record of nothing.
     */
    check("decisions_decided_has_answer", sql`(${t.status} = 'decided') = (${t.decidedAt} is not null)`),
  ],
);

/**
 * A named place decisions go, addressed by a key rather than an id.
 *
 * The key is in the URL — `/decisions/queues/release-readiness` — because a queue is a thing people link to
 * and talk about, and a uuid in that sentence is unusable. Unique per company for the same reason.
 */
export const decisionQueues = hos.table(
  "decision_queues",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /**
     * What lands here automatically: a filter over the decisions a queue claims. Null is a queue somebody
     * fills by hand, which is a legitimate way to use one.
     */
    seedRule: jsonb("seed_rule").$type<Record<string, unknown>>(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("decision_queues_company_key_uq").on(t.companyId, t.key), index("decision_queues_company_position_idx").on(t.companyId, t.position)],
);

/** Which decisions are in which queue. A decision can sit in more than one: queues are views, not folders. */
export const decisionQueueItems = hos.table(
  "decision_queue_items",
  {
    queueId: uuid("queue_id")
      .notNull()
      .references(() => decisionQueues.id, { onDelete: "cascade" }),
    decisionId: uuid("decision_id")
      .notNull()
      .references(() => decisions.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    addedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.queueId, t.decisionId] }), index("decision_queue_items_decision_idx").on(t.decisionId)],
);

/**
 * What somebody did with a decision short of answering it: looked at it, put it off, handed it on.
 *
 * Separate from the decision because triage is per person and a decision is not: two people can each have
 * their own view of the same question, and a `snoozed_until` on the decision itself would be one person's
 * choice imposed on everybody.
 */
export const decisionTriage = hos.table(
  "decision_triage",
  {
    decisionId: uuid("decision_id")
      .notNull()
      .references(() => decisions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    snoozedUntil: tz("snoozed_until"),
    note: text("note").notNull().default(""),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.decisionId, t.userId] })],
);

/**
 * How long a company keeps answered decisions before they stop filling the list.
 *
 * One row per company, and the horizon is the only knob: a decision answered longer ago than this is past
 * the horizon and can be archived. What it is *not* is a delete — archiving hides a decision from the
 * list and keeps the record, because the record is what the next identical question is answered from.
 *
 * `autoArchive` false is the default on purpose. Hiding somebody's work for them, unasked, on a timer
 * nobody set, is the kind of helpfulness that loses things; off means the product proposes and a person
 * agrees. Turning it on is one switch, for the companies that want it.
 */
export const decisionRetention = hos.table("decision_retention", {
  companyId: uuid("company_id")
    .primaryKey()
    .references(() => companies.id, { onDelete: "cascade" }),
  /** Days after an answer before it is past the horizon. */
  keepDecidedDays: integer("keep_decided_days").notNull().default(90),
  autoArchive: boolean("auto_archive").notNull().default(false),
  updatedAt: updatedAt(),
});

/**
 * Which harness writes the one-line summary on a decision, and the record of every choice before it.
 *
 * Paperclip configures an LLM here by provider, model and key. Hindsight does not: the instance already has
 * a configured harness, with its credential entered once on the harnesses page, and asking for a second one
 * to summarise a sentence would be a step that buys nothing. So a row names a harness kind this instance
 * already has and, optionally, a model string to pass it.
 *
 * Every change inserts a row rather than updating one, so the newest row is the current setting and the
 * table *is* the history — one query answers both, and no change is lost to the next one.
 *
 * With no row at all the summary is absent and every endpoint still answers (D5). Nothing here is required
 * for a decision to be raised, read or answered.
 */
export const decisionModelSettings = hos.table(
  "decision_model_settings",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    /** A harness kind from the registry; validated there rather than by a Postgres enum, which would need a migration per harness. */
    harnessKind: text("harness_kind").notNull(),
    model: text("model"),
    note: text("note").notNull().default(""),
    chosenByUserId: uuid("chosen_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("decision_model_settings_company_idx").on(t.companyId, t.createdAt)],
);

/**
 * How a decision was answered, kept so the same question can be answered the same way next time.
 *
 * This is the row P7's "Remember" reads: not a transcript, and not a model's weights — the question, the
 * answer, and the sentence the person gave for it. A training example outlives the decision it came from,
 * which is why it copies the text rather than pointing at the row.
 */
export const decisionTrainingExamples = hos.table(
  "decision_training_examples",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    decisionId: uuid("decision_id").references(() => decisions.id, { onDelete: "set null" }),
    question: text("question").notNull(),
    detail: text("detail").notNull().default(""),
    chosenLabel: text("chosen_label").notNull(),
    reason: text("reason").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("decision_training_company_idx").on(t.companyId, t.createdAt)],
);

// ---- P6b W14: portability — a company as a bundle that carries no secret ----

/**
 * An export, kept.
 *
 * The bundle is stored whole so a download a week later is the same bytes, and so the fidelity report that
 * went with it is the one that was true then. Nothing in `bundle` is a secret value, a password hash, a
 * session token or an API key: `portability.test.ts` scans the serialised bundle for each class.
 */
export const companyExports = hos.table(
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
export const companyImportJobs = hos.table(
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
export const publicMcpDeviceRequests = hos.table(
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
export const publicMcpReceipts = hos.table(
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
export const publicMcpSubscriptions = hos.table(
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
export const publicMcpDeliveries = hos.table(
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
export const publicMcpFileTickets = hos.table(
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
export const browserIdentities = hos.table(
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
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("browser_identities_status", sql`${t.status} in ('unknown', 'signed_in', 'needs_sign_in')`),
    index("browser_identities_connection_idx").on(t.companyId, t.connectionId),
  ],
);

export const browserSessions = hos.table(
  "browser_sessions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    /** Null for a browser a person opened to sign an identity in; an agent's session always names its agent. */
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    /** The saved login this browser was opened with, if any; its state is written back when the browser closes. */
    identityId: uuid("identity_id").references(() => browserIdentities.id, { onDelete: "set null" }),
    /**
     * The lease this browser runs under (P4b D3), kept on the row so every close path — the agent's `browser_end`,
     * the sweep, the idle clock, a connection being removed — releases the same lease the open took, and a
     * replica that did not open the browser can still release it. `set null`: the lease row outlives nothing here.
     */
    environmentLeaseId: uuid("environment_lease_id").references((): AnyPgColumn => environmentLeases.id, { onDelete: "set null" }),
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
export const browserRuns = hos.table(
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
export const browserInstances = hos.table(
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
export const browserSettings = hos.table("browser_settings", {
  connectionId: uuid("connection_id")
    .primaryKey()
    .references(() => toolConnections.id, { onDelete: "cascade" }),
  companyId: companyId(),
  allowedProfileIds: jsonb("allowed_profile_ids").$type<string[]>().notNull().default([]),
  maxCostUsd: text("max_cost_usd"),
  /** `page` or `full` (D8): which live view the tab shows for this connection's self-hosted browsers, where the image allows it. */
  view: text("view").notNull().default("page"),
  updatedAt: updatedAt(),
});

// ---- P7: the supervisor agent ----

/**
 * What the supervisor agent may do on its own, per company. Defaults are permissive about reading and about the
 * reversible acts, and forbid the one that spends money until the operator sets a percent.
 */
export const supervisorLimits = hos.table("supervisor_limits", {
  companyId: uuid("company_id")
    .primaryKey()
    .references(() => companies.id, { onDelete: "cascade" }),
  mayReassign: boolean("may_reassign").notNull().default(true),
  mayWakeWithInstructions: boolean("may_wake_with_instructions").notNull().default(true),
  mayPauseAgents: boolean("may_pause_agents").notNull().default(true),
  mayCancelRuns: boolean("may_cancel_runs").notNull().default(true),
  mayForceRelease: boolean("may_force_release").notNull().default(true),
  maxBudgetRaisePercent: integer("max_budget_raise_percent").notNull().default(0),
  maxRunsPerHour: integer("max_runs_per_hour").notNull().default(4),
  pageAfterMinutes: integer("page_after_minutes").notNull().default(30),
  updatedAt: updatedAt(),
});

/**
 * One sentence the supervisor wrote about one thing: what is wrong and, when it fixed it, what it did. The words
 * are the agent's, stored as such (as `agent_blocked` carries an agent's own sentence); the task's blocker renders them.
 */
export const supervisorFindings = hos.table(
  "supervisor_findings",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    supervisorAgentId: uuid("supervisor_agent_id").references(() => agents.id, { onDelete: "set null" }),
    runId: uuid("run_id"),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    subjectAgentId: uuid("subject_agent_id").references(() => agents.id, { onDelete: "set null" }),
    summary: text("summary").notNull(),
    cause: text("cause"),
    severity: text("severity").notNull().default("stuck"),
    resolution: text("resolution"),
    resolvedByActionId: uuid("resolved_by_action_id"),
    createdAt: createdAt(),
  },
  (t) => [
    check("supervisor_findings_severity", sql`${t.severity} in ('info', 'stuck', 'wrong')`),
    index("supervisor_findings_company_recent_idx").on(t.companyId, t.createdAt),
    index("supervisor_findings_task_idx").on(t.taskId),
  ],
);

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
export const accessRequests = hos.table(
  "access_requests",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    account: text("account").notNull(),
    purpose: text("purpose").notNull(),
    /** The sign-in pages the account is used on, so the browser door opens on the right one. */
    origins: jsonb("origins").$type<string[]>().notNull().default([]),
    requestedByKind: actorKind("requested_by_kind"),
    requestedById: uuid("requested_by_id"),
    status: accessRequestStatus("status").notNull().default("pending"),
    connectionId: uuid("connection_id").references(() => toolConnections.id, { onDelete: "set null" }),
    /**
     * P2.5: the saved login this ask signs in on. Null until somebody presses "Sign in once".
     *
     * `signIn()` finds or makes the saved login by overlapping origins and then wrote the id nowhere, so a
     * second visit derived it again. A person who renamed the sites of that login got a second one.
     */
    identityId: uuid("identity_id").references(() => browserIdentities.id, { onDelete: "set null" }),
    /**
     * P2.5: the connect work item this ask answers. Null for an ask an agent raised on its own.
     *
     * A solution's connector slot becomes a work item and this ask together. Saving the login decides the ask,
     * and the ask names the work item to close, so the person does not confirm what already happened.
     */
    caseId: uuid("case_id").references(() => cases.id, { onDelete: "set null" }),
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

// ---- P2: teams, business functions, their types and their promises ----

/**
 * A team: the group of agents a person reads the company by.
 *
 * Nothing grouped agents before this. `agents.reportsToAgentId` says who an agent answers to, which is a chain
 * and not a place, so a rail built from it draws the Boss at the top and everybody under him. A team owns its
 * business functions, and `leadAgentId` is the one agent a person asks about the whole team.
 */
export const teams = hos.table(
  "teams",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    /** Set null rather than cascade: a team outlives the agent who led it, and the rail still draws it. */
    leadAgentId: uuid("lead_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("teams_company_slug_uq").on(t.companyId, t.slug)],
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
export const businessFunctions = hos.table(
  "business_functions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    /** Which solution it came from. Text, because a solution is a typed constant and not a row. */
    solutionKey: text("solution_key").notNull().default(""),
    status: businessFunctionStatus("status").notNull().default("setting_up"),
    /** Its stages, as a pipeline. Null until the stages exist. */
    pipelineId: uuid("pipeline_id").references(() => pipelines.id, { onDelete: "set null" }),
    /** Is there something to look at before it goes out? Draws the gallery and the player. */
    reviewableOutput: boolean("reviewable_output").notNull().default(false),
    /** Is a named person holding this up? Draws the Waiting on a person queue. */
    owedToAPerson: boolean("owed_to_a_person").notNull().default(false),
    /** Does the work move through steps? Draws the board columns. */
    hasStages: boolean("has_stages").notNull().default(false),
    /** Does it wait on somebody outside the company? Draws a waiting-on column and a chase button. */
    waitsOutside: boolean("waits_outside").notNull().default(false),
    /** Is there a clock on it? Draws "9 days late", and time to resolve. */
    hasWindow: boolean("has_window").notNull().default(false),
    /** Are two versions being compared? Draws the two side by side, with sample sizes. */
    hasArms: boolean("has_arms").notNull().default(false),
    /** Are there hundreds, all alike? Draws a list instead of a gallery. */
    manyInstances: boolean("many_instances").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("business_functions_company_slug_uq").on(t.companyId, t.slug),
    index("business_functions_team_idx").on(t.companyId, t.teamId),
  ],
);

/**
 * A type the function tracks or produces, with its own list of fields.
 *
 * The fields are data and not columns. A `short_video` holds a duration and a sha256; an `invoice` holds a
 * vendor, an amount and a due date. Neither table could hold the other, and a column per field would mean a
 * migration per type somebody invents.
 *
 * `maxBytes` is per type. One global number cannot be right for both a 58-second video and a PDF invoice, and
 * the one number Paperclip has is why each of its finished videos is a file path typed into a description.
 */
export const deliverableTypes = hos.table(
  "deliverable_types",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    /** `[{ name, kind: "text" | "number" | "date" | "money" | "file" | "boolean", required }]`. Validated on write. */
    fields: jsonb("fields").$type<DeliverableField[]>().notNull().default([]),
    /** The act that finishes one, such as `publish`. Null for a type nothing completes. */
    completedBy: text("completed_by"),
    /** The size limit for this type's bytes. Null leaves the deliverable ceiling in place. */
    maxBytes: bigint("max_bytes", { mode: "number" }),
    /** True for a type named under PRODUCES: what leaves the company. False for a type the function only tracks. */
    isDeliverable: boolean("is_deliverable").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("deliverable_types_function_key_uq").on(t.businessFunctionId, t.key)],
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
export const commitments = hos.table(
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
export const commitmentSlots = hos.table(
  "commitment_slots",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    slotAt: tz("slot_at").notNull(),
    status: commitmentSlotStatus("status").notNull(),
    /** What filled it. Null for a skipped slot, and null again if that case is later deleted. */
    caseId: uuid("case_id").references(() => cases.id, { onDelete: "set null" }),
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
export const measures = hos.table(
  "measures",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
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
export const facts = hos.table(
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
    /** The work item this number is about. Null for a number about the whole function. */
    caseId: uuid("case_id").references(() => cases.id, { onDelete: "set null" }),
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
    index("facts_measure_read_at_idx").on(t.measureId, t.readAt.desc()),
    index("facts_function_read_at_idx").on(t.businessFunctionId, t.readAt.desc()),
    actorPair("facts_recorded_by_pair", t.recordedByKind, t.recordedById),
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
export const kpis = hos.table(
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
 * One act that waits for a person, and how often it waits.
 *
 * A stop is an act that waits for a person. The solution declares the act and where the setting starts;
 * this row holds the current setting, and a person moves it. Picking a solution writes one row per STOPS AT
 * line, so the acts a function stops at are data and not code.
 *
 * `canLoosenTo` is the ordered list of settings a person may move this stop to. An empty list never loosens.
 * The server enforces it, so a request to set a stop to a value the solution never offered is refused.
 * Tightening back to `every_one` is always allowed, so the list restricts loosening only.
 *
 * `cleanInARow` and `changesAsked` are the record the offer to loosen rests on. One request for a change sets
 * `cleanInARow` to zero, because an offer resting on 23 approvals and 11 rejections is an offer nobody can read.
 */
export const stops = hos.table(
  "stops",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    businessFunctionId: uuid("business_function_id")
      .notNull()
      .references(() => businessFunctions.id, { onDelete: "cascade" }),
    /** Stable, unique inside the function. The act path names the stop by this. */
    actKey: text("act_key").notNull(),
    /** The act, in the words a person reads: `Publish to YouTube`. */
    act: text("act").notNull(),
    setting: stopSetting("setting").notNull().default("every_one"),
    /** One in this many waits, when the setting is `a_sample`. Read for no other setting. */
    sampleOneIn: integer("sample_one_in").notNull().default(5),
    /** Where the setting may move, in order. Empty means it never loosens. */
    canLoosenTo: jsonb("can_loosen_to").$type<StopSetting[]>().notNull().default([]),
    /** Approvals with no change asked, in a row. A change asked sets it back to zero. */
    cleanInARow: integer("clean_in_a_row").notNull().default(0),
    /** How many times a person asked for a change or refused. Never reset. */
    changesAsked: integer("changes_asked").notNull().default(0),
    /** When the product last offered to loosen this stop. Null until it has offered once. */
    lastOfferedAt: tz("last_offered_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /** One stop per act per function: a second row for one act would be two answers to one question. */
    uniqueIndex("stops_function_act_uq").on(t.businessFunctionId, t.actKey),
    index("stops_company_idx").on(t.companyId),
    /** One in one is `every_one` by another name, and one in zero is a division by zero. */
    check("stops_sample_one_in_positive", sql`${t.sampleOneIn} > 1`),
  ],
);

/**
 * A rule: one sentence from the person that every agent obeys until the person changes it.
 *
 * A change never edits a row. It writes a new row that names the old one in `replacesRuleId`, and it sets
 * `retiredAt` on the old one. So the history of a rule is its chain of rows, and the current row has no
 * `retiredAt`. A drop and an accept are changes too: each writes a new row with the new status.
 *
 * `cleanInARow`, `changesAsked` and `lastOfferedAt` are the trust count the stop holds today.
 */
export const rules = hos.table(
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
    setting: jsonb("setting").$type<RuleSetting>(),
    source: ruleSource("source").notNull(),
    status: ruleStatus("status").notNull(),
    /** Approvals with no change asked, in a row. A change asked sets it back to zero. */
    cleanInARow: integer("clean_in_a_row").notNull().default(0),
    /** How many times a person asked for a change or refused. Never reset. */
    changesAsked: integer("changes_asked").notNull().default(0),
    /** When the product last offered to loosen this rule. Null until it has offered once. */
    lastOfferedAt: tz("last_offered_at"),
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
