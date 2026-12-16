CREATE SCHEMA "flywheel";
--> statement-breakpoint
CREATE TYPE "flywheel"."access_request_status" AS ENUM('pending', 'connected', 'declined');--> statement-breakpoint
CREATE TYPE "flywheel"."actor_kind" AS ENUM('agent', 'user');--> statement-breakpoint
CREATE TYPE "flywheel"."agent_role" AS ENUM('ceo', 'cto', 'cmo', 'cfo', 'security', 'engineer', 'designer', 'pm', 'qa', 'devops', 'researcher', 'general', 'supervisor');--> statement-breakpoint
CREATE TYPE "flywheel"."agent_status" AS ENUM('draft', 'active', 'paused', 'retired', 'pending_approval');--> statement-breakpoint
CREATE TYPE "flywheel"."approval_kind" AS ENUM('hire_agent', 'generic', 'tool_action');--> statement-breakpoint
CREATE TYPE "flywheel"."approval_status" AS ENUM('pending', 'revision_requested', 'approved', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TYPE "flywheel"."artifact_kind" AS ENUM('image', 'video', 'document', 'text', 'file');--> statement-breakpoint
CREATE TYPE "flywheel"."assumption_status" AS ENUM('open', 'confirmed', 'refuted');--> statement-breakpoint
CREATE TYPE "flywheel"."automation_outcome" AS ENUM('ran', 'skipped', 'failed');--> statement-breakpoint
CREATE TYPE "flywheel"."backup_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "flywheel"."blocker_resolution" AS ENUM('wake_admitted', 'run_advanced', 'operator', 'superseded', 'supervisor');--> statement-breakpoint
CREATE TYPE "flywheel"."budget_scope_kind" AS ENUM('company', 'project', 'agent');--> statement-breakpoint
CREATE TYPE "flywheel"."budget_window_kind" AS ENUM('day', 'week', 'month');--> statement-breakpoint
CREATE TYPE "flywheel"."case_event_kind" AS ENUM('created', 'transitioned', 'claimed', 'released', 'blocked', 'unblocked', 'resolved', 'reopened', 'note', 'automation', 'linked', 'unlinked');--> statement-breakpoint
CREATE TYPE "flywheel"."case_status" AS ENUM('open', 'resolved', 'cancelled');--> statement-breakpoint
CREATE TYPE "flywheel"."cli_auth_status" AS ENUM('pending', 'approved', 'cancelled', 'expired', 'collected');--> statement-breakpoint
CREATE TYPE "flywheel"."conversation_state" AS ENUM('waiting', 'answered');--> statement-breakpoint
CREATE TYPE "flywheel"."cost_status" AS ENUM('reported', 'estimated', 'unpriced', 'included');--> statement-breakpoint
CREATE TYPE "flywheel"."decision_status" AS ENUM('open', 'decided', 'dismissed', 'cancelled');--> statement-breakpoint
CREATE TYPE "flywheel"."decision_urgency" AS ENUM('whenever', 'soon', 'now');--> statement-breakpoint
CREATE TYPE "flywheel"."delivery_status" AS ENUM('not_applicable', 'pending', 'delivered', 'failed');--> statement-breakpoint
CREATE TYPE "flywheel"."document_format" AS ENUM('markdown');--> statement-breakpoint
CREATE TYPE "flywheel"."document_owner_kind" AS ENUM('company', 'agent', 'task', 'routine', 'pipeline', 'case');--> statement-breakpoint
CREATE TYPE "flywheel"."folder_kind" AS ENUM('tasks', 'documents', 'artifacts', 'routines', 'cases', 'skills');--> statement-breakpoint
CREATE TYPE "flywheel"."hindsight_entity_kind" AS ENUM('company', 'agent', 'task', 'comment', 'project', 'document');--> statement-breakpoint
CREATE TYPE "flywheel"."hindsight_kind" AS ENUM('document', 'memory', 'operation', 'attachment', 'mental_model', 'directive', 'knowledge_page');--> statement-breakpoint
CREATE TYPE "flywheel"."import_job_status" AS ENUM('previewed', 'applied', 'failed');--> statement-breakpoint
CREATE TYPE "flywheel"."inbox_agent_mode" AS ENUM('open', 'allowlist', 'muted');--> statement-breakpoint
CREATE TYPE "flywheel"."incident_resolution" AS ENUM('keep_paused', 'raise_budget_and_resume');--> statement-breakpoint
CREATE TYPE "flywheel"."incident_status" AS ENUM('open', 'resolved', 'dismissed');--> statement-breakpoint
CREATE TYPE "flywheel"."instance_role" AS ENUM('instance_admin');--> statement-breakpoint
CREATE TYPE "flywheel"."interaction_kind" AS ENUM('questions', 'confirmation', 'checkbox_confirmation', 'item_verdicts', 'suggested_tasks');--> statement-breakpoint
CREATE TYPE "flywheel"."interaction_status" AS ENUM('pending', 'answered', 'accepted', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TYPE "flywheel"."invite_type" AS ENUM('company_join', 'bootstrap_ceo');--> statement-breakpoint
CREATE TYPE "flywheel"."join_request_kind" AS ENUM('human', 'agent', 'both');--> statement-breakpoint
CREATE TYPE "flywheel"."join_request_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "flywheel"."log_stream" AS ENUM('stdout', 'stderr', 'system');--> statement-breakpoint
CREATE TYPE "flywheel"."member_role" AS ENUM('owner', 'admin', 'operator', 'viewer', 'member');--> statement-breakpoint
CREATE TYPE "flywheel"."pause_reason" AS ENUM('manual', 'budget', 'supervisor');--> statement-breakpoint
CREATE TYPE "flywheel"."plugin_delivery_status" AS ENUM('received', 'handled', 'rejected', 'failed');--> statement-breakpoint
CREATE TYPE "flywheel"."plugin_job_run_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'timed_out', 'cancelled');--> statement-breakpoint
CREATE TYPE "flywheel"."plugin_lifecycle_event" AS ENUM('install', 'enable', 'disable', 'upgrade', 'uninstall');--> statement-breakpoint
CREATE TYPE "flywheel"."plugin_log_level" AS ENUM('debug', 'info', 'warn', 'error');--> statement-breakpoint
CREATE TYPE "flywheel"."plugin_status" AS ENUM('installed', 'enabled', 'disabled', 'error');--> statement-breakpoint
CREATE TYPE "flywheel"."project_schedule_kind" AS ENUM('asap', 'by_date', 'recurring');--> statement-breakpoint
CREATE TYPE "flywheel"."project_status" AS ENUM('planned', 'active', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "flywheel"."queued_comment_mode" AS ENUM('steer', 'interrupt');--> statement-breakpoint
CREATE TYPE "flywheel"."queued_comment_status" AS ENUM('queued', 'delivered', 'discarded');--> statement-breakpoint
CREATE TYPE "flywheel"."reservation_state" AS ENUM('held', 'settled', 'released');--> statement-breakpoint
CREATE TYPE "flywheel"."resource_kind" AS ENUM('project', 'agent');--> statement-breakpoint
CREATE TYPE "flywheel"."routine_run_outcome" AS ENUM('materialised', 'skipped', 'refused');--> statement-breakpoint
CREATE TYPE "flywheel"."routine_run_trigger" AS ENUM('schedule', 'public', 'manual', 'test');--> statement-breakpoint
CREATE TYPE "flywheel"."routine_trigger_kind" AS ENUM('schedule', 'public');--> statement-breakpoint
CREATE TYPE "flywheel"."run_event_kind" AS ENUM('status', 'system', 'assistant', 'tool_use', 'tool_result', 'stderr', 'usage', 'adapter', 'watchdog', 'effect', 'comment_delivered', 'log');--> statement-breakpoint
CREATE TYPE "flywheel"."run_scope" AS ENUM('company', 'task');--> statement-breakpoint
CREATE TYPE "flywheel"."run_status" AS ENUM('queued', 'running', 'completed', 'failed', 'cancelled', 'scheduled_retry');--> statement-breakpoint
CREATE TYPE "flywheel"."secret_proposal_status" AS ENUM('pending', 'approved', 'rejected', 'expired');--> statement-breakpoint
CREATE TYPE "flywheel"."secret_scope" AS ENUM('company', 'user');--> statement-breakpoint
CREATE TYPE "flywheel"."secret_version_status" AS ENUM('current', 'superseded', 'revoked');--> statement-breakpoint
CREATE TYPE "flywheel"."skill_origin" AS ENUM('authored', 'catalog', 'source');--> statement-breakpoint
CREATE TYPE "flywheel"."skill_test_status" AS ENUM('queued', 'running', 'passed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "flywheel"."status_card_state" AS ENUM('active', 'paused', 'error');--> statement-breakpoint
CREATE TYPE "flywheel"."summary_scope_kind" AS ENUM('company', 'project', 'agent');--> statement-breakpoint
CREATE TYPE "flywheel"."supervisor_action_kind" AS ENUM('retried', 'reconciled', 'released_and_rewoke', 'waited_and_rewoke', 'paged', 'woke_with_instructions', 'paused', 'resumed', 'cleared_error', 'cancelled_run', 'retried_run', 'force_released', 'raised_budget', 'reassigned', 'finding');--> statement-breakpoint
CREATE TYPE "flywheel"."task_activity_kind" AS ENUM('created', 'status_changed', 'assigned', 'priority_changed', 'relation_added', 'relation_removed', 'parent_changed', 'project_changed', 'commented', 'run_started', 'run_finished', 'blocked', 'unblocked', 'checked_out', 'released', 'wake_refused', 'comment_queued', 'approval_requested', 'approval_decided', 'question_asked', 'question_answered', 'budget_incident', 'supervisor_action', 'promoted', 'tool_call', 'secret_proposal', 'key_result_edited');--> statement-breakpoint
CREATE TYPE "flywheel"."task_relation_kind" AS ENUM('blocks', 'relates_to', 'duplicates');--> statement-breakpoint
CREATE TYPE "flywheel"."task_status" AS ENUM('triage', 'backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done', 'cancelled');--> statement-breakpoint
CREATE TYPE "flywheel"."threshold_kind" AS ENUM('warn', 'hard');--> statement-breakpoint
CREATE TYPE "flywheel"."tool_invocation_status" AS ENUM('pending', 'awaiting_approval', 'denied', 'executing', 'succeeded', 'failed', 'rate_limited');--> statement-breakpoint
CREATE TYPE "flywheel"."tool_policy_type" AS ENUM('allow', 'block', 'require_approval', 'rate_limit', 'trust_rule');--> statement-breakpoint
CREATE TYPE "flywheel"."tool_risk_level" AS ENUM('read', 'write', 'destructive');--> statement-breakpoint
CREATE TYPE "flywheel"."unpriced_usage_policy" AS ENUM('block', 'allow');--> statement-breakpoint
CREATE TYPE "flywheel"."verification_purpose" AS ENUM('email', 'password_reset');--> statement-breakpoint
CREATE TYPE "flywheel"."wake_reason" AS ENUM('assigned', 'reassigned', 'commented', 'mentioned', 'children_completed', 'continuation', 'dependency_cleared', 'reopened', 'cancelled', 'approval_approved', 'checked_out', 'scheduled', 'timer', 'manual', 'retry', 'recovery', 'question_answered', 'supervision');--> statement-breakpoint
CREATE TYPE "flywheel"."wake_status" AS ENUM('pending', 'claimed', 'coalesced', 'deferred', 'refused', 'done');--> statement-breakpoint
CREATE TYPE "flywheel"."watchdog_decision_kind" AS ENUM('snooze', 'dismiss', 'kill');--> statement-breakpoint
CREATE TABLE "flywheel"."access_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"account" text NOT NULL,
	"purpose" text NOT NULL,
	"origins" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"requested_by_kind" "flywheel"."actor_kind",
	"requested_by_id" uuid,
	"status" "flywheel"."access_request_status" DEFAULT 'pending' NOT NULL,
	"connection_id" uuid,
	"decided_by_kind" "flywheel"."actor_kind",
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_requests_requester_pair" CHECK (("flywheel"."access_requests"."requested_by_kind" IS NULL) = ("flywheel"."access_requests"."requested_by_id" IS NULL)),
	CONSTRAINT "access_requests_decider_pair" CHECK (("flywheel"."access_requests"."decided_by_kind" IS NULL) = ("flywheel"."access_requests"."decided_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."agent_action_audit" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"action" text NOT NULL,
	"status" integer NOT NULL,
	"result" text NOT NULL,
	"run_id" uuid,
	"task_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."agent_api_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"name" text NOT NULL,
	"purpose" text DEFAULT 'standing' NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"claims" jsonb NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."agent_skills" (
	"agent_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_skills_agent_id_skill_id_pk" PRIMARY KEY("agent_id","skill_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."agent_task_sessions" (
	"agent_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"harness" text NOT NULL,
	"session_id" text NOT NULL,
	"cwd" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_task_sessions_agent_id_task_id_pk" PRIMARY KEY("agent_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."agent_wakeup_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"task_id" uuid,
	"reason" "flywheel"."wake_reason" NOT NULL,
	"status" "flywheel"."wake_status" DEFAULT 'pending' NOT NULL,
	"requested_by_kind" "flywheel"."actor_kind",
	"requested_by_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"coalesced_count" integer DEFAULT 0 NOT NULL,
	"coalesced_into_id" uuid,
	"run_id" uuid,
	"refused_code" text,
	"not_before" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"claim_attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_wakeup_requests_idempotency_unique" UNIQUE("company_id","idempotency_key"),
	CONSTRAINT "agent_wakeup_requests_requested_by_pair" CHECK (("flywheel"."agent_wakeup_requests"."requested_by_kind" IS NULL) = ("flywheel"."agent_wakeup_requests"."requested_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."agents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"role" "flywheel"."agent_role" DEFAULT 'general' NOT NULL,
	"title" text NOT NULL,
	"charter" text DEFAULT '' NOT NULL,
	"status" "flywheel"."agent_status" DEFAULT 'active' NOT NULL,
	"reports_to_agent_id" uuid,
	"hired_by_agent_id" uuid,
	"harness" jsonb,
	"environment_id" uuid,
	"permissions" jsonb DEFAULT '{"preset":"standard","extraClaims":[],"revokedClaims":[],"boundary":null,"assignment":{"mode":"company_default","blockAssignment":false}}'::jsonb NOT NULL,
	"heartbeat" jsonb DEFAULT '{"enabled":true,"intervalSec":0,"wakeOnDemand":true,"maxConcurrentRuns":1,"skipTimerWhenNoActionableWork":true,"maxDailyRuns":null,"maxDailyCostCents":null}'::jsonb NOT NULL,
	"paused_at" timestamp with time zone,
	"pause_reason" "flywheel"."pause_reason",
	"last_error" text,
	"blocked_reason_code" text,
	"blocked_reason_params" jsonb,
	"blocked_since" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"last_check_in_at" timestamp with time zone,
	"hired_for_project_id" uuid,
	"avatar_seed" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agents_company_slug_unique" UNIQUE("company_id","slug")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."aggregator_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"secret_key" text NOT NULL,
	"status" text DEFAULT 'not_connected' NOT NULL,
	"url" text,
	"auth_kind" text DEFAULT 'api_key' NOT NULL,
	"oauth_state" text,
	"user_id" text,
	"tool_count" integer,
	"message_code" text DEFAULT 'not_connected' NOT NULL,
	"message_params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "aggregator_accounts_provider" CHECK ("flywheel"."aggregator_accounts"."provider" in ('composio', 'arcade', 'zapier', 'executor')),
	CONSTRAINT "aggregator_accounts_status" CHECK ("flywheel"."aggregator_accounts"."status" in ('not_connected', 'connected', 'unreachable', 'rejected')),
	CONSTRAINT "aggregator_accounts_message_code" CHECK ("flywheel"."aggregator_accounts"."message_code" in ('not_connected', 'connected', 'key_rejected', 'provider_error', 'unreachable')),
	CONSTRAINT "aggregator_accounts_auth_kind" CHECK ("flywheel"."aggregator_accounts"."auth_kind" in ('api_key', 'oauth'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."announcement_dismissals" (
	"announcement_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcement_dismissals_announcement_id_user_id_pk" PRIMARY KEY("announcement_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."announcements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"tone" text DEFAULT 'info' NOT NULL,
	"link_url" text,
	"published_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcements_tone" CHECK ("flywheel"."announcements"."tone" in ('info', 'warning'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."approval_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"author_kind" "flywheel"."actor_kind",
	"author_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_comments_author_pair" CHECK (("flywheel"."approval_comments"."author_kind" IS NULL) = ("flywheel"."approval_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."approvals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "flywheel"."approval_kind" NOT NULL,
	"status" "flywheel"."approval_status" DEFAULT 'pending' NOT NULL,
	"title" text NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"subject" jsonb DEFAULT '{"kind":"unrenderable"}'::jsonb NOT NULL,
	"requested_by_kind" "flywheel"."actor_kind",
	"requested_by_id" uuid,
	"decision_note" text,
	"decided_by_kind" "flywheel"."actor_kind",
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approvals_requested_by_pair" CHECK (("flywheel"."approvals"."requested_by_kind" IS NULL) = ("flywheel"."approvals"."requested_by_id" IS NULL)),
	CONSTRAINT "approvals_decided_by_pair" CHECK (("flywheel"."approvals"."decided_by_kind" IS NULL) = ("flywheel"."approvals"."decided_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."artifacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "flywheel"."artifact_kind" NOT NULL,
	"title" text NOT NULL,
	"asset_id" uuid,
	"document_id" uuid,
	"body" text,
	"task_id" uuid,
	"produced_by_run_id" uuid,
	"produced_by_agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifacts_one_source" CHECK ((case when "flywheel"."artifacts"."asset_id" is not null then 1 else 0 end + case when "flywheel"."artifacts"."document_id" is not null then 1 else 0 end + case when "flywheel"."artifacts"."body" is not null then 1 else 0 end) = 1),
	CONSTRAINT "artifacts_kind_source" CHECK (("flywheel"."artifacts"."kind" = 'document') = ("flywheel"."artifacts"."document_id" is not null) and ("flywheel"."artifacts"."kind" = 'text') = ("flywheel"."artifacts"."body" is not null))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text DEFAULT 'local' NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"sha256" text NOT NULL,
	"original_filename" text,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_created_by_pair" CHECK (("flywheel"."assets"."created_by_kind" IS NULL) = ("flywheel"."assets"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."board_api_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"company_id" uuid,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"last_four" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."browser_identities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"name" text NOT NULL,
	"origins" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"check_url" text NOT NULL,
	"device" jsonb NOT NULL,
	"has_proxy" boolean DEFAULT false NOT NULL,
	"has_state" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'unknown' NOT NULL,
	"status_detail" text,
	"last_checked_at" timestamp with time zone,
	"last_saved_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "browser_identities_status" CHECK ("flywheel"."browser_identities"."status" in ('unknown', 'signed_in', 'needs_sign_in'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."browser_instances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"provider_browser_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."browser_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"run_id" uuid,
	"request_key" text,
	"provider_run_id" text,
	"status" text DEFAULT 'creating' NOT NULL,
	"event_cursor" integer DEFAULT 0 NOT NULL,
	"accounted_cents" integer DEFAULT 0 NOT NULL,
	"progress" text,
	"result" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "browser_runs_status" CHECK ("flywheel"."browser_runs"."status" in ('creating', 'queued', 'running', 'completed', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."browser_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"agent_id" uuid,
	"connection_id" uuid NOT NULL,
	"identity_id" uuid,
	"environment_lease_id" uuid,
	"provider" text NOT NULL,
	"provider_session_id" text,
	"launcher" text,
	"endpoint_ref" text,
	"portable" boolean DEFAULT false NOT NULL,
	"desktop" boolean DEFAULT false NOT NULL,
	"billed_through_at" timestamp with time zone,
	"attach_failures" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'starting' NOT NULL,
	"stop_requested" text,
	"idle_deadline" timestamp with time zone,
	"keep_open" boolean DEFAULT false NOT NULL,
	"error" text,
	"next_poll_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "browser_sessions_status" CHECK ("flywheel"."browser_sessions"."status" in ('starting', 'running', 'idle', 'stopping', 'closed', 'failed')),
	CONSTRAINT "browser_sessions_provider" CHECK ("flywheel"."browser_sessions"."provider" in ('browser_use_cloud', 'self_hosted'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."browser_settings" (
	"connection_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"allowed_profile_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"max_cost_usd" text,
	"view" text DEFAULT 'page' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."budget_incidents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"scope_kind" "flywheel"."budget_scope_kind" NOT NULL,
	"scope_id" uuid NOT NULL,
	"window_kind" "flywheel"."budget_window_kind" NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"threshold_kind" "flywheel"."threshold_kind" NOT NULL,
	"amount_limit_cents" integer NOT NULL,
	"amount_observed_cents" numeric(20, 6) NOT NULL,
	"status" "flywheel"."incident_status" DEFAULT 'open' NOT NULL,
	"resolution" "flywheel"."incident_resolution",
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."budget_policies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"scope_kind" "flywheel"."budget_scope_kind" NOT NULL,
	"scope_id" uuid NOT NULL,
	"window_kind" "flywheel"."budget_window_kind" DEFAULT 'month' NOT NULL,
	"amount_cents" integer DEFAULT 0 NOT NULL,
	"reservation_cents" integer DEFAULT 0 NOT NULL,
	"warn_percent" integer DEFAULT 80 NOT NULL,
	"hard_stop_enabled" boolean DEFAULT true NOT NULL,
	"unpriced_usage_policy" "flywheel"."unpriced_usage_policy" DEFAULT 'allow' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_policies_scope_window_unique" UNIQUE("company_id","scope_kind","scope_id","window_kind"),
	CONSTRAINT "budget_policies_warn_range" CHECK ("flywheel"."budget_policies"."warn_percent" BETWEEN 1 AND 99),
	CONSTRAINT "budget_policies_amounts" CHECK ("flywheel"."budget_policies"."amount_cents" >= 0 AND "flywheel"."budget_policies"."reservation_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."budget_reservations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"project_id" uuid,
	"amount_cents" integer DEFAULT 0 NOT NULL,
	"state" "flywheel"."reservation_state" DEFAULT 'held' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "budget_reservations_policy_run_unique" UNIQUE("policy_id","run_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."case_attachments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "case_attachments_asset_id_unique" UNIQUE("asset_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."case_blockers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"cause" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	CONSTRAINT "case_blockers_created_by_pair" CHECK (("flywheel"."case_blockers"."created_by_kind" IS NULL) = ("flywheel"."case_blockers"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."case_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"kind" "flywheel"."case_event_kind" NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_kind" "flywheel"."actor_kind",
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "case_events_actor_pair" CHECK (("flywheel"."case_events"."actor_kind" IS NULL) = ("flywheel"."case_events"."actor_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."case_labels" (
	"case_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "case_labels_case_id_label_id_pk" PRIMARY KEY("case_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."case_task_links" (
	"case_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"role" text DEFAULT 'work' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "case_task_links_case_id_task_id_pk" PRIMARY KEY("case_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"pipeline_id" uuid,
	"stage_id" uuid,
	"identifier" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "flywheel"."case_status" DEFAULT 'open' NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"claimed_by_agent_id" uuid,
	"claimed_at" timestamp with time zone,
	"parent_case_id" uuid,
	"entered_stage_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cases_company_identifier_unique" UNIQUE("company_id","identifier"),
	CONSTRAINT "cases_created_by_pair" CHECK (("flywheel"."cases"."created_by_kind" IS NULL) = ("flywheel"."cases"."created_by_id" IS NULL)),
	CONSTRAINT "cases_priority_range" CHECK ("flywheel"."cases"."priority" BETWEEN 0 AND 4),
	CONSTRAINT "cases_claim_shape" CHECK (("flywheel"."cases"."claimed_by_agent_id" is null) = ("flywheel"."cases"."claimed_at" is null)),
	CONSTRAINT "cases_resolved_shape" CHECK (("flywheel"."cases"."status" = 'resolved') = ("flywheel"."cases"."resolved_at" is not null)),
	CONSTRAINT "cases_stage_needs_pipeline" CHECK ("flywheel"."cases"."stage_id" is null or "flywheel"."cases"."pipeline_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."chat_conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"external_conversation_id" text NOT NULL,
	"external_thread_id" text DEFAULT '' NOT NULL,
	"external_label" text DEFAULT '' NOT NULL,
	"routing_token" text,
	"provider_url" text,
	"is_direct_message" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"last_activity_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_conversations_state" CHECK ("flywheel"."chat_conversations"."state" in ('active', 'completed', 'unavailable'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."chat_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"conversation_id" uuid,
	"principal_id" uuid,
	"provider_event_id" text NOT NULL,
	"state" text DEFAULT 'received' NOT NULL,
	"outcome_code" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_deliveries_state" CHECK ("flywheel"."chat_deliveries"."state" in ('received', 'filtered', 'processed', 'failed')),
	CONSTRAINT "chat_deliveries_outcome_code" CHECK ("flywheel"."chat_deliveries"."outcome_code" is null or "flywheel"."chat_deliveries"."outcome_code" in ('delivered', 'at_mention_required', 'unlinked_person_refused', 'direct_messages_refused', 'group_chats_refused', 'endpoint_not_active', 'author_is_a_bot', 'unsupported_event', 'foreign_installation'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."chat_endpoints" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"public_id" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"provider_account_id" text,
	"provider_account_label" text,
	"bot_external_id" text,
	"bot_display_name" text,
	"bot_token_secret_key" text,
	"signing_secret_key" text,
	"client_secret_key" text,
	"app_private_key_secret_key" text,
	"provider_app_id" text,
	"repository_selection" text,
	"provider_client_id" text,
	"installed_by_user_id" uuid,
	"oauth_state" text,
	"capabilities" jsonb NOT NULL,
	"allow_direct_messages" boolean DEFAULT true NOT NULL,
	"require_at_mention" boolean DEFAULT true NOT NULL,
	"allow_group_chats" boolean DEFAULT false NOT NULL,
	"allow_unlinked_people" boolean DEFAULT false NOT NULL,
	"concurrency_policy" text DEFAULT 'queue' NOT NULL,
	"message_code" text DEFAULT 'install_pending' NOT NULL,
	"message_params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_event_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_endpoints_provider" CHECK ("flywheel"."chat_endpoints"."provider" in ('slack', 'discord', 'telegram', 'teams', 'email', 'github')),
	CONSTRAINT "chat_endpoints_status" CHECK ("flywheel"."chat_endpoints"."status" in ('draft', 'active', 'paused', 'attention', 'archived')),
	CONSTRAINT "chat_endpoints_repository_selection" CHECK ("flywheel"."chat_endpoints"."repository_selection" is null or "flywheel"."chat_endpoints"."repository_selection" in ('all', 'selected')),
	CONSTRAINT "chat_endpoints_concurrency" CHECK ("flywheel"."chat_endpoints"."concurrency_policy" in ('queue', 'drop')),
	CONSTRAINT "chat_endpoints_message_code" CHECK ("flywheel"."chat_endpoints"."message_code" in ('install_pending', 'listening', 'paused', 'token_rejected', 'last_event_failed', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."chat_external_principals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_account_id" text NOT NULL,
	"external_id" text NOT NULL,
	"kind" text DEFAULT 'user' NOT NULL,
	"display_name" text,
	"handle" text,
	"is_bot" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_external_principals_provider" CHECK ("flywheel"."chat_external_principals"."provider" in ('slack', 'discord', 'telegram', 'teams', 'email', 'github')),
	CONSTRAINT "chat_external_principals_kind" CHECK ("flywheel"."chat_external_principals"."kind" in ('user', 'bot', 'app'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."chat_identity_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"principal_id" uuid NOT NULL,
	"user_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"confirmed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_identity_links_status" CHECK ("flywheel"."chat_identity_links"."status" in ('pending', 'linked', 'revoked')),
	CONSTRAINT "chat_identity_links_linked_needs_user" CHECK ("flywheel"."chat_identity_links"."status" <> 'linked' or "flywheel"."chat_identity_links"."user_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."chat_message_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"delivery_id" uuid,
	"comment_id" uuid,
	"provider_message_id" text NOT NULL,
	"direction" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_message_links_direction" CHECK ("flywheel"."chat_message_links"."direction" in ('inbound', 'outbound'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."cli_auth_challenges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"device_code_hash" text NOT NULL,
	"user_code" text NOT NULL,
	"status" "flywheel"."cli_auth_status" DEFAULT 'pending' NOT NULL,
	"user_id" uuid,
	"label" text DEFAULT '' NOT NULL,
	"token_hash" text,
	"collected_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cli_auth_challenges_device_code_hash_unique" UNIQUE("device_code_hash"),
	CONSTRAINT "cli_auth_challenges_user_code_unique" UNIQUE("user_code")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."companies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"mission" text DEFAULT '' NOT NULL,
	"settings" jsonb NOT NULL,
	"task_key" text NOT NULL,
	"next_task_number" integer DEFAULT 1 NOT NULL,
	"next_case_number" integer DEFAULT 1 NOT NULL,
	"hindsight_bank_id" text,
	"pause_reason" "flywheel"."pause_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_slug_unique" UNIQUE("slug"),
	CONSTRAINT "companies_task_key_format" CHECK ("flywheel"."companies"."task_key" ~ '^[A-Z]{2,6}$')
);
--> statement-breakpoint
CREATE TABLE "flywheel"."company_exports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"bundle" jsonb NOT NULL,
	"counts" jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fidelity" jsonb NOT NULL,
	"bundle_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."company_import_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"target_company_id" uuid,
	"status" "flywheel"."import_job_status" DEFAULT 'previewed' NOT NULL,
	"request" jsonb NOT NULL,
	"preview" jsonb,
	"result" jsonb,
	"error" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "flywheel"."company_members" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "flywheel"."member_role" DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_members_company_id_user_id_pk" PRIMARY KEY("company_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."company_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"author_user_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."company_secret_bindings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"scope" "flywheel"."secret_scope" DEFAULT 'company' NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"config_path" text NOT NULL,
	"version_selector" text DEFAULT 'latest' NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_secret_bindings_target_type" CHECK ("flywheel"."company_secret_bindings"."target_type" in ('tool_connection', 'agent')),
	CONSTRAINT "company_secret_bindings_version_selector" CHECK ("flywheel"."company_secret_bindings"."version_selector" = 'latest' or "flywheel"."company_secret_bindings"."version_selector" ~ '^[1-9][0-9]*$')
);
--> statement-breakpoint
CREATE TABLE "flywheel"."company_secret_proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" "flywheel"."secret_proposal_status" DEFAULT 'pending' NOT NULL,
	"key" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"justification" text NOT NULL,
	"target_connection_id" uuid,
	"proposed_by_agent_id" uuid NOT NULL,
	"task_id" uuid,
	"run_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolved_by_kind" "flywheel"."actor_kind",
	"created_secret_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_secret_proposals_kind" CHECK ("flywheel"."company_secret_proposals"."kind" in ('secret', 'binding')),
	CONSTRAINT "company_secret_proposals_shape" CHECK (("flywheel"."company_secret_proposals"."kind" = 'secret' and "flywheel"."company_secret_proposals"."target_connection_id" is null) or ("flywheel"."company_secret_proposals"."kind" = 'binding' and "flywheel"."company_secret_proposals"."target_connection_id" is not null)),
	CONSTRAINT "company_secret_proposals_resolver_pair" CHECK (("flywheel"."company_secret_proposals"."resolved_by_kind" IS NULL) = ("flywheel"."company_secret_proposals"."resolved_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."company_secret_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"secret_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"ciphertext" text NOT NULL,
	"fingerprint_sha256" text NOT NULL,
	"status" "flywheel"."secret_version_status" DEFAULT 'current' NOT NULL,
	"created_by" uuid,
	"created_by_kind" "flywheel"."actor_kind",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "company_secret_versions_actor_pair" CHECK (("flywheel"."company_secret_versions"."created_by_kind" IS NULL) = ("flywheel"."company_secret_versions"."created_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."company_secrets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"ciphertext" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"scope" "flywheel"."secret_scope" DEFAULT 'company' NOT NULL,
	"owner_user_id" uuid,
	"user_secret_definition_id" uuid,
	"provider" text DEFAULT 'local_encrypted' NOT NULL,
	"latest_version" integer DEFAULT 1 NOT NULL,
	"fingerprint" text DEFAULT '' NOT NULL,
	"last_rotated_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_secrets_key_format" CHECK ("flywheel"."company_secrets"."key" ~ '^[A-Z][A-Z0-9_]{1,63}$'),
	CONSTRAINT "company_secrets_scope_shape" CHECK (("flywheel"."company_secrets"."scope" = 'company' and "flywheel"."company_secrets"."owner_user_id" is null) or ("flywheel"."company_secrets"."scope" = 'user' and "flywheel"."company_secrets"."owner_user_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."connection_grant_delegations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."connection_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"agent_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connection_grants_kind" CHECK (("flywheel"."connection_grants"."kind" = 'organization' and "flywheel"."connection_grants"."agent_id" is null) or ("flywheel"."connection_grants"."kind" = 'agent' and "flywheel"."connection_grants"."agent_id" is not null)),
	CONSTRAINT "connection_grants_status" CHECK ("flywheel"."connection_grants"."status" in ('active', 'revoked'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."connector_app_snapshots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"credential_key" text NOT NULL,
	"toolkit" text NOT NULL,
	"status" text NOT NULL,
	"accounts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error_at" timestamp with time zone,
	CONSTRAINT "connector_app_snapshots_status" CHECK ("flywheel"."connector_app_snapshots"."status" in ('connected', 'not_connected'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."connector_app_syncs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"credential_key" text NOT NULL,
	"lease_id" uuid NOT NULL,
	"status" text NOT NULL,
	"checked" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"last_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_app_syncs_status" CHECK ("flywheel"."connector_app_syncs"."status" in ('syncing', 'ready', 'error', 'unsupported'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."cost_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid,
	"task_id" uuid,
	"project_id" uuid,
	"run_id" uuid,
	"responsible_user_id" uuid,
	"idempotency_key" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_input_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_cents" numeric(20, 6) DEFAULT '0' NOT NULL,
	"status" "flywheel"."cost_status" NOT NULL,
	"pricing_version" text,
	"pricing" jsonb,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_events_company_key_unique" UNIQUE("company_id","idempotency_key"),
	CONSTRAINT "cost_events_non_negative" CHECK ("flywheel"."cost_events"."cost_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."decision_model_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"harness_kind" text NOT NULL,
	"model" text,
	"note" text DEFAULT '' NOT NULL,
	"chosen_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."decision_queue_items" (
	"queue_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_queue_items_queue_id_decision_id_pk" PRIMARY KEY("queue_id","decision_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."decision_queues" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"seed_rule" jsonb,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."decision_retention" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"keep_decided_days" integer DEFAULT 90 NOT NULL,
	"auto_archive" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."decision_training_examples" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"decision_id" uuid,
	"question" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"chosen_label" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."decision_triage" (
	"decision_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"snoozed_until" timestamp with time zone,
	"note" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_triage_decision_id_user_id_pk" PRIMARY KEY("decision_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"title" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" "flywheel"."decision_status" DEFAULT 'open' NOT NULL,
	"urgency" "flywheel"."decision_urgency" DEFAULT 'soon' NOT NULL,
	"task_id" uuid,
	"raised_by_kind" "flywheel"."actor_kind",
	"raised_by_id" uuid,
	"chosen_option_id" text,
	"reason" text,
	"decided_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decisions_raised_by_pair" CHECK (("flywheel"."decisions"."raised_by_kind" IS NULL) = ("flywheel"."decisions"."raised_by_id" IS NULL)),
	CONSTRAINT "decisions_decided_has_answer" CHECK (("flywheel"."decisions"."status" = 'decided') = ("flywheel"."decisions"."decided_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."document_annotation_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"annotation_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author_kind" "flywheel"."actor_kind",
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_annotation_comments_author_pair" CHECK (("flywheel"."document_annotation_comments"."author_kind" IS NULL) = ("flywheel"."document_annotation_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."document_annotations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"revision_id" uuid,
	"quote" text NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" uuid,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_annotations_created_by_pair" CHECK (("flywheel"."document_annotations"."created_by_kind" IS NULL) = ("flywheel"."document_annotations"."created_by_id" IS NULL)),
	CONSTRAINT "document_annotations_resolved_shape" CHECK (("flywheel"."document_annotations"."resolved_at" is null) = ("flywheel"."document_annotations"."resolved_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."document_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"body" text NOT NULL,
	"author_kind" "flywheel"."actor_kind",
	"author_id" uuid,
	"summary" text,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_revisions_document_number_unique" UNIQUE("document_id","revision_number"),
	CONSTRAINT "document_revisions_number_positive" CHECK ("flywheel"."document_revisions"."revision_number" >= 1),
	CONSTRAINT "document_revisions_author_pair" CHECK (("flywheel"."document_revisions"."author_kind" IS NULL) = ("flywheel"."document_revisions"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"owner_kind" "flywheel"."document_owner_kind" NOT NULL,
	"owner_id" uuid NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"format" "flywheel"."document_format" DEFAULT 'markdown' NOT NULL,
	"current_revision_id" uuid,
	"source_trust" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_owner_key_unique" UNIQUE("owner_kind","owner_id","key")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."environment_leases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"environment_id" uuid,
	"agent_id" uuid,
	"task_id" uuid,
	"run_id" uuid,
	"browser_session_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"lease_policy" text DEFAULT 'ephemeral' NOT NULL,
	"provider" text,
	"environment_name" text DEFAULT '' NOT NULL,
	"provider_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"provider_lease_id" text,
	"provider_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"failure_reason" text,
	"cleanup_attempts" integer DEFAULT 0 NOT NULL,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "environment_leases_status" CHECK ("flywheel"."environment_leases"."status" in ('pending', 'active', 'released', 'failed', 'pending_cleanup')),
	CONSTRAINT "environment_leases_policy" CHECK ("flywheel"."environment_leases"."lease_policy" in ('ephemeral', 'reusable'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."environments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"driver" text DEFAULT 'local' NOT NULL,
	"provider" text,
	"status" text DEFAULT 'active' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"env_vars" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_probe_at" timestamp with time zone,
	"last_probe_ok" boolean,
	"last_probe" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "environments_driver" CHECK ("flywheel"."environments"."driver" in ('local', 'ssh', 'sandbox')),
	CONSTRAINT "environments_status" CHECK ("flywheel"."environments"."status" in ('active', 'disabled')),
	CONSTRAINT "environments_provider_matches_driver" CHECK (("flywheel"."environments"."driver" = 'sandbox') = ("flywheel"."environments"."provider" is not null)),
	CONSTRAINT "environments_provider_known" CHECK ("flywheel"."environments"."provider" is null or "flywheel"."environments"."provider" in ('kubernetes', 'modal', 'fake'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."folder_items" (
	"folder_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folder_items_folder_id_item_id_pk" PRIMARY KEY("folder_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."folders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "flywheel"."folder_kind" NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"system_key" text,
	"position" integer DEFAULT 0 NOT NULL,
	"owner_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."hindsight_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"entity_kind" "flywheel"."hindsight_entity_kind" NOT NULL,
	"entity_id" uuid NOT NULL,
	"bank_id" text NOT NULL,
	"hindsight_kind" "flywheel"."hindsight_kind" NOT NULL,
	"hindsight_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hindsight_links_unique" UNIQUE("entity_kind","entity_id","hindsight_kind","hindsight_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."instance_database_backups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"size_bytes" bigint,
	"status" "flywheel"."backup_status" DEFAULT 'running' NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"started_by_user_id" uuid
);
--> statement-breakpoint
CREATE TABLE "flywheel"."instance_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"singleton_key" text DEFAULT 'default' NOT NULL,
	"general" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"experimental" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"default_environment_id" uuid,
	"draining_since" timestamp with time zone,
	"drain_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."instance_user_roles" (
	"user_id" uuid NOT NULL,
	"role" "flywheel"."instance_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"granted_by_user_id" uuid,
	CONSTRAINT "instance_user_roles_user_id_role_pk" PRIMARY KEY("user_id","role")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."invites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid,
	"type" "flywheel"."invite_type" NOT NULL,
	"email" text,
	"role" "flywheel"."member_role" DEFAULT 'member' NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "invites_company_required" CHECK ("flywheel"."invites"."type" = 'bootstrap_ceo' or "flywheel"."invites"."company_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."join_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "flywheel"."join_request_kind" NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"status" "flywheel"."join_request_status" DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "join_requests_one_open" UNIQUE("company_id","requested_by_user_id","status")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."labels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT 'neutral' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "labels_color" CHECK ("flywheel"."labels"."color" in ('neutral', 'info', 'success', 'warning', 'danger', 'primary'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."pipeline_automation_executions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"stage_id" uuid,
	"outcome" "flywheel"."automation_outcome" NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"task_id" uuid,
	"attempt" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."pipeline_stages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"owner_agent_id" uuid,
	"automation" jsonb,
	"is_terminal" boolean DEFAULT false NOT NULL,
	"sla_minutes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."pipeline_transitions" (
	"company_id" uuid NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"from_stage_id" uuid NOT NULL,
	"to_stage_id" uuid NOT NULL,
	"requires_approval" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipeline_transitions_from_stage_id_to_stage_id_pk" PRIMARY KEY("from_stage_id","to_stage_id"),
	CONSTRAINT "pipeline_transitions_not_self" CHECK ("flywheel"."pipeline_transitions"."from_stage_id" <> "flywheel"."pipeline_transitions"."to_stage_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."pipelines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"intake_form" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"next_case_number" integer DEFAULT 1 NOT NULL,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipelines_created_by_pair" CHECK (("flywheel"."pipelines"."created_by_kind" IS NULL) = ("flywheel"."pipelines"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_company_settings" (
	"plugin_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_company_settings_plugin_id_company_id_pk" PRIMARY KEY("plugin_id","company_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_config" (
	"plugin_id" uuid NOT NULL,
	"company_id" uuid,
	"key" text NOT NULL,
	"value" jsonb,
	"secret_key" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_config_one_of" CHECK (("flywheel"."plugin_config"."value" is null) or ("flywheel"."plugin_config"."secret_key" is null))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_job_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"job_key" text NOT NULL,
	"company_id" uuid,
	"status" "flywheel"."plugin_job_run_status" DEFAULT 'queued' NOT NULL,
	"triggered_by" text DEFAULT 'schedule' NOT NULL,
	"result" jsonb,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_job_schedules" (
	"plugin_id" uuid NOT NULL,
	"job_key" text NOT NULL,
	"next_due_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	CONSTRAINT "plugin_job_schedules_plugin_id_job_key_pk" PRIMARY KEY("plugin_id","job_key")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_lifecycle_acknowledgments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"event" "flywheel"."plugin_lifecycle_event" NOT NULL,
	"company_id" uuid,
	"ok" boolean NOT NULL,
	"error" text,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"company_id" uuid,
	"level" "flywheel"."plugin_log_level" NOT NULL,
	"message" text NOT NULL,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_managed_resources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"resource_key" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_migrations" (
	"plugin_id" uuid NOT NULL,
	"key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_migrations_plugin_id_key_pk" PRIMARY KEY("plugin_id","key")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_state" (
	"plugin_id" uuid NOT NULL,
	"company_id" uuid,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugin_webhook_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"endpoint_key" text NOT NULL,
	"company_id" uuid,
	"status" "flywheel"."plugin_delivery_status" DEFAULT 'received' NOT NULL,
	"signature_header_present" boolean DEFAULT false NOT NULL,
	"body_bytes" integer DEFAULT 0 NOT NULL,
	"response_status" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "flywheel"."plugins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_key" text NOT NULL,
	"version" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"status" "flywheel"."plugin_status" DEFAULT 'installed' NOT NULL,
	"plugin_dir" text NOT NULL,
	"schema_name" text NOT NULL,
	"last_error" text,
	"installed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugins_plugin_key_unique" UNIQUE("plugin_key"),
	CONSTRAINT "plugins_schema_name_unique" UNIQUE("schema_name")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."principal_permission_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"capability" text NOT NULL,
	"granted_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "principal_grants_uq" UNIQUE("company_id","user_id","capability")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"status" "flywheel"."project_status" DEFAULT 'planned' NOT NULL,
	"lead_kind" "flywheel"."actor_kind",
	"lead_id" uuid,
	"start_date" date,
	"target_date" date,
	"schedule_kind" "flywheel"."project_schedule_kind" DEFAULT 'asap' NOT NULL,
	"parent_project_id" uuid,
	"next_task_number" integer DEFAULT 1 NOT NULL,
	"pause_reason" "flywheel"."pause_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_company_key_unique" UNIQUE("company_id","key"),
	CONSTRAINT "projects_key_format" CHECK ("flywheel"."projects"."key" ~ '^[A-Z]{2,6}$'),
	CONSTRAINT "projects_lead_pair" CHECK (("flywheel"."projects"."lead_kind" IS NULL) = ("flywheel"."projects"."lead_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."public_mcp_clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"client_name" text DEFAULT '' NOT NULL,
	"redirect_uris" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_clients_client_id_unique" UNIQUE("client_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."public_mcp_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subscription_id" uuid NOT NULL,
	"event" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_status" integer,
	"delivered_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."public_mcp_device_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"device_code_hash" text NOT NULL,
	"user_code_hash" text NOT NULL,
	"requested_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"resource" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"grant_id" uuid,
	"consent_nonce_hash" text,
	"interval_seconds" integer DEFAULT 5 NOT NULL,
	"next_poll_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_device_requests_device_code_hash_unique" UNIQUE("device_code_hash"),
	CONSTRAINT "public_mcp_device_requests_user_code_hash_unique" UNIQUE("user_code_hash"),
	CONSTRAINT "public_mcp_device_status" CHECK ("flywheel"."public_mcp_device_requests"."status" in ('pending', 'approved', 'denied', 'consumed'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."public_mcp_file_tickets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"task_id" uuid,
	"asset_id" uuid,
	"content_type" text,
	"max_bytes" integer,
	"used_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_file_tickets_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "public_mcp_file_tickets_kind" CHECK ("flywheel"."public_mcp_file_tickets"."kind" in ('upload', 'download'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."public_mcp_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"resource" text DEFAULT '' NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"consent_shown" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."public_mcp_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"request_id" uuid NOT NULL,
	"arguments_hash" text NOT NULL,
	"status" text DEFAULT 'reserved' NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "public_mcp_receipts_status" CHECK ("flywheel"."public_mcp_receipts"."status" in ('reserved', 'completed'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."public_mcp_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"client_id" uuid NOT NULL,
	"redirect_uri" text NOT NULL,
	"resource" text DEFAULT '' NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"requested_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"code_challenge" text NOT NULL,
	"consent_nonce_hash" text NOT NULL,
	"decided_at" timestamp with time zone,
	"grant_id" uuid,
	"code_hash" text,
	"consumed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_requests_public_id_unique" UNIQUE("public_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."public_mcp_subscriptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"task_id" uuid,
	"url" text NOT NULL,
	"cursor_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"stopped_at" timestamp with time zone,
	"stop_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."public_mcp_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "public_mcp_tokens_kind" CHECK ("flywheel"."public_mcp_tokens"."kind" in ('access', 'refresh'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."queued_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"author_kind" "flywheel"."actor_kind",
	"author_id" uuid,
	"body" text NOT NULL,
	"mode" "flywheel"."queued_comment_mode" DEFAULT 'steer' NOT NULL,
	"position" integer NOT NULL,
	"status" "flywheel"."queued_comment_status" DEFAULT 'queued' NOT NULL,
	"delivered_run_id" uuid,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "queued_comments_author_pair" CHECK (("flywheel"."queued_comments"."author_kind" IS NULL) = ("flywheel"."queued_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."resource_memberships" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"resource_kind" "flywheel"."resource_kind" NOT NULL,
	"resource_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_memberships_company_id_user_id_resource_kind_resource_id_pk" PRIMARY KEY("company_id","user_id","resource_kind","resource_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."routine_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"routine_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"summary" text,
	"author_kind" "flywheel"."actor_kind",
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routine_revisions_routine_number_unique" UNIQUE("routine_id","revision_number"),
	CONSTRAINT "routine_revisions_number_positive" CHECK ("flywheel"."routine_revisions"."revision_number" >= 1),
	CONSTRAINT "routine_revisions_author_pair" CHECK (("flywheel"."routine_revisions"."author_kind" IS NULL) = ("flywheel"."routine_revisions"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."routine_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"routine_id" uuid NOT NULL,
	"trigger_id" uuid,
	"trigger" "flywheel"."routine_run_trigger" NOT NULL,
	"outcome" "flywheel"."routine_run_outcome" NOT NULL,
	"task_id" uuid,
	"detail" text DEFAULT '' NOT NULL,
	"started_by_kind" "flywheel"."actor_kind",
	"started_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routine_runs_started_by_pair" CHECK (("flywheel"."routine_runs"."started_by_kind" IS NULL) = ("flywheel"."routine_runs"."started_by_id" IS NULL)),
	CONSTRAINT "routine_runs_task_shape" CHECK (("flywheel"."routine_runs"."outcome" = 'materialised') = ("flywheel"."routine_runs"."task_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."routine_triggers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"routine_id" uuid NOT NULL,
	"kind" "flywheel"."routine_trigger_kind" NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"schedule" jsonb,
	"next_due_at" timestamp with time zone,
	"last_fired_at" timestamp with time zone,
	"public_id" text,
	"secret_hash" text,
	"secret_rotated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routine_triggers_schedule_shape" CHECK (("flywheel"."routine_triggers"."kind" = 'schedule') = ("flywheel"."routine_triggers"."schedule" is not null)),
	CONSTRAINT "routine_triggers_public_shape" CHECK (("flywheel"."routine_triggers"."kind" = 'public') = ("flywheel"."routine_triggers"."public_id" is not null and "flywheel"."routine_triggers"."secret_hash" is not null))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."routines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"task_title" text NOT NULL,
	"agent_id" uuid,
	"project_id" uuid,
	"priority" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"skip_when_open" boolean DEFAULT true NOT NULL,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routines_created_by_pair" CHECK (("flywheel"."routines"."created_by_kind" IS NULL) = ("flywheel"."routines"."created_by_id" IS NULL)),
	CONSTRAINT "routines_priority_range" CHECK ("flywheel"."routines"."priority" BETWEEN 0 AND 4)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."run_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" "flywheel"."run_event_kind" NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_events_run_seq_unique" UNIQUE("run_id","seq")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."run_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"stream" "flywheel"."log_stream" NOT NULL,
	"byte_offset" bigint NOT NULL,
	"byte_length" integer NOT NULL,
	"chunk" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_logs_run_seq_unique" UNIQUE("run_id","seq")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."run_usage_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"receipt" jsonb NOT NULL,
	"complete" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_usage_receipts_run_sequence_unique" UNIQUE("run_id","sequence"),
	CONSTRAINT "run_usage_receipts_sequence_positive" CHECK ("flywheel"."run_usage_receipts"."sequence" >= 1)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."run_watchdog_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"decision" "flywheel"."watchdog_decision_kind" NOT NULL,
	"snoozed_until" timestamp with time zone,
	"note" text,
	"decided_by_kind" "flywheel"."actor_kind",
	"decided_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_watchdog_decisions_actor_pair" CHECK (("flywheel"."run_watchdog_decisions"."decided_by_kind" IS NULL) = ("flywheel"."run_watchdog_decisions"."decided_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"task_id" uuid,
	"wake_id" uuid,
	"scope" "flywheel"."run_scope" NOT NULL,
	"invocation_source" "flywheel"."wake_reason" NOT NULL,
	"status" "flywheel"."run_status" DEFAULT 'queued' NOT NULL,
	"harness" text NOT NULL,
	"model" text,
	"session_id" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"retry_of_run_id" uuid,
	"retry_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"process_started_at" timestamp with time zone,
	"last_output_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"execution_control_deadline_at" timestamp with time zone,
	"exit_code" integer,
	"signal" text,
	"usage" jsonb,
	"cost_cents" integer,
	"outcome" text,
	"effects" jsonb,
	"failure_code" text,
	"failure_message" text,
	"summary" text,
	"result" jsonb,
	"marks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"log_bytes" bigint DEFAULT 0 NOT NULL,
	"next_event_seq" integer DEFAULT 1 NOT NULL,
	"watchdog" text DEFAULT 'ok' NOT NULL,
	"watchdog_snoozed_until" timestamp with time zone,
	"watchdog_dismissed" boolean DEFAULT false NOT NULL,
	"cancel_requested_at" timestamp with time zone,
	"force_fresh_session" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runs_attempt_positive" CHECK ("flywheel"."runs"."attempt" >= 1)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."secret_access_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"version" integer,
	"actor_kind" "flywheel"."actor_kind",
	"actor_id" uuid,
	"consumer" text NOT NULL,
	"connection_id" uuid,
	"run_id" uuid,
	"task_id" uuid,
	"outcome" text NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secret_access_events_outcome" CHECK ("flywheel"."secret_access_events"."outcome" in ('resolved', 'missing', 'not_bound', 'refused')),
	CONSTRAINT "secret_access_events_actor_pair" CHECK (("flywheel"."secret_access_events"."actor_kind" IS NULL) = ("flywheel"."secret_access_events"."actor_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."secret_provider_configs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text DEFAULT 'local_encrypted' NOT NULL,
	"display_name" text NOT NULL,
	"status" text DEFAULT 'ready' NOT NULL,
	"is_default" boolean DEFAULT true NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"health" text DEFAULT 'healthy' NOT NULL,
	"health_message" text,
	"health_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"user_agent" text,
	"created_ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."skill_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author_kind" "flywheel"."actor_kind",
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_comments_author_pair" CHECK (("flywheel"."skill_comments"."author_kind" IS NULL) = ("flywheel"."skill_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."skill_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"path" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_files_version_path_unique" UNIQUE("version_id","path"),
	CONSTRAINT "skill_files_path_relative" CHECK ("flywheel"."skill_files"."path" !~ '^/' and "flywheel"."skill_files"."path" !~ '(^|/)..(/|$)')
);
--> statement-breakpoint
CREATE TABLE "flywheel"."skill_policies" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"allowed_origins" jsonb DEFAULT '["authored","catalog","source"]'::jsonb NOT NULL,
	"allowed_slugs" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."skill_sources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"remote_url" text NOT NULL,
	"branch" text DEFAULT 'main' NOT NULL,
	"subpath" text DEFAULT '' NOT NULL,
	"credential_key" text,
	"last_refreshed_at" timestamp with time zone,
	"last_commit" text,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."skill_stars" (
	"skill_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_stars_skill_id_user_id_pk" PRIMARY KEY("skill_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."skill_test_inputs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"name" text NOT NULL,
	"prompt" text NOT NULL,
	"expects" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."skill_test_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"version_id" uuid,
	"input_id" uuid,
	"agent_id" uuid,
	"status" "flywheel"."skill_test_status" DEFAULT 'queued' NOT NULL,
	"task_id" uuid,
	"run_id" uuid,
	"output" text,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."skill_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"declared_version" text,
	"summary" text,
	"author_kind" "flywheel"."actor_kind",
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_versions_skill_number_unique" UNIQUE("skill_id","version_number"),
	CONSTRAINT "skill_versions_number_positive" CHECK ("flywheel"."skill_versions"."version_number" >= 1),
	CONSTRAINT "skill_versions_author_pair" CHECK (("flywheel"."skill_versions"."author_kind" IS NULL) = ("flywheel"."skill_versions"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."skills" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"origin" "flywheel"."skill_origin" DEFAULT 'authored' NOT NULL,
	"origin_ref" text,
	"source_id" uuid,
	"current_version_id" uuid,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"license" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skills_created_by_pair" CHECK (("flywheel"."skills"."created_by_kind" IS NULL) = ("flywheel"."skills"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."status_card_updates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"task_id" uuid,
	"task_identifier" text,
	"change_kind" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_card_updates_kind" CHECK ("flywheel"."status_card_updates"."change_kind" in ('joined', 'left', 'changed'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."status_cards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"title" text NOT NULL,
	"interest_prompt" text DEFAULT '' NOT NULL,
	"query" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state" "flywheel"."status_card_state" DEFAULT 'active' NOT NULL,
	"fingerprint" jsonb,
	"fingerprint_at" timestamp with time zone,
	"summary" text,
	"summary_at" timestamp with time zone,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_cards_created_by_pair" CHECK (("flywheel"."status_cards"."created_by_kind" IS NULL) = ("flywheel"."status_cards"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."summary_slot_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slot_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."summary_slots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"scope_kind" "flywheel"."summary_scope_kind" NOT NULL,
	"scope_id" uuid,
	"slot_key" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"generated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."supervisor_actions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid,
	"run_id" uuid,
	"agent_id" uuid,
	"cause" text NOT NULL,
	"action" "flywheel"."supervisor_action_kind" NOT NULL,
	"code" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"finding_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."supervisor_findings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"supervisor_agent_id" uuid,
	"run_id" uuid,
	"task_id" uuid,
	"subject_agent_id" uuid,
	"summary" text NOT NULL,
	"cause" text,
	"severity" text DEFAULT 'stuck' NOT NULL,
	"resolution" text,
	"resolved_by_action_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supervisor_findings_severity" CHECK ("flywheel"."supervisor_findings"."severity" in ('info', 'stuck', 'wrong'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."supervisor_limits" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"may_reassign" boolean DEFAULT true NOT NULL,
	"may_wake_with_instructions" boolean DEFAULT true NOT NULL,
	"may_pause_agents" boolean DEFAULT true NOT NULL,
	"may_cancel_runs" boolean DEFAULT true NOT NULL,
	"may_force_release" boolean DEFAULT true NOT NULL,
	"max_budget_raise_percent" integer DEFAULT 0 NOT NULL,
	"max_runs_per_hour" integer DEFAULT 4 NOT NULL,
	"page_after_minutes" integer DEFAULT 30 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_activity" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"actor_kind" "flywheel"."actor_kind",
	"actor_id" uuid,
	"kind" "flywheel"."task_activity_kind" NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_activity_actor_pair" CHECK (("flywheel"."task_activity"."actor_kind" IS NULL) = ("flywheel"."task_activity"."actor_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_approvals" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_approvals_task_id_approval_id_pk" PRIMARY KEY("task_id","approval_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_attachments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"comment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_attachments_asset_id_unique" UNIQUE("asset_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_blockers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"cause" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"run_id" uuid,
	"wake_id" uuid,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" "flywheel"."blocker_resolution"
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_checkouts" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"run_id" uuid,
	"checked_out_at" timestamp with time zone DEFAULT now() NOT NULL,
	"forced" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"author_kind" "flywheel"."actor_kind",
	"author_id" uuid,
	"body" text NOT NULL,
	"source_trust" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	CONSTRAINT "task_comments_author_pair" CHECK (("flywheel"."task_comments"."author_kind" IS NULL) = ("flywheel"."task_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_inbox_archives" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_inbox_archives_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_inbox_dismissals" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_inbox_dismissals_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_interactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"kind" "flywheel"."interaction_kind" NOT NULL,
	"status" "flywheel"."interaction_status" DEFAULT 'pending' NOT NULL,
	"title" text NOT NULL,
	"payload" jsonb NOT NULL,
	"result" jsonb,
	"requested_by_agent_id" uuid,
	"source_run_id" uuid,
	"idempotency_key" text,
	"resolved_by_kind" "flywheel"."actor_kind",
	"resolved_by_id" uuid,
	"resolved_at" timestamp with time zone,
	"delivery" "flywheel"."delivery_status" DEFAULT 'not_applicable' NOT NULL,
	"delivery_attempts" integer DEFAULT 0 NOT NULL,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_interactions_resolved_by_pair" CHECK (("flywheel"."task_interactions"."resolved_by_kind" IS NULL) = ("flywheel"."task_interactions"."resolved_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_labels" (
	"task_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_labels_task_id_label_id_pk" PRIMARY KEY("task_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_read_states" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_read_states_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."task_relations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"related_task_id" uuid NOT NULL,
	"kind" "flywheel"."task_relation_kind" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_relations_unique" UNIQUE("task_id","related_task_id","kind"),
	CONSTRAINT "task_relations_not_self" CHECK ("flywheel"."task_relations"."task_id" <> "flywheel"."task_relations"."related_task_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid,
	"identifier" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" "flywheel"."task_status" DEFAULT 'todo' NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"assignee_kind" "flywheel"."actor_kind",
	"assignee_id" uuid,
	"parent_task_id" uuid,
	"due_date" date,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"completed_at" timestamp with time zone,
	"blocked_reason_code" text,
	"blocked_reason_params" jsonb,
	"blocked_since" timestamp with time zone,
	"created_by_run_id" uuid,
	"conversation_agent_id" uuid,
	"conversation_user_id" uuid,
	"conversation_state" "flywheel"."conversation_state",
	"routine_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_company_identifier_unique" UNIQUE("company_id","identifier"),
	CONSTRAINT "tasks_priority_range" CHECK ("flywheel"."tasks"."priority" BETWEEN 0 AND 4),
	CONSTRAINT "tasks_assignee_pair" CHECK (("flywheel"."tasks"."assignee_kind" IS NULL) = ("flywheel"."tasks"."assignee_id" IS NULL)),
	CONSTRAINT "tasks_created_by_pair" CHECK (("flywheel"."tasks"."created_by_kind" IS NULL) = ("flywheel"."tasks"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_action_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"invocation_id" uuid NOT NULL,
	"approval_id" uuid,
	"task_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"canonical_arguments_hash" text NOT NULL,
	"arguments_preview" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sealed_arguments" text,
	"signature" text,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_action_requests_status" CHECK ("flywheel"."tool_action_requests"."status" in ('pending', 'approved', 'rejected', 'expired', 'executed', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_applications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_applications_type" CHECK ("flywheel"."tool_applications"."type" in ('mcp_stdio', 'mcp_http', 'rest_api')),
	CONSTRAINT "tool_applications_status" CHECK ("flywheel"."tool_applications"."status" in ('active', 'disabled', 'archived')),
	CONSTRAINT "tool_applications_key_format" CHECK ("flywheel"."tool_applications"."key" ~ '^[a-z][a-z0-9_-]{1,39}$')
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_access_audit_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"type" text NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"actor_kind" "flywheel"."actor_kind",
	"actor_id" uuid,
	"connection_id" uuid,
	"tool_name" text,
	"invocation_id" uuid,
	"reason_code" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_access_audit_events_outcome" CHECK ("flywheel"."tool_access_audit_events"."outcome" in ('pending', 'success', 'failure', 'denied')),
	CONSTRAINT "tool_access_audit_events_actor_pair" CHECK (("flywheel"."tool_access_audit_events"."actor_kind" IS NULL) = ("flywheel"."tool_access_audit_events"."actor_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_call_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"invocation_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_call_events_kind" CHECK ("flywheel"."tool_call_events"."kind" in ('decided', 'credential_resolved', 'upstream_started', 'upstream_finished', 'denied', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_catalog_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"name" text NOT NULL,
	"tool_name" text NOT NULL,
	"title" text,
	"description" text DEFAULT '' NOT NULL,
	"input_schema" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"risk_level" "flywheel"."tool_risk_level" DEFAULT 'read' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"quarantine_reason" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_catalog_entries_status" CHECK ("flywheel"."tool_catalog_entries"."status" in ('active', 'disabled', 'quarantined', 'removed'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_connections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"transport" text NOT NULL,
	"auth_kind" text DEFAULT 'api_key' NOT NULL,
	"credential_policy" text DEFAULT 'shared' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"credential_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stdio_template_key" text,
	"health" text DEFAULT 'unchecked' NOT NULL,
	"health_message" text,
	"health_checked_at" timestamp with time zone,
	"catalog_refreshed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_connections_transport" CHECK ("flywheel"."tool_connections"."transport" in ('mcp_http', 'local_stdio', 'rest_api')),
	CONSTRAINT "tool_connections_auth_kind" CHECK ("flywheel"."tool_connections"."auth_kind" in ('none', 'api_key', 'oauth')),
	CONSTRAINT "tool_connections_credential_policy" CHECK ("flywheel"."tool_connections"."credential_policy" in ('shared', 'per_agent')),
	CONSTRAINT "tool_connections_status" CHECK ("flywheel"."tool_connections"."status" in ('draft', 'active', 'disabled')),
	CONSTRAINT "tool_connections_health" CHECK ("flywheel"."tool_connections"."health" in ('unchecked', 'healthy', 'degraded', 'failed', 'missing_secret')),
	CONSTRAINT "tool_connections_stdio_needs_template" CHECK ("flywheel"."tool_connections"."transport" <> 'local_stdio' or "flywheel"."tool_connections"."stdio_template_key" is not null)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_invocations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid,
	"catalog_entry_id" uuid,
	"tool_name" text NOT NULL,
	"agent_id" uuid,
	"run_id" uuid,
	"task_id" uuid,
	"status" "flywheel"."tool_invocation_status" DEFAULT 'pending' NOT NULL,
	"decision" text,
	"reason" text,
	"policy_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"profile_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"arguments_hash" text NOT NULL,
	"arguments_summary" jsonb,
	"catalog_version_hash" text,
	"result_bytes" integer,
	"error_code" text,
	"latency_ms" integer,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_mcp_gateway_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"gateway_id" uuid NOT NULL,
	"token_id" uuid NOT NULL,
	"client_name" text DEFAULT '' NOT NULL,
	"protocol_version" text DEFAULT '' NOT NULL,
	"session_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_mcp_gateway_sessions_session_hash_unique" UNIQUE("session_hash")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_mcp_gateway_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"gateway_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_mcp_gateway_tokens_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_mcp_gateways" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"public_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"agent_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_mcp_gateways_status" CHECK ("flywheel"."tool_mcp_gateways"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_policies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"policy_type" "flywheel"."tool_policy_type" NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"selector" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_action_request_id" uuid,
	"created_by" uuid,
	"created_by_kind" "flywheel"."actor_kind",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_policies_actor_pair" CHECK (("flywheel"."tool_policies"."created_by_kind" IS NULL) = ("flywheel"."tool_policies"."created_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_profile_bindings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid,
	"priority" integer DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_profile_bindings_target" CHECK (("flywheel"."tool_profile_bindings"."target_type" = 'company' and "flywheel"."tool_profile_bindings"."target_id" is null) or ("flywheel"."tool_profile_bindings"."target_type" in ('agent', 'project') and "flywheel"."tool_profile_bindings"."target_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_profile_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"effect" text DEFAULT 'include' NOT NULL,
	"selector" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_profile_entries_effect" CHECK ("flywheel"."tool_profile_entries"."effect" in ('include', 'exclude'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"default_action" text DEFAULT 'deny' NOT NULL,
	"new_tools_reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_profiles_default_action" CHECK ("flywheel"."tool_profiles"."default_action" in ('allow', 'deny')),
	CONSTRAINT "tool_profiles_status" CHECK ("flywheel"."tool_profiles"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_rate_limit_counters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"counter_key" text NOT NULL,
	"window_kind" text NOT NULL,
	"window_start_at" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"reset_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_rate_limit_counters_window_kind" CHECK ("flywheel"."tool_rate_limit_counters"."window_kind" in ('minute', 'hour', 'day'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_runtime_slots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"slot_key" text NOT NULL,
	"status" text DEFAULT 'stopped' NOT NULL,
	"process_id" integer,
	"health" text DEFAULT 'unchecked' NOT NULL,
	"health_message" text,
	"workspace_id" uuid,
	"workspace_scope" text,
	"started_at" timestamp with time zone,
	"stopped_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"idle_expires_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_runtime_slots_status" CHECK ("flywheel"."tool_runtime_slots"."status" in ('starting', 'running', 'idle', 'stopped', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."tool_stdio_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"command" text NOT NULL,
	"args" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"env_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_stdio_templates_status" CHECK ("flywheel"."tool_stdio_templates"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."user_company_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"last_company_id" uuid,
	"preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."user_credentials" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"password_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."user_inbox_agent_policies" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"mode" "flywheel"."inbox_agent_mode" DEFAULT 'open' NOT NULL,
	"allowed_agent_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_inbox_agent_policies_company_id_user_id_pk" PRIMARY KEY("company_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."user_secret_definitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"usage_guidance" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_secret_definitions_status" CHECK ("flywheel"."user_secret_definitions"."status" in ('active', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."user_sidebar_preferences" (
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_sidebar_preferences_user_id_company_id_pk" PRIMARY KEY("user_id","company_id")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"display_name" text NOT NULL,
	"email" text,
	"avatar_seed" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"bio" text DEFAULT '' NOT NULL,
	"timezone" text,
	"last_seen_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."verifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"purpose" "flywheel"."verification_purpose" NOT NULL,
	"identifier" text NOT NULL,
	"value_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verifications_value_hash_unique" UNIQUE("value_hash")
);
--> statement-breakpoint
ALTER TABLE "flywheel"."access_requests" ADD CONSTRAINT "access_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."access_requests" ADD CONSTRAINT "access_requests_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_action_audit" ADD CONSTRAINT "agent_action_audit_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_action_audit" ADD CONSTRAINT "agent_action_audit_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_api_keys" ADD CONSTRAINT "agent_api_keys_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_api_keys" ADD CONSTRAINT "agent_api_keys_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_skills" ADD CONSTRAINT "agent_skills_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_skills" ADD CONSTRAINT "agent_skills_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "flywheel"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_task_sessions" ADD CONSTRAINT "agent_task_sessions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_task_sessions" ADD CONSTRAINT "agent_task_sessions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_task_sessions" ADD CONSTRAINT "agent_task_sessions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_wakeup_requests" ADD CONSTRAINT "agent_wakeup_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_wakeup_requests" ADD CONSTRAINT "agent_wakeup_requests_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_wakeup_requests" ADD CONSTRAINT "agent_wakeup_requests_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ADD CONSTRAINT "agents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ADD CONSTRAINT "agents_reports_to_agent_id_agents_id_fk" FOREIGN KEY ("reports_to_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ADD CONSTRAINT "agents_hired_by_agent_id_agents_id_fk" FOREIGN KEY ("hired_by_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ADD CONSTRAINT "agents_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "flywheel"."environments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ADD CONSTRAINT "agents_hired_for_project_id_projects_id_fk" FOREIGN KEY ("hired_for_project_id") REFERENCES "flywheel"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."aggregator_accounts" ADD CONSTRAINT "aggregator_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "flywheel"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."approval_comments" ADD CONSTRAINT "approval_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."approval_comments" ADD CONSTRAINT "approval_comments_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "flywheel"."approvals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."approvals" ADD CONSTRAINT "approvals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."artifacts" ADD CONSTRAINT "artifacts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."artifacts" ADD CONSTRAINT "artifacts_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "flywheel"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."artifacts" ADD CONSTRAINT "artifacts_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "flywheel"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."artifacts" ADD CONSTRAINT "artifacts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."artifacts" ADD CONSTRAINT "artifacts_produced_by_run_id_runs_id_fk" FOREIGN KEY ("produced_by_run_id") REFERENCES "flywheel"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."artifacts" ADD CONSTRAINT "artifacts_produced_by_agent_id_agents_id_fk" FOREIGN KEY ("produced_by_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."assets" ADD CONSTRAINT "assets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."board_api_keys" ADD CONSTRAINT "board_api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."board_api_keys" ADD CONSTRAINT "board_api_keys_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_identities" ADD CONSTRAINT "browser_identities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_identities" ADD CONSTRAINT "browser_identities_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_instances" ADD CONSTRAINT "browser_instances_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_instances" ADD CONSTRAINT "browser_instances_session_id_browser_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "flywheel"."browser_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_runs" ADD CONSTRAINT "browser_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_runs" ADD CONSTRAINT "browser_runs_session_id_browser_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "flywheel"."browser_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_sessions" ADD CONSTRAINT "browser_sessions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_sessions" ADD CONSTRAINT "browser_sessions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_sessions" ADD CONSTRAINT "browser_sessions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_sessions" ADD CONSTRAINT "browser_sessions_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_sessions" ADD CONSTRAINT "browser_sessions_identity_id_browser_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "flywheel"."browser_identities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_sessions" ADD CONSTRAINT "browser_sessions_environment_lease_id_environment_leases_id_fk" FOREIGN KEY ("environment_lease_id") REFERENCES "flywheel"."environment_leases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_settings" ADD CONSTRAINT "browser_settings_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_settings" ADD CONSTRAINT "browser_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."budget_incidents" ADD CONSTRAINT "budget_incidents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."budget_incidents" ADD CONSTRAINT "budget_incidents_policy_id_budget_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "flywheel"."budget_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."budget_policies" ADD CONSTRAINT "budget_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."budget_reservations" ADD CONSTRAINT "budget_reservations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."budget_reservations" ADD CONSTRAINT "budget_reservations_policy_id_budget_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "flywheel"."budget_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_attachments" ADD CONSTRAINT "case_attachments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_attachments" ADD CONSTRAINT "case_attachments_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "flywheel"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_attachments" ADD CONSTRAINT "case_attachments_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "flywheel"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_blockers" ADD CONSTRAINT "case_blockers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_blockers" ADD CONSTRAINT "case_blockers_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "flywheel"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_events" ADD CONSTRAINT "case_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_events" ADD CONSTRAINT "case_events_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "flywheel"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_labels" ADD CONSTRAINT "case_labels_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "flywheel"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_labels" ADD CONSTRAINT "case_labels_label_id_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "flywheel"."labels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_task_links" ADD CONSTRAINT "case_task_links_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "flywheel"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."case_task_links" ADD CONSTRAINT "case_task_links_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cases" ADD CONSTRAINT "cases_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cases" ADD CONSTRAINT "cases_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "flywheel"."pipelines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cases" ADD CONSTRAINT "cases_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "flywheel"."pipeline_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cases" ADD CONSTRAINT "cases_claimed_by_agent_id_agents_id_fk" FOREIGN KEY ("claimed_by_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cases" ADD CONSTRAINT "cases_parent_case_id_cases_id_fk" FOREIGN KEY ("parent_case_id") REFERENCES "flywheel"."cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_conversations" ADD CONSTRAINT "chat_conversations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_conversations" ADD CONSTRAINT "chat_conversations_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "flywheel"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_conversations" ADD CONSTRAINT "chat_conversations_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "flywheel"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_conversation_id_chat_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "flywheel"."chat_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_principal_id_chat_external_principals_id_fk" FOREIGN KEY ("principal_id") REFERENCES "flywheel"."chat_external_principals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_installed_by_user_id_users_id_fk" FOREIGN KEY ("installed_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_external_principals" ADD CONSTRAINT "chat_external_principals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_identity_links" ADD CONSTRAINT "chat_identity_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_identity_links" ADD CONSTRAINT "chat_identity_links_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "flywheel"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_identity_links" ADD CONSTRAINT "chat_identity_links_principal_id_chat_external_principals_id_fk" FOREIGN KEY ("principal_id") REFERENCES "flywheel"."chat_external_principals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_identity_links" ADD CONSTRAINT "chat_identity_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_message_links" ADD CONSTRAINT "chat_message_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_message_links" ADD CONSTRAINT "chat_message_links_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "flywheel"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_message_links" ADD CONSTRAINT "chat_message_links_conversation_id_chat_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "flywheel"."chat_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_message_links" ADD CONSTRAINT "chat_message_links_delivery_id_chat_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "flywheel"."chat_deliveries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."chat_message_links" ADD CONSTRAINT "chat_message_links_comment_id_task_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "flywheel"."task_comments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cli_auth_challenges" ADD CONSTRAINT "cli_auth_challenges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_exports" ADD CONSTRAINT "company_exports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_exports" ADD CONSTRAINT "company_exports_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_import_jobs" ADD CONSTRAINT "company_import_jobs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_import_jobs" ADD CONSTRAINT "company_import_jobs_target_company_id_companies_id_fk" FOREIGN KEY ("target_company_id") REFERENCES "flywheel"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_import_jobs" ADD CONSTRAINT "company_import_jobs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_members" ADD CONSTRAINT "company_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_members" ADD CONSTRAINT "company_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_notes" ADD CONSTRAINT "company_notes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_notes" ADD CONSTRAINT "company_notes_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secret_bindings" ADD CONSTRAINT "company_secret_bindings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_target_connection_id_tool_connections_id_fk" FOREIGN KEY ("target_connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_proposed_by_agent_id_agents_id_fk" FOREIGN KEY ("proposed_by_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "flywheel"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_created_secret_id_company_secrets_id_fk" FOREIGN KEY ("created_secret_id") REFERENCES "flywheel"."company_secrets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secret_versions" ADD CONSTRAINT "company_secret_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secret_versions" ADD CONSTRAINT "company_secret_versions_secret_id_company_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "flywheel"."company_secrets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secrets" ADD CONSTRAINT "company_secrets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secrets" ADD CONSTRAINT "company_secrets_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."company_secrets" ADD CONSTRAINT "company_secrets_user_secret_definition_id_user_secret_definitions_id_fk" FOREIGN KEY ("user_secret_definition_id") REFERENCES "flywheel"."user_secret_definitions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connection_grant_delegations" ADD CONSTRAINT "connection_grant_delegations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connection_grant_delegations" ADD CONSTRAINT "connection_grant_delegations_grant_id_connection_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "flywheel"."connection_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connection_grant_delegations" ADD CONSTRAINT "connection_grant_delegations_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connection_grants" ADD CONSTRAINT "connection_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connection_grants" ADD CONSTRAINT "connection_grants_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connection_grants" ADD CONSTRAINT "connection_grants_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connector_app_snapshots" ADD CONSTRAINT "connector_app_snapshots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connector_app_snapshots" ADD CONSTRAINT "connector_app_snapshots_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connector_app_snapshots" ADD CONSTRAINT "connector_app_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connector_app_syncs" ADD CONSTRAINT "connector_app_syncs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connector_app_syncs" ADD CONSTRAINT "connector_app_syncs_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."connector_app_syncs" ADD CONSTRAINT "connector_app_syncs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cost_events" ADD CONSTRAINT "cost_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cost_events" ADD CONSTRAINT "cost_events_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cost_events" ADD CONSTRAINT "cost_events_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."cost_events" ADD CONSTRAINT "cost_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "flywheel"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_model_settings" ADD CONSTRAINT "decision_model_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_model_settings" ADD CONSTRAINT "decision_model_settings_chosen_by_user_id_users_id_fk" FOREIGN KEY ("chosen_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_queue_items" ADD CONSTRAINT "decision_queue_items_queue_id_decision_queues_id_fk" FOREIGN KEY ("queue_id") REFERENCES "flywheel"."decision_queues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_queue_items" ADD CONSTRAINT "decision_queue_items_decision_id_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "flywheel"."decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_queues" ADD CONSTRAINT "decision_queues_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_retention" ADD CONSTRAINT "decision_retention_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_training_examples" ADD CONSTRAINT "decision_training_examples_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_training_examples" ADD CONSTRAINT "decision_training_examples_decision_id_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "flywheel"."decisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_triage" ADD CONSTRAINT "decision_triage_decision_id_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "flywheel"."decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decision_triage" ADD CONSTRAINT "decision_triage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decisions" ADD CONSTRAINT "decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decisions" ADD CONSTRAINT "decisions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."decisions" ADD CONSTRAINT "decisions_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."document_annotation_comments" ADD CONSTRAINT "document_annotation_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."document_annotation_comments" ADD CONSTRAINT "document_annotation_comments_annotation_id_document_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "flywheel"."document_annotations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."document_annotations" ADD CONSTRAINT "document_annotations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."document_annotations" ADD CONSTRAINT "document_annotations_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "flywheel"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."document_annotations" ADD CONSTRAINT "document_annotations_revision_id_document_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "flywheel"."document_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."document_annotations" ADD CONSTRAINT "document_annotations_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."document_revisions" ADD CONSTRAINT "document_revisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."document_revisions" ADD CONSTRAINT "document_revisions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "flywheel"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."documents" ADD CONSTRAINT "documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."documents" ADD CONSTRAINT "documents_current_revision_id_document_revisions_id_fk" FOREIGN KEY ("current_revision_id") REFERENCES "flywheel"."document_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."environment_leases" ADD CONSTRAINT "environment_leases_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."environment_leases" ADD CONSTRAINT "environment_leases_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "flywheel"."environments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."environment_leases" ADD CONSTRAINT "environment_leases_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."environment_leases" ADD CONSTRAINT "environment_leases_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."environment_leases" ADD CONSTRAINT "environment_leases_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "flywheel"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."environment_leases" ADD CONSTRAINT "environment_leases_browser_session_id_browser_sessions_id_fk" FOREIGN KEY ("browser_session_id") REFERENCES "flywheel"."browser_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."environments" ADD CONSTRAINT "environments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."folder_items" ADD CONSTRAINT "folder_items_folder_id_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "flywheel"."folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."folders" ADD CONSTRAINT "folders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."folders" ADD CONSTRAINT "folders_parent_id_folders_id_fk" FOREIGN KEY ("parent_id") REFERENCES "flywheel"."folders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."folders" ADD CONSTRAINT "folders_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."hindsight_links" ADD CONSTRAINT "hindsight_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."instance_database_backups" ADD CONSTRAINT "instance_database_backups_started_by_user_id_users_id_fk" FOREIGN KEY ("started_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."instance_settings" ADD CONSTRAINT "instance_settings_default_environment_id_environments_id_fk" FOREIGN KEY ("default_environment_id") REFERENCES "flywheel"."environments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."instance_user_roles" ADD CONSTRAINT "instance_user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."instance_user_roles" ADD CONSTRAINT "instance_user_roles_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."invites" ADD CONSTRAINT "invites_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."invites" ADD CONSTRAINT "invites_accepted_by_user_id_users_id_fk" FOREIGN KEY ("accepted_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."invites" ADD CONSTRAINT "invites_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."join_requests" ADD CONSTRAINT "join_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."join_requests" ADD CONSTRAINT "join_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."join_requests" ADD CONSTRAINT "join_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."labels" ADD CONSTRAINT "labels_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_automation_executions" ADD CONSTRAINT "pipeline_automation_executions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_automation_executions" ADD CONSTRAINT "pipeline_automation_executions_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "flywheel"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_automation_executions" ADD CONSTRAINT "pipeline_automation_executions_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "flywheel"."pipeline_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_automation_executions" ADD CONSTRAINT "pipeline_automation_executions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_stages" ADD CONSTRAINT "pipeline_stages_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_stages" ADD CONSTRAINT "pipeline_stages_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "flywheel"."pipelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_stages" ADD CONSTRAINT "pipeline_stages_owner_agent_id_agents_id_fk" FOREIGN KEY ("owner_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_transitions" ADD CONSTRAINT "pipeline_transitions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_transitions" ADD CONSTRAINT "pipeline_transitions_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "flywheel"."pipelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_transitions" ADD CONSTRAINT "pipeline_transitions_from_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("from_stage_id") REFERENCES "flywheel"."pipeline_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_transitions" ADD CONSTRAINT "pipeline_transitions_to_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("to_stage_id") REFERENCES "flywheel"."pipeline_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."pipelines" ADD CONSTRAINT "pipelines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_company_settings" ADD CONSTRAINT "plugin_company_settings_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_company_settings" ADD CONSTRAINT "plugin_company_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_config" ADD CONSTRAINT "plugin_config_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_config" ADD CONSTRAINT "plugin_config_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_job_runs" ADD CONSTRAINT "plugin_job_runs_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_job_runs" ADD CONSTRAINT "plugin_job_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_job_schedules" ADD CONSTRAINT "plugin_job_schedules_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_lifecycle_acknowledgments" ADD CONSTRAINT "plugin_lifecycle_acknowledgments_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_logs" ADD CONSTRAINT "plugin_logs_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_managed_resources" ADD CONSTRAINT "plugin_managed_resources_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_managed_resources" ADD CONSTRAINT "plugin_managed_resources_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_migrations" ADD CONSTRAINT "plugin_migrations_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_state" ADD CONSTRAINT "plugin_state_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_state" ADD CONSTRAINT "plugin_state_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugin_webhook_deliveries" ADD CONSTRAINT "plugin_webhook_deliveries_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "flywheel"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."plugins" ADD CONSTRAINT "plugins_installed_by_user_id_users_id_fk" FOREIGN KEY ("installed_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."principal_permission_grants" ADD CONSTRAINT "principal_permission_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."principal_permission_grants" ADD CONSTRAINT "principal_permission_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."principal_permission_grants" ADD CONSTRAINT "principal_permission_grants_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."projects" ADD CONSTRAINT "projects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."projects" ADD CONSTRAINT "projects_parent_project_id_projects_id_fk" FOREIGN KEY ("parent_project_id") REFERENCES "flywheel"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_deliveries" ADD CONSTRAINT "public_mcp_deliveries_subscription_id_public_mcp_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "flywheel"."public_mcp_subscriptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_device_requests" ADD CONSTRAINT "public_mcp_device_requests_client_id_public_mcp_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "flywheel"."public_mcp_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_file_tickets" ADD CONSTRAINT "public_mcp_file_tickets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_file_tickets" ADD CONSTRAINT "public_mcp_file_tickets_grant_id_public_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "flywheel"."public_mcp_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_file_tickets" ADD CONSTRAINT "public_mcp_file_tickets_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_grants" ADD CONSTRAINT "public_mcp_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_grants" ADD CONSTRAINT "public_mcp_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_grants" ADD CONSTRAINT "public_mcp_grants_client_id_public_mcp_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "flywheel"."public_mcp_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_receipts" ADD CONSTRAINT "public_mcp_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_receipts" ADD CONSTRAINT "public_mcp_receipts_grant_id_public_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "flywheel"."public_mcp_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_requests" ADD CONSTRAINT "public_mcp_requests_client_id_public_mcp_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "flywheel"."public_mcp_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_subscriptions" ADD CONSTRAINT "public_mcp_subscriptions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_subscriptions" ADD CONSTRAINT "public_mcp_subscriptions_grant_id_public_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "flywheel"."public_mcp_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_subscriptions" ADD CONSTRAINT "public_mcp_subscriptions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_tokens" ADD CONSTRAINT "public_mcp_tokens_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."public_mcp_tokens" ADD CONSTRAINT "public_mcp_tokens_grant_id_public_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "flywheel"."public_mcp_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."queued_comments" ADD CONSTRAINT "queued_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."queued_comments" ADD CONSTRAINT "queued_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."resource_memberships" ADD CONSTRAINT "resource_memberships_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."resource_memberships" ADD CONSTRAINT "resource_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_revisions" ADD CONSTRAINT "routine_revisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_revisions" ADD CONSTRAINT "routine_revisions_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "flywheel"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_runs" ADD CONSTRAINT "routine_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_runs" ADD CONSTRAINT "routine_runs_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "flywheel"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_runs" ADD CONSTRAINT "routine_runs_trigger_id_routine_triggers_id_fk" FOREIGN KEY ("trigger_id") REFERENCES "flywheel"."routine_triggers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_runs" ADD CONSTRAINT "routine_runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_triggers" ADD CONSTRAINT "routine_triggers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_triggers" ADD CONSTRAINT "routine_triggers_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "flywheel"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routines" ADD CONSTRAINT "routines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routines" ADD CONSTRAINT "routines_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routines" ADD CONSTRAINT "routines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "flywheel"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."run_events" ADD CONSTRAINT "run_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."run_events" ADD CONSTRAINT "run_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "flywheel"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."run_logs" ADD CONSTRAINT "run_logs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."run_logs" ADD CONSTRAINT "run_logs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "flywheel"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."run_usage_receipts" ADD CONSTRAINT "run_usage_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."run_watchdog_decisions" ADD CONSTRAINT "run_watchdog_decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."run_watchdog_decisions" ADD CONSTRAINT "run_watchdog_decisions_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "flywheel"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."runs" ADD CONSTRAINT "runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."runs" ADD CONSTRAINT "runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."runs" ADD CONSTRAINT "runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."runs" ADD CONSTRAINT "runs_wake_id_agent_wakeup_requests_id_fk" FOREIGN KEY ("wake_id") REFERENCES "flywheel"."agent_wakeup_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."secret_access_events" ADD CONSTRAINT "secret_access_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."secret_access_events" ADD CONSTRAINT "secret_access_events_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."secret_access_events" ADD CONSTRAINT "secret_access_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "flywheel"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."secret_access_events" ADD CONSTRAINT "secret_access_events_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."secret_provider_configs" ADD CONSTRAINT "secret_provider_configs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_comments" ADD CONSTRAINT "skill_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_comments" ADD CONSTRAINT "skill_comments_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "flywheel"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_files" ADD CONSTRAINT "skill_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_files" ADD CONSTRAINT "skill_files_version_id_skill_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "flywheel"."skill_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_policies" ADD CONSTRAINT "skill_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_sources" ADD CONSTRAINT "skill_sources_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_stars" ADD CONSTRAINT "skill_stars_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "flywheel"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_stars" ADD CONSTRAINT "skill_stars_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_test_inputs" ADD CONSTRAINT "skill_test_inputs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_test_inputs" ADD CONSTRAINT "skill_test_inputs_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "flywheel"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "flywheel"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_version_id_skill_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "flywheel"."skill_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_input_id_skill_test_inputs_id_fk" FOREIGN KEY ("input_id") REFERENCES "flywheel"."skill_test_inputs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_versions" ADD CONSTRAINT "skill_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_versions" ADD CONSTRAINT "skill_versions_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "flywheel"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skills" ADD CONSTRAINT "skills_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skills" ADD CONSTRAINT "skills_source_id_skill_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "flywheel"."skill_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skills" ADD CONSTRAINT "skills_current_version_id_skill_versions_id_fk" FOREIGN KEY ("current_version_id") REFERENCES "flywheel"."skill_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."status_card_updates" ADD CONSTRAINT "status_card_updates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."status_card_updates" ADD CONSTRAINT "status_card_updates_card_id_status_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "flywheel"."status_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."status_card_updates" ADD CONSTRAINT "status_card_updates_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."status_cards" ADD CONSTRAINT "status_cards_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."summary_slot_revisions" ADD CONSTRAINT "summary_slot_revisions_slot_id_summary_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "flywheel"."summary_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."summary_slots" ADD CONSTRAINT "summary_slots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_actions" ADD CONSTRAINT "supervisor_actions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_actions" ADD CONSTRAINT "supervisor_actions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_actions" ADD CONSTRAINT "supervisor_actions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_findings" ADD CONSTRAINT "supervisor_findings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_findings" ADD CONSTRAINT "supervisor_findings_supervisor_agent_id_agents_id_fk" FOREIGN KEY ("supervisor_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_findings" ADD CONSTRAINT "supervisor_findings_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_findings" ADD CONSTRAINT "supervisor_findings_subject_agent_id_agents_id_fk" FOREIGN KEY ("subject_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_limits" ADD CONSTRAINT "supervisor_limits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_activity" ADD CONSTRAINT "task_activity_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_activity" ADD CONSTRAINT "task_activity_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_approvals" ADD CONSTRAINT "task_approvals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_approvals" ADD CONSTRAINT "task_approvals_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_approvals" ADD CONSTRAINT "task_approvals_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "flywheel"."approvals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_attachments" ADD CONSTRAINT "task_attachments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_attachments" ADD CONSTRAINT "task_attachments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_attachments" ADD CONSTRAINT "task_attachments_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "flywheel"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_attachments" ADD CONSTRAINT "task_attachments_comment_id_task_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "flywheel"."task_comments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_blockers" ADD CONSTRAINT "task_blockers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_blockers" ADD CONSTRAINT "task_blockers_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_checkouts" ADD CONSTRAINT "task_checkouts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_checkouts" ADD CONSTRAINT "task_checkouts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_checkouts" ADD CONSTRAINT "task_checkouts_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_checkouts" ADD CONSTRAINT "task_checkouts_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "flywheel"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_comments" ADD CONSTRAINT "task_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_comments" ADD CONSTRAINT "task_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_inbox_archives" ADD CONSTRAINT "task_inbox_archives_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_inbox_archives" ADD CONSTRAINT "task_inbox_archives_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_inbox_archives" ADD CONSTRAINT "task_inbox_archives_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_inbox_dismissals" ADD CONSTRAINT "task_inbox_dismissals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_inbox_dismissals" ADD CONSTRAINT "task_inbox_dismissals_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_inbox_dismissals" ADD CONSTRAINT "task_inbox_dismissals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_interactions" ADD CONSTRAINT "task_interactions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_interactions" ADD CONSTRAINT "task_interactions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_interactions" ADD CONSTRAINT "task_interactions_requested_by_agent_id_agents_id_fk" FOREIGN KEY ("requested_by_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_labels" ADD CONSTRAINT "task_labels_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_labels" ADD CONSTRAINT "task_labels_label_id_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "flywheel"."labels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_read_states" ADD CONSTRAINT "task_read_states_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_read_states" ADD CONSTRAINT "task_read_states_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_read_states" ADD CONSTRAINT "task_read_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_relations" ADD CONSTRAINT "task_relations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_relations" ADD CONSTRAINT "task_relations_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_relations" ADD CONSTRAINT "task_relations_related_task_id_tasks_id_fk" FOREIGN KEY ("related_task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD CONSTRAINT "tasks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD CONSTRAINT "tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "flywheel"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD CONSTRAINT "tasks_parent_task_id_tasks_id_fk" FOREIGN KEY ("parent_task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD CONSTRAINT "tasks_conversation_agent_id_agents_id_fk" FOREIGN KEY ("conversation_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD CONSTRAINT "tasks_conversation_user_id_users_id_fk" FOREIGN KEY ("conversation_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_action_requests" ADD CONSTRAINT "tool_action_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_action_requests" ADD CONSTRAINT "tool_action_requests_invocation_id_tool_invocations_id_fk" FOREIGN KEY ("invocation_id") REFERENCES "flywheel"."tool_invocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_action_requests" ADD CONSTRAINT "tool_action_requests_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "flywheel"."approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_action_requests" ADD CONSTRAINT "tool_action_requests_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_applications" ADD CONSTRAINT "tool_applications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_access_audit_events" ADD CONSTRAINT "tool_access_audit_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_access_audit_events" ADD CONSTRAINT "tool_access_audit_events_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_access_audit_events" ADD CONSTRAINT "tool_access_audit_events_invocation_id_tool_invocations_id_fk" FOREIGN KEY ("invocation_id") REFERENCES "flywheel"."tool_invocations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_call_events" ADD CONSTRAINT "tool_call_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_call_events" ADD CONSTRAINT "tool_call_events_invocation_id_tool_invocations_id_fk" FOREIGN KEY ("invocation_id") REFERENCES "flywheel"."tool_invocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_catalog_entries" ADD CONSTRAINT "tool_catalog_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_catalog_entries" ADD CONSTRAINT "tool_catalog_entries_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_connections" ADD CONSTRAINT "tool_connections_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_connections" ADD CONSTRAINT "tool_connections_application_id_tool_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "flywheel"."tool_applications"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_invocations" ADD CONSTRAINT "tool_invocations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_invocations" ADD CONSTRAINT "tool_invocations_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_invocations" ADD CONSTRAINT "tool_invocations_catalog_entry_id_tool_catalog_entries_id_fk" FOREIGN KEY ("catalog_entry_id") REFERENCES "flywheel"."tool_catalog_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_invocations" ADD CONSTRAINT "tool_invocations_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_invocations" ADD CONSTRAINT "tool_invocations_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "flywheel"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_invocations" ADD CONSTRAINT "tool_invocations_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_mcp_gateway_sessions" ADD CONSTRAINT "tool_mcp_gateway_sessions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_mcp_gateway_sessions" ADD CONSTRAINT "tool_mcp_gateway_sessions_gateway_id_tool_mcp_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "flywheel"."tool_mcp_gateways"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_mcp_gateway_sessions" ADD CONSTRAINT "tool_mcp_gateway_sessions_token_id_tool_mcp_gateway_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "flywheel"."tool_mcp_gateway_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_mcp_gateway_tokens" ADD CONSTRAINT "tool_mcp_gateway_tokens_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_mcp_gateway_tokens" ADD CONSTRAINT "tool_mcp_gateway_tokens_gateway_id_tool_mcp_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "flywheel"."tool_mcp_gateways"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_mcp_gateways" ADD CONSTRAINT "tool_mcp_gateways_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_mcp_gateways" ADD CONSTRAINT "tool_mcp_gateways_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_policies" ADD CONSTRAINT "tool_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_profile_bindings" ADD CONSTRAINT "tool_profile_bindings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_profile_bindings" ADD CONSTRAINT "tool_profile_bindings_profile_id_tool_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "flywheel"."tool_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_profile_entries" ADD CONSTRAINT "tool_profile_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_profile_entries" ADD CONSTRAINT "tool_profile_entries_profile_id_tool_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "flywheel"."tool_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_profiles" ADD CONSTRAINT "tool_profiles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_rate_limit_counters" ADD CONSTRAINT "tool_rate_limit_counters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_rate_limit_counters" ADD CONSTRAINT "tool_rate_limit_counters_policy_id_tool_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "flywheel"."tool_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_runtime_slots" ADD CONSTRAINT "tool_runtime_slots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_runtime_slots" ADD CONSTRAINT "tool_runtime_slots_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "flywheel"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."tool_stdio_templates" ADD CONSTRAINT "tool_stdio_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."user_company_preferences" ADD CONSTRAINT "user_company_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."user_company_preferences" ADD CONSTRAINT "user_company_preferences_last_company_id_companies_id_fk" FOREIGN KEY ("last_company_id") REFERENCES "flywheel"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."user_credentials" ADD CONSTRAINT "user_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."user_inbox_agent_policies" ADD CONSTRAINT "user_inbox_agent_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."user_inbox_agent_policies" ADD CONSTRAINT "user_inbox_agent_policies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."user_secret_definitions" ADD CONSTRAINT "user_secret_definitions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."user_sidebar_preferences" ADD CONSTRAINT "user_sidebar_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."user_sidebar_preferences" ADD CONSTRAINT "user_sidebar_preferences_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_requests_open_uq" ON "flywheel"."access_requests" USING btree ("company_id","account") WHERE "flywheel"."access_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "agent_action_audit_company_created_idx" ON "flywheel"."agent_action_audit" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_action_audit_agent_idx" ON "flywheel"."agent_action_audit" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_api_keys_agent_idx" ON "flywheel"."agent_api_keys" USING btree ("company_id","agent_id");--> statement-breakpoint
CREATE INDEX "agent_skills_skill_idx" ON "flywheel"."agent_skills" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "agent_wakeup_requests_due_idx" ON "flywheel"."agent_wakeup_requests" USING btree ("status","not_before","created_at");--> statement-breakpoint
CREATE INDEX "agent_wakeup_requests_agent_idx" ON "flywheel"."agent_wakeup_requests" USING btree ("agent_id","status");--> statement-breakpoint
CREATE INDEX "agent_wakeup_requests_task_idx" ON "flywheel"."agent_wakeup_requests" USING btree ("task_id","status");--> statement-breakpoint
CREATE INDEX "agents_company_id_idx" ON "flywheel"."agents" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "agents_reports_to_idx" ON "flywheel"."agents" USING btree ("reports_to_agent_id");--> statement-breakpoint
CREATE INDEX "agents_last_check_in_idx" ON "flywheel"."agents" USING btree ("last_check_in_at");--> statement-breakpoint
CREATE UNIQUE INDEX "aggregator_accounts_oauth_state_uq" ON "flywheel"."aggregator_accounts" USING btree ("oauth_state");--> statement-breakpoint
CREATE UNIQUE INDEX "aggregator_accounts_company_provider_uq" ON "flywheel"."aggregator_accounts" USING btree ("company_id","provider");--> statement-breakpoint
CREATE INDEX "announcements_published_idx" ON "flywheel"."announcements" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "approval_comments_approval_idx" ON "flywheel"."approval_comments" USING btree ("approval_id","created_at");--> statement-breakpoint
CREATE INDEX "approvals_company_status_idx" ON "flywheel"."approvals" USING btree ("company_id","status","kind");--> statement-breakpoint
CREATE INDEX "artifacts_company_created_idx" ON "flywheel"."artifacts" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "artifacts_task_idx" ON "flywheel"."artifacts" USING btree ("company_id","task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_company_object_key_uq" ON "flywheel"."assets" USING btree ("company_id","object_key");--> statement-breakpoint
CREATE INDEX "assets_company_created_idx" ON "flywheel"."assets" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "board_api_keys_user_idx" ON "flywheel"."board_api_keys" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "browser_identities_connection_idx" ON "flywheel"."browser_identities" USING btree ("company_id","connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "browser_instances_provider_uq" ON "flywheel"."browser_instances" USING btree ("provider_browser_id");--> statement-breakpoint
CREATE INDEX "browser_instances_session_idx" ON "flywheel"."browser_instances" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "browser_runs_request_uq" ON "flywheel"."browser_runs" USING btree ("session_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "browser_runs_provider_uq" ON "flywheel"."browser_runs" USING btree ("provider_run_id");--> statement-breakpoint
CREATE INDEX "browser_runs_session_idx" ON "flywheel"."browser_runs" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "browser_sessions_task_idx" ON "flywheel"."browser_sessions" USING btree ("company_id","task_id");--> statement-breakpoint
CREATE INDEX "browser_sessions_poll_idx" ON "flywheel"."browser_sessions" USING btree ("next_poll_at");--> statement-breakpoint
CREATE UNIQUE INDEX "browser_sessions_provider_uq" ON "flywheel"."browser_sessions" USING btree ("provider_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "budget_incidents_open_unique" ON "flywheel"."budget_incidents" USING btree ("policy_id","window_start","threshold_kind") WHERE "flywheel"."budget_incidents"."status" = 'open';--> statement-breakpoint
CREATE INDEX "budget_incidents_company_status_idx" ON "flywheel"."budget_incidents" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "budget_reservations_held_idx" ON "flywheel"."budget_reservations" USING btree ("policy_id","state");--> statement-breakpoint
CREATE INDEX "case_attachments_case_idx" ON "flywheel"."case_attachments" USING btree ("company_id","case_id");--> statement-breakpoint
CREATE INDEX "case_blockers_case_idx" ON "flywheel"."case_blockers" USING btree ("case_id","since");--> statement-breakpoint
CREATE INDEX "case_blockers_open_idx" ON "flywheel"."case_blockers" USING btree ("company_id","resolved_at");--> statement-breakpoint
CREATE INDEX "case_events_case_idx" ON "flywheel"."case_events" USING btree ("case_id","created_at");--> statement-breakpoint
CREATE INDEX "case_labels_label_idx" ON "flywheel"."case_labels" USING btree ("label_id");--> statement-breakpoint
CREATE INDEX "case_task_links_task_idx" ON "flywheel"."case_task_links" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "cases_company_status_idx" ON "flywheel"."cases" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "cases_pipeline_stage_idx" ON "flywheel"."cases" USING btree ("pipeline_id","stage_id");--> statement-breakpoint
CREATE INDEX "cases_parent_idx" ON "flywheel"."cases" USING btree ("parent_case_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_conversations_thread_uq" ON "flywheel"."chat_conversations" USING btree ("endpoint_id","external_conversation_id","external_thread_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_conversations_routing_token_uq" ON "flywheel"."chat_conversations" USING btree ("endpoint_id","routing_token");--> statement-breakpoint
CREATE INDEX "chat_conversations_company_task_idx" ON "flywheel"."chat_conversations" USING btree ("company_id","task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_deliveries_event_uq" ON "flywheel"."chat_deliveries" USING btree ("endpoint_id","provider_event_id");--> statement-breakpoint
CREATE INDEX "chat_deliveries_endpoint_received_idx" ON "flywheel"."chat_deliveries" USING btree ("endpoint_id","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_endpoints_public_id_uq" ON "flywheel"."chat_endpoints" USING btree ("public_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_endpoints_oauth_state_uq" ON "flywheel"."chat_endpoints" USING btree ("oauth_state");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_endpoints_connection_uq" ON "flywheel"."chat_endpoints" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_endpoints_live_bot_uq" ON "flywheel"."chat_endpoints" USING btree ("provider","provider_account_id","bot_external_id") WHERE status in ('active', 'paused', 'attention') and provider_account_id is not null and bot_external_id is not null;--> statement-breakpoint
CREATE INDEX "chat_endpoints_company_status_idx" ON "flywheel"."chat_endpoints" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "chat_endpoints_company_agent_idx" ON "flywheel"."chat_endpoints" USING btree ("company_id","agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_external_principals_external_uq" ON "flywheel"."chat_external_principals" USING btree ("company_id","provider","provider_account_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_identity_links_endpoint_principal_uq" ON "flywheel"."chat_identity_links" USING btree ("endpoint_id","principal_id");--> statement-breakpoint
CREATE INDEX "chat_identity_links_user_idx" ON "flywheel"."chat_identity_links" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_message_links_provider_message_uq" ON "flywheel"."chat_message_links" USING btree ("conversation_id","provider_message_id");--> statement-breakpoint
CREATE INDEX "chat_message_links_comment_idx" ON "flywheel"."chat_message_links" USING btree ("company_id","comment_id");--> statement-breakpoint
CREATE INDEX "cli_auth_challenges_expiry_idx" ON "flywheel"."cli_auth_challenges" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "company_exports_company_idx" ON "flywheel"."company_exports" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "company_import_jobs_company_idx" ON "flywheel"."company_import_jobs" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "company_notes_company_created_idx" ON "flywheel"."company_notes" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "company_secret_bindings_target_path_uq" ON "flywheel"."company_secret_bindings" USING btree ("company_id","target_type","target_id","config_path");--> statement-breakpoint
CREATE INDEX "company_secret_bindings_key_idx" ON "flywheel"."company_secret_bindings" USING btree ("company_id","key");--> statement-breakpoint
CREATE INDEX "company_secret_proposals_company_status_idx" ON "flywheel"."company_secret_proposals" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "company_secret_proposals_expiry_idx" ON "flywheel"."company_secret_proposals" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "company_secret_proposals_open_uq" ON "flywheel"."company_secret_proposals" USING btree ("company_id","proposed_by_agent_id","key") WHERE "flywheel"."company_secret_proposals"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "company_secret_versions_secret_version_uq" ON "flywheel"."company_secret_versions" USING btree ("secret_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "company_secret_versions_one_current_uq" ON "flywheel"."company_secret_versions" USING btree ("secret_id") WHERE "flywheel"."company_secret_versions"."status" = 'current';--> statement-breakpoint
CREATE INDEX "company_secret_versions_secret_idx" ON "flywheel"."company_secret_versions" USING btree ("secret_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "company_secrets_company_key_unique" ON "flywheel"."company_secrets" USING btree ("company_id","key") WHERE "flywheel"."company_secrets"."scope" = 'company';--> statement-breakpoint
CREATE UNIQUE INDEX "company_secrets_user_key_unique" ON "flywheel"."company_secrets" USING btree ("company_id","key","owner_user_id") WHERE "flywheel"."company_secrets"."scope" = 'user';--> statement-breakpoint
CREATE UNIQUE INDEX "connection_grant_delegations_grant_agent_uq" ON "flywheel"."connection_grant_delegations" USING btree ("grant_id","agent_id");--> statement-breakpoint
CREATE INDEX "connection_grant_delegations_agent_idx" ON "flywheel"."connection_grant_delegations" USING btree ("company_id","agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connection_grants_connection_agent_uq" ON "flywheel"."connection_grants" USING btree ("connection_id","agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connection_grants_connection_org_uq" ON "flywheel"."connection_grants" USING btree ("connection_id") WHERE "flywheel"."connection_grants"."kind" = 'organization';--> statement-breakpoint
CREATE UNIQUE INDEX "connector_app_snapshots_owner_toolkit_uq" ON "flywheel"."connector_app_snapshots" USING btree ("company_id","connection_id","user_id","toolkit");--> statement-breakpoint
CREATE INDEX "connector_app_snapshots_company_status_idx" ON "flywheel"."connector_app_snapshots" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "connector_app_syncs_owner_credential_uq" ON "flywheel"."connector_app_syncs" USING btree ("company_id","connection_id","user_id","credential_key");--> statement-breakpoint
CREATE INDEX "cost_events_company_occurred_idx" ON "flywheel"."cost_events" USING btree ("company_id","occurred_at");--> statement-breakpoint
CREATE INDEX "cost_events_agent_occurred_idx" ON "flywheel"."cost_events" USING btree ("agent_id","occurred_at");--> statement-breakpoint
CREATE INDEX "cost_events_project_occurred_idx" ON "flywheel"."cost_events" USING btree ("project_id","occurred_at");--> statement-breakpoint
CREATE INDEX "cost_events_task_idx" ON "flywheel"."cost_events" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "cost_events_run_idx" ON "flywheel"."cost_events" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "decision_model_settings_company_idx" ON "flywheel"."decision_model_settings" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "decision_queue_items_decision_idx" ON "flywheel"."decision_queue_items" USING btree ("decision_id");--> statement-breakpoint
CREATE UNIQUE INDEX "decision_queues_company_key_uq" ON "flywheel"."decision_queues" USING btree ("company_id","key");--> statement-breakpoint
CREATE INDEX "decision_queues_company_position_idx" ON "flywheel"."decision_queues" USING btree ("company_id","position");--> statement-breakpoint
CREATE INDEX "decision_training_company_idx" ON "flywheel"."decision_training_examples" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "decisions_company_status_idx" ON "flywheel"."decisions" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "decisions_company_archived_idx" ON "flywheel"."decisions" USING btree ("company_id","archived_at");--> statement-breakpoint
CREATE INDEX "document_annotation_comments_annotation_idx" ON "flywheel"."document_annotation_comments" USING btree ("annotation_id","created_at");--> statement-breakpoint
CREATE INDEX "document_annotations_document_idx" ON "flywheel"."document_annotations" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE INDEX "documents_company_owner_idx" ON "flywheel"."documents" USING btree ("company_id","owner_kind","owner_id");--> statement-breakpoint
CREATE INDEX "environment_leases_company_environment_status_idx" ON "flywheel"."environment_leases" USING btree ("company_id","environment_id","status");--> statement-breakpoint
CREATE INDEX "environment_leases_run_idx" ON "flywheel"."environment_leases" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "environment_leases_company_expires_idx" ON "flywheel"."environment_leases" USING btree ("company_id","expires_at");--> statement-breakpoint
CREATE INDEX "environment_leases_cleanup_idx" ON "flywheel"."environment_leases" USING btree ("status","cleanup_attempts");--> statement-breakpoint
CREATE INDEX "environment_leases_browser_session_idx" ON "flywheel"."environment_leases" USING btree ("browser_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "environments_company_name_uq" ON "flywheel"."environments" USING btree ("company_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "environments_company_default_uq" ON "flywheel"."environments" USING btree ("company_id") WHERE "flywheel"."environments"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "environments_company_local_uq" ON "flywheel"."environments" USING btree ("company_id") WHERE "flywheel"."environments"."driver" = 'local';--> statement-breakpoint
CREATE INDEX "environments_company_driver_idx" ON "flywheel"."environments" USING btree ("company_id","driver");--> statement-breakpoint
CREATE INDEX "folder_items_item_idx" ON "flywheel"."folder_items" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "folders_company_kind_slug_uq" ON "flywheel"."folders" USING btree ("company_id","kind","slug");--> statement-breakpoint
CREATE INDEX "folders_company_kind_position_idx" ON "flywheel"."folders" USING btree ("company_id","kind","position");--> statement-breakpoint
CREATE INDEX "hindsight_links_company_idx" ON "flywheel"."hindsight_links" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "instance_database_backups_started_idx" ON "flywheel"."instance_database_backups" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "instance_settings_singleton_uq" ON "flywheel"."instance_settings" USING btree ("singleton_key");--> statement-breakpoint
CREATE INDEX "invites_company_idx" ON "flywheel"."invites" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "join_requests_company_status_idx" ON "flywheel"."join_requests" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "labels_company_name_uq" ON "flywheel"."labels" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE INDEX "pipeline_automation_case_idx" ON "flywheel"."pipeline_automation_executions" USING btree ("case_id","created_at");--> statement-breakpoint
CREATE INDEX "pipeline_automation_stage_idx" ON "flywheel"."pipeline_automation_executions" USING btree ("stage_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_stages_pipeline_key_uq" ON "flywheel"."pipeline_stages" USING btree ("pipeline_id","key");--> statement-breakpoint
CREATE INDEX "pipeline_stages_pipeline_position_idx" ON "flywheel"."pipeline_stages" USING btree ("pipeline_id","position");--> statement-breakpoint
CREATE INDEX "pipeline_transitions_pipeline_idx" ON "flywheel"."pipeline_transitions" USING btree ("pipeline_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pipelines_company_key_uq" ON "flywheel"."pipelines" USING btree ("company_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_config_scope_key_uq" ON "flywheel"."plugin_config" USING btree ("plugin_id",coalesce("company_id", '00000000-0000-0000-0000-000000000000'),"key");--> statement-breakpoint
CREATE INDEX "plugin_job_runs_job_idx" ON "flywheel"."plugin_job_runs" USING btree ("plugin_id","job_key","created_at");--> statement-breakpoint
CREATE INDEX "plugin_job_schedules_due_idx" ON "flywheel"."plugin_job_schedules" USING btree ("next_due_at");--> statement-breakpoint
CREATE INDEX "plugin_lifecycle_ack_idx" ON "flywheel"."plugin_lifecycle_acknowledgments" USING btree ("plugin_id","created_at");--> statement-breakpoint
CREATE INDEX "plugin_logs_plugin_idx" ON "flywheel"."plugin_logs" USING btree ("plugin_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_managed_resources_uq" ON "flywheel"."plugin_managed_resources" USING btree ("plugin_id","company_id","kind","resource_key");--> statement-breakpoint
CREATE INDEX "plugin_managed_resources_resource_idx" ON "flywheel"."plugin_managed_resources" USING btree ("resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_state_scope_key_uq" ON "flywheel"."plugin_state" USING btree ("plugin_id",coalesce("company_id", '00000000-0000-0000-0000-000000000000'),"key");--> statement-breakpoint
CREATE INDEX "plugin_webhook_deliveries_idx" ON "flywheel"."plugin_webhook_deliveries" USING btree ("plugin_id","endpoint_key","created_at");--> statement-breakpoint
CREATE INDEX "plugins_status_idx" ON "flywheel"."plugins" USING btree ("status");--> statement-breakpoint
CREATE INDEX "principal_grants_user_idx" ON "flywheel"."principal_permission_grants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "projects_company_id_idx" ON "flywheel"."projects" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "public_mcp_clients_created_idx" ON "flywheel"."public_mcp_clients" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "public_mcp_deliveries_due_idx" ON "flywheel"."public_mcp_deliveries" USING btree ("next_attempt_at","delivered_at","failed_at");--> statement-breakpoint
CREATE INDEX "public_mcp_device_expiry_idx" ON "flywheel"."public_mcp_device_requests" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "public_mcp_file_tickets_expiry_idx" ON "flywheel"."public_mcp_file_tickets" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "public_mcp_grants_company_user_idx" ON "flywheel"."public_mcp_grants" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE INDEX "public_mcp_grants_client_idx" ON "flywheel"."public_mcp_grants" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "public_mcp_receipts_request_uq" ON "flywheel"."public_mcp_receipts" USING btree ("grant_id","operation","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "public_mcp_requests_code_hash_uq" ON "flywheel"."public_mcp_requests" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "public_mcp_requests_expiry_idx" ON "flywheel"."public_mcp_requests" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "public_mcp_subscriptions_company_idx" ON "flywheel"."public_mcp_subscriptions" USING btree ("company_id","stopped_at");--> statement-breakpoint
CREATE INDEX "public_mcp_subscriptions_grant_idx" ON "flywheel"."public_mcp_subscriptions" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "public_mcp_tokens_grant_idx" ON "flywheel"."public_mcp_tokens" USING btree ("grant_id","kind");--> statement-breakpoint
CREATE INDEX "queued_comments_task_idx" ON "flywheel"."queued_comments" USING btree ("task_id","status","position");--> statement-breakpoint
CREATE INDEX "resource_memberships_resource_idx" ON "flywheel"."resource_memberships" USING btree ("company_id","resource_kind","resource_id");--> statement-breakpoint
CREATE INDEX "routine_runs_company_created_idx" ON "flywheel"."routine_runs" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "routine_runs_routine_created_idx" ON "flywheel"."routine_runs" USING btree ("routine_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "routine_triggers_public_id_uq" ON "flywheel"."routine_triggers" USING btree ("public_id");--> statement-breakpoint
CREATE INDEX "routine_triggers_due_idx" ON "flywheel"."routine_triggers" USING btree ("enabled","next_due_at");--> statement-breakpoint
CREATE INDEX "routine_triggers_routine_idx" ON "flywheel"."routine_triggers" USING btree ("routine_id");--> statement-breakpoint
CREATE INDEX "routines_company_enabled_idx" ON "flywheel"."routines" USING btree ("company_id","enabled");--> statement-breakpoint
CREATE INDEX "routines_company_agent_idx" ON "flywheel"."routines" USING btree ("company_id","agent_id");--> statement-breakpoint
CREATE INDEX "run_logs_run_offset_idx" ON "flywheel"."run_logs" USING btree ("run_id","byte_offset");--> statement-breakpoint
CREATE INDEX "run_watchdog_decisions_run_idx" ON "flywheel"."run_watchdog_decisions" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "runs_company_created_idx" ON "flywheel"."runs" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "runs_agent_status_idx" ON "flywheel"."runs" USING btree ("agent_id","status");--> statement-breakpoint
CREATE INDEX "runs_task_idx" ON "flywheel"."runs" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "runs_status_idx" ON "flywheel"."runs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "secret_access_events_company_created_idx" ON "flywheel"."secret_access_events" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "secret_access_events_key_idx" ON "flywheel"."secret_access_events" USING btree ("company_id","key","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "secret_provider_configs_company_provider_uq" ON "flywheel"."secret_provider_configs" USING btree ("company_id","provider");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "flywheel"."sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expiry_idx" ON "flywheel"."sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "skill_comments_skill_idx" ON "flywheel"."skill_comments" USING btree ("skill_id","created_at");--> statement-breakpoint
CREATE INDEX "skill_sources_company_idx" ON "flywheel"."skill_sources" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "skill_test_inputs_skill_idx" ON "flywheel"."skill_test_inputs" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "skill_test_runs_skill_idx" ON "flywheel"."skill_test_runs" USING btree ("skill_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "skills_company_slug_uq" ON "flywheel"."skills" USING btree ("company_id","slug");--> statement-breakpoint
CREATE INDEX "skills_company_origin_idx" ON "flywheel"."skills" USING btree ("company_id","origin");--> statement-breakpoint
CREATE INDEX "status_card_updates_card_idx" ON "flywheel"."status_card_updates" USING btree ("card_id","created_at");--> statement-breakpoint
CREATE INDEX "status_cards_company_archived_idx" ON "flywheel"."status_cards" USING btree ("company_id","archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "summary_slot_revisions_slot_revision_uq" ON "flywheel"."summary_slot_revisions" USING btree ("slot_id","revision");--> statement-breakpoint
CREATE INDEX "summary_slot_revisions_slot_idx" ON "flywheel"."summary_slot_revisions" USING btree ("slot_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "summary_slots_scope_uq" ON "flywheel"."summary_slots" USING btree ("company_id","scope_kind",coalesce("scope_id", '00000000-0000-0000-0000-000000000000'::uuid),"slot_key");--> statement-breakpoint
CREATE INDEX "supervisor_actions_company_recent_idx" ON "flywheel"."supervisor_actions" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "supervisor_actions_task_idx" ON "flywheel"."supervisor_actions" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "supervisor_actions_run_idx" ON "flywheel"."supervisor_actions" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "supervisor_findings_company_recent_idx" ON "flywheel"."supervisor_findings" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "supervisor_findings_task_idx" ON "flywheel"."supervisor_findings" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_activity_task_idx" ON "flywheel"."task_activity" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "task_activity_company_recent_idx" ON "flywheel"."task_activity" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "task_approvals_approval_idx" ON "flywheel"."task_approvals" USING btree ("approval_id");--> statement-breakpoint
CREATE INDEX "task_attachments_task_idx" ON "flywheel"."task_attachments" USING btree ("company_id","task_id");--> statement-breakpoint
CREATE INDEX "task_blockers_task_idx" ON "flywheel"."task_blockers" USING btree ("task_id","since");--> statement-breakpoint
CREATE INDEX "task_blockers_open_idx" ON "flywheel"."task_blockers" USING btree ("company_id","resolved_at");--> statement-breakpoint
CREATE INDEX "task_comments_task_idx" ON "flywheel"."task_comments" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "task_inbox_archives_company_user_idx" ON "flywheel"."task_inbox_archives" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE INDEX "task_inbox_dismissals_company_user_idx" ON "flywheel"."task_inbox_dismissals" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE INDEX "task_interactions_task_idx" ON "flywheel"."task_interactions" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "task_interactions_company_status_idx" ON "flywheel"."task_interactions" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "task_interactions_idempotency_unique" ON "flywheel"."task_interactions" USING btree ("company_id","task_id","idempotency_key") WHERE "flywheel"."task_interactions"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "task_labels_label_idx" ON "flywheel"."task_labels" USING btree ("label_id");--> statement-breakpoint
CREATE INDEX "task_read_states_company_user_idx" ON "flywheel"."task_read_states" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE INDEX "task_relations_related_idx" ON "flywheel"."task_relations" USING btree ("related_task_id");--> statement-breakpoint
CREATE INDEX "tasks_company_status_idx" ON "flywheel"."tasks" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "tasks_company_project_idx" ON "flywheel"."tasks" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE INDEX "tasks_parent_idx" ON "flywheel"."tasks" USING btree ("parent_task_id");--> statement-breakpoint
CREATE INDEX "tasks_company_blocked_idx" ON "flywheel"."tasks" USING btree ("company_id","blocked_reason_code");--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_conversation_uq" ON "flywheel"."tasks" USING btree ("company_id","conversation_agent_id","conversation_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_action_requests_invocation_uq" ON "flywheel"."tool_action_requests" USING btree ("invocation_id");--> statement-breakpoint
CREATE INDEX "tool_action_requests_company_status_idx" ON "flywheel"."tool_action_requests" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "tool_action_requests_expiry_idx" ON "flywheel"."tool_action_requests" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_applications_company_key_uq" ON "flywheel"."tool_applications" USING btree ("company_id","key");--> statement-breakpoint
CREATE INDEX "tool_access_audit_events_company_created_idx" ON "flywheel"."tool_access_audit_events" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "tool_access_audit_events_connection_idx" ON "flywheel"."tool_access_audit_events" USING btree ("company_id","connection_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_call_events_invocation_seq_uq" ON "flywheel"."tool_call_events" USING btree ("invocation_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_catalog_entries_connection_tool_uq" ON "flywheel"."tool_catalog_entries" USING btree ("connection_id","tool_name");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_catalog_entries_company_name_uq" ON "flywheel"."tool_catalog_entries" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "tool_catalog_entries_company_status_idx" ON "flywheel"."tool_catalog_entries" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_connections_company_name_uq" ON "flywheel"."tool_connections" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "tool_connections_company_enabled_idx" ON "flywheel"."tool_connections" USING btree ("company_id","enabled");--> statement-breakpoint
CREATE INDEX "tool_invocations_company_created_idx" ON "flywheel"."tool_invocations" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "tool_invocations_run_idx" ON "flywheel"."tool_invocations" USING btree ("company_id","run_id");--> statement-breakpoint
CREATE INDEX "tool_invocations_connection_idx" ON "flywheel"."tool_invocations" USING btree ("company_id","connection_id","created_at");--> statement-breakpoint
CREATE INDEX "tool_mcp_gateway_sessions_gateway_idx" ON "flywheel"."tool_mcp_gateway_sessions" USING btree ("company_id","gateway_id","created_at");--> statement-breakpoint
CREATE INDEX "tool_mcp_gateway_tokens_gateway_idx" ON "flywheel"."tool_mcp_gateway_tokens" USING btree ("company_id","gateway_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_mcp_gateways_public_id_uq" ON "flywheel"."tool_mcp_gateways" USING btree ("public_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_mcp_gateways_company_name_uq" ON "flywheel"."tool_mcp_gateways" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "tool_mcp_gateways_company_status_idx" ON "flywheel"."tool_mcp_gateways" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "tool_mcp_gateways_agent_idx" ON "flywheel"."tool_mcp_gateways" USING btree ("company_id","agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_policies_company_name_uq" ON "flywheel"."tool_policies" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "tool_policies_company_enabled_idx" ON "flywheel"."tool_policies" USING btree ("company_id","enabled","priority");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_profile_bindings_target_profile_uq" ON "flywheel"."tool_profile_bindings" USING btree ("company_id","target_type","target_id","profile_id");--> statement-breakpoint
CREATE INDEX "tool_profile_bindings_target_idx" ON "flywheel"."tool_profile_bindings" USING btree ("company_id","target_type","target_id");--> statement-breakpoint
CREATE INDEX "tool_profile_entries_profile_idx" ON "flywheel"."tool_profile_entries" USING btree ("company_id","profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_profiles_company_key_uq" ON "flywheel"."tool_profiles" USING btree ("company_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_rate_limit_counters_window_uq" ON "flywheel"."tool_rate_limit_counters" USING btree ("company_id","policy_id","counter_key","window_kind","window_start_at");--> statement-breakpoint
CREATE INDEX "tool_rate_limit_counters_reset_idx" ON "flywheel"."tool_rate_limit_counters" USING btree ("reset_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_runtime_slots_slot_key_uq" ON "flywheel"."tool_runtime_slots" USING btree ("company_id","slot_key");--> statement-breakpoint
CREATE INDEX "tool_runtime_slots_idle_idx" ON "flywheel"."tool_runtime_slots" USING btree ("status","idle_expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_stdio_templates_company_key_uq" ON "flywheel"."tool_stdio_templates" USING btree ("company_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "user_secret_definitions_company_key_uq" ON "flywheel"."user_secret_definitions" USING btree ("company_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "flywheel"."users" USING btree (lower("email")) WHERE "flywheel"."users"."email" is not null;--> statement-breakpoint
CREATE INDEX "verifications_identifier_idx" ON "flywheel"."verifications" USING btree ("purpose","identifier");