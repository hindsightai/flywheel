ALTER TYPE "hindsight_os"."approval_kind" ADD VALUE 'tool_action';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'tool_call';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'secret_proposal';--> statement-breakpoint
CREATE TYPE "hindsight_os"."secret_proposal_status" AS ENUM('pending', 'approved', 'rejected', 'expired');--> statement-breakpoint
CREATE TYPE "hindsight_os"."secret_scope" AS ENUM('company', 'user');--> statement-breakpoint
CREATE TYPE "hindsight_os"."secret_version_status" AS ENUM('current', 'superseded', 'revoked');--> statement-breakpoint
CREATE TYPE "hindsight_os"."tool_invocation_status" AS ENUM('pending', 'awaiting_approval', 'denied', 'executing', 'succeeded', 'failed', 'rate_limited');--> statement-breakpoint
CREATE TYPE "hindsight_os"."tool_policy_type" AS ENUM('allow', 'block', 'require_approval', 'rate_limit', 'trust_rule');--> statement-breakpoint
CREATE TYPE "hindsight_os"."tool_risk_level" AS ENUM('read', 'write', 'destructive');--> statement-breakpoint
CREATE TABLE "hindsight_os"."company_secret_bindings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"scope" "hindsight_os"."secret_scope" DEFAULT 'company' NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"config_path" text NOT NULL,
	"version_selector" text DEFAULT 'latest' NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_secret_bindings_target_type" CHECK ("hindsight_os"."company_secret_bindings"."target_type" in ('tool_connection', 'agent')),
	CONSTRAINT "company_secret_bindings_version_selector" CHECK ("hindsight_os"."company_secret_bindings"."version_selector" = 'latest' or "hindsight_os"."company_secret_bindings"."version_selector" ~ '^[1-9][0-9]*$')
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."company_secret_proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" "hindsight_os"."secret_proposal_status" DEFAULT 'pending' NOT NULL,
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
	"resolved_by_kind" "hindsight_os"."actor_kind",
	"created_secret_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_secret_proposals_kind" CHECK ("hindsight_os"."company_secret_proposals"."kind" in ('secret', 'binding')),
	CONSTRAINT "company_secret_proposals_shape" CHECK (("hindsight_os"."company_secret_proposals"."kind" = 'secret' and "hindsight_os"."company_secret_proposals"."target_connection_id" is null) or ("hindsight_os"."company_secret_proposals"."kind" = 'binding' and "hindsight_os"."company_secret_proposals"."target_connection_id" is not null)),
	CONSTRAINT "company_secret_proposals_resolver_pair" CHECK (("hindsight_os"."company_secret_proposals"."resolved_by_kind" IS NULL) = ("hindsight_os"."company_secret_proposals"."resolved_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."company_secret_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"secret_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"ciphertext" text NOT NULL,
	"fingerprint_sha256" text NOT NULL,
	"status" "hindsight_os"."secret_version_status" DEFAULT 'current' NOT NULL,
	"created_by" uuid,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "company_secret_versions_actor_pair" CHECK (("hindsight_os"."company_secret_versions"."created_by_kind" IS NULL) = ("hindsight_os"."company_secret_versions"."created_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."connection_grant_delegations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."connection_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"agent_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connection_grants_kind" CHECK (("hindsight_os"."connection_grants"."kind" = 'organization' and "hindsight_os"."connection_grants"."agent_id" is null) or ("hindsight_os"."connection_grants"."kind" = 'agent' and "hindsight_os"."connection_grants"."agent_id" is not null)),
	CONSTRAINT "connection_grants_status" CHECK ("hindsight_os"."connection_grants"."status" in ('active', 'revoked'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."secret_access_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"version" integer,
	"actor_kind" "hindsight_os"."actor_kind",
	"actor_id" uuid,
	"consumer" text NOT NULL,
	"connection_id" uuid,
	"run_id" uuid,
	"task_id" uuid,
	"outcome" text NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secret_access_events_outcome" CHECK ("hindsight_os"."secret_access_events"."outcome" in ('resolved', 'missing', 'not_bound', 'refused')),
	CONSTRAINT "secret_access_events_actor_pair" CHECK (("hindsight_os"."secret_access_events"."actor_kind" IS NULL) = ("hindsight_os"."secret_access_events"."actor_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."secret_provider_configs" (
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
CREATE TABLE "hindsight_os"."tool_action_requests" (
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
	CONSTRAINT "tool_action_requests_status" CHECK ("hindsight_os"."tool_action_requests"."status" in ('pending', 'approved', 'rejected', 'expired', 'executed', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_applications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_applications_type" CHECK ("hindsight_os"."tool_applications"."type" in ('mcp_stdio', 'mcp_http', 'rest_api')),
	CONSTRAINT "tool_applications_status" CHECK ("hindsight_os"."tool_applications"."status" in ('active', 'disabled', 'archived')),
	CONSTRAINT "tool_applications_key_format" CHECK ("hindsight_os"."tool_applications"."key" ~ '^[a-z][a-z0-9_-]{1,39}$')
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_access_audit_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"type" text NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"actor_kind" "hindsight_os"."actor_kind",
	"actor_id" uuid,
	"connection_id" uuid,
	"tool_name" text,
	"invocation_id" uuid,
	"reason_code" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_access_audit_events_outcome" CHECK ("hindsight_os"."tool_access_audit_events"."outcome" in ('pending', 'success', 'failure', 'denied')),
	CONSTRAINT "tool_access_audit_events_actor_pair" CHECK (("hindsight_os"."tool_access_audit_events"."actor_kind" IS NULL) = ("hindsight_os"."tool_access_audit_events"."actor_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_call_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"invocation_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_call_events_kind" CHECK ("hindsight_os"."tool_call_events"."kind" in ('decided', 'credential_resolved', 'upstream_started', 'upstream_finished', 'denied', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_catalog_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"name" text NOT NULL,
	"tool_name" text NOT NULL,
	"title" text,
	"description" text DEFAULT '' NOT NULL,
	"input_schema" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"risk_level" "hindsight_os"."tool_risk_level" DEFAULT 'read' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"quarantine_reason" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_catalog_entries_status" CHECK ("hindsight_os"."tool_catalog_entries"."status" in ('active', 'disabled', 'quarantined', 'removed'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_connections" (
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
	CONSTRAINT "tool_connections_transport" CHECK ("hindsight_os"."tool_connections"."transport" in ('mcp_http', 'local_stdio', 'rest_api')),
	CONSTRAINT "tool_connections_auth_kind" CHECK ("hindsight_os"."tool_connections"."auth_kind" in ('none', 'api_key')),
	CONSTRAINT "tool_connections_credential_policy" CHECK ("hindsight_os"."tool_connections"."credential_policy" in ('shared', 'per_agent')),
	CONSTRAINT "tool_connections_status" CHECK ("hindsight_os"."tool_connections"."status" in ('draft', 'active', 'disabled')),
	CONSTRAINT "tool_connections_health" CHECK ("hindsight_os"."tool_connections"."health" in ('unchecked', 'healthy', 'degraded', 'failed', 'missing_secret')),
	CONSTRAINT "tool_connections_stdio_needs_template" CHECK ("hindsight_os"."tool_connections"."transport" <> 'local_stdio' or "hindsight_os"."tool_connections"."stdio_template_key" is not null)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_invocations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid,
	"catalog_entry_id" uuid,
	"tool_name" text NOT NULL,
	"agent_id" uuid,
	"run_id" uuid,
	"task_id" uuid,
	"status" "hindsight_os"."tool_invocation_status" DEFAULT 'pending' NOT NULL,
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
CREATE TABLE "hindsight_os"."tool_policies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"policy_type" "hindsight_os"."tool_policy_type" NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"selector" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_action_request_id" uuid,
	"created_by" uuid,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_policies_actor_pair" CHECK (("hindsight_os"."tool_policies"."created_by_kind" IS NULL) = ("hindsight_os"."tool_policies"."created_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_profile_bindings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid,
	"priority" integer DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_profile_bindings_target" CHECK (("hindsight_os"."tool_profile_bindings"."target_type" = 'company' and "hindsight_os"."tool_profile_bindings"."target_id" is null) or ("hindsight_os"."tool_profile_bindings"."target_type" in ('agent', 'project') and "hindsight_os"."tool_profile_bindings"."target_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_profile_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"effect" text DEFAULT 'include' NOT NULL,
	"selector" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_profile_entries_effect" CHECK ("hindsight_os"."tool_profile_entries"."effect" in ('include', 'exclude'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_profiles" (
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
	CONSTRAINT "tool_profiles_default_action" CHECK ("hindsight_os"."tool_profiles"."default_action" in ('allow', 'deny')),
	CONSTRAINT "tool_profiles_status" CHECK ("hindsight_os"."tool_profiles"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_rate_limit_counters" (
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
	CONSTRAINT "tool_rate_limit_counters_window_kind" CHECK ("hindsight_os"."tool_rate_limit_counters"."window_kind" in ('minute', 'hour', 'day'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_runtime_slots" (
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
	CONSTRAINT "tool_runtime_slots_status" CHECK ("hindsight_os"."tool_runtime_slots"."status" in ('starting', 'running', 'idle', 'stopped', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_stdio_templates" (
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
	CONSTRAINT "tool_stdio_templates_status" CHECK ("hindsight_os"."tool_stdio_templates"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."user_secret_definitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"usage_guidance" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_secret_definitions_status" CHECK ("hindsight_os"."user_secret_definitions"."status" in ('active', 'archived'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" DROP CONSTRAINT "company_secrets_company_key_unique";--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "scope" "hindsight_os"."secret_scope" DEFAULT 'company' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "owner_user_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "user_secret_definition_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "provider" text DEFAULT 'local_encrypted' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "latest_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "fingerprint" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "last_rotated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD COLUMN "last_used_at" timestamp with time zone;--> statement-breakpoint
UPDATE "hindsight_os"."company_secrets" SET "name" = "key" WHERE "name" = '';--> statement-breakpoint
INSERT INTO "hindsight_os"."company_secret_versions" ("id", "company_id", "secret_id", "version", "ciphertext", "fingerprint_sha256", "status", "created_at")
	SELECT gen_random_uuid(), "company_id", "id", 1, "ciphertext", '', 'current', "created_at" FROM "hindsight_os"."company_secrets";--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secret_bindings" ADD CONSTRAINT "company_secret_bindings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_target_connection_id_tool_connections_id_fk" FOREIGN KEY ("target_connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_proposed_by_agent_id_agents_id_fk" FOREIGN KEY ("proposed_by_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secret_proposals" ADD CONSTRAINT "company_secret_proposals_created_secret_id_company_secrets_id_fk" FOREIGN KEY ("created_secret_id") REFERENCES "hindsight_os"."company_secrets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secret_versions" ADD CONSTRAINT "company_secret_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secret_versions" ADD CONSTRAINT "company_secret_versions_secret_id_company_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "hindsight_os"."company_secrets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connection_grant_delegations" ADD CONSTRAINT "connection_grant_delegations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connection_grant_delegations" ADD CONSTRAINT "connection_grant_delegations_grant_id_connection_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "hindsight_os"."connection_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connection_grant_delegations" ADD CONSTRAINT "connection_grant_delegations_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connection_grants" ADD CONSTRAINT "connection_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connection_grants" ADD CONSTRAINT "connection_grants_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connection_grants" ADD CONSTRAINT "connection_grants_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."secret_access_events" ADD CONSTRAINT "secret_access_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."secret_access_events" ADD CONSTRAINT "secret_access_events_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."secret_access_events" ADD CONSTRAINT "secret_access_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."secret_access_events" ADD CONSTRAINT "secret_access_events_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."secret_provider_configs" ADD CONSTRAINT "secret_provider_configs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_action_requests" ADD CONSTRAINT "tool_action_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_action_requests" ADD CONSTRAINT "tool_action_requests_invocation_id_tool_invocations_id_fk" FOREIGN KEY ("invocation_id") REFERENCES "hindsight_os"."tool_invocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_action_requests" ADD CONSTRAINT "tool_action_requests_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "hindsight_os"."approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_action_requests" ADD CONSTRAINT "tool_action_requests_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_applications" ADD CONSTRAINT "tool_applications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_access_audit_events" ADD CONSTRAINT "tool_access_audit_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_access_audit_events" ADD CONSTRAINT "tool_access_audit_events_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_access_audit_events" ADD CONSTRAINT "tool_access_audit_events_invocation_id_tool_invocations_id_fk" FOREIGN KEY ("invocation_id") REFERENCES "hindsight_os"."tool_invocations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_call_events" ADD CONSTRAINT "tool_call_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_call_events" ADD CONSTRAINT "tool_call_events_invocation_id_tool_invocations_id_fk" FOREIGN KEY ("invocation_id") REFERENCES "hindsight_os"."tool_invocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_catalog_entries" ADD CONSTRAINT "tool_catalog_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_catalog_entries" ADD CONSTRAINT "tool_catalog_entries_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_connections" ADD CONSTRAINT "tool_connections_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_connections" ADD CONSTRAINT "tool_connections_application_id_tool_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "hindsight_os"."tool_applications"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD CONSTRAINT "tool_invocations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD CONSTRAINT "tool_invocations_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD CONSTRAINT "tool_invocations_catalog_entry_id_tool_catalog_entries_id_fk" FOREIGN KEY ("catalog_entry_id") REFERENCES "hindsight_os"."tool_catalog_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD CONSTRAINT "tool_invocations_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD CONSTRAINT "tool_invocations_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD CONSTRAINT "tool_invocations_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_policies" ADD CONSTRAINT "tool_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_profile_bindings" ADD CONSTRAINT "tool_profile_bindings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_profile_bindings" ADD CONSTRAINT "tool_profile_bindings_profile_id_tool_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "hindsight_os"."tool_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_profile_entries" ADD CONSTRAINT "tool_profile_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_profile_entries" ADD CONSTRAINT "tool_profile_entries_profile_id_tool_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "hindsight_os"."tool_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_profiles" ADD CONSTRAINT "tool_profiles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_rate_limit_counters" ADD CONSTRAINT "tool_rate_limit_counters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_rate_limit_counters" ADD CONSTRAINT "tool_rate_limit_counters_policy_id_tool_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "hindsight_os"."tool_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_runtime_slots" ADD CONSTRAINT "tool_runtime_slots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_runtime_slots" ADD CONSTRAINT "tool_runtime_slots_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_stdio_templates" ADD CONSTRAINT "tool_stdio_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."user_secret_definitions" ADD CONSTRAINT "user_secret_definitions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_secret_bindings_target_path_uq" ON "hindsight_os"."company_secret_bindings" USING btree ("company_id","target_type","target_id","config_path");--> statement-breakpoint
CREATE INDEX "company_secret_bindings_key_idx" ON "hindsight_os"."company_secret_bindings" USING btree ("company_id","key");--> statement-breakpoint
CREATE INDEX "company_secret_proposals_company_status_idx" ON "hindsight_os"."company_secret_proposals" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "company_secret_proposals_expiry_idx" ON "hindsight_os"."company_secret_proposals" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "company_secret_proposals_open_uq" ON "hindsight_os"."company_secret_proposals" USING btree ("company_id","proposed_by_agent_id","key") WHERE "hindsight_os"."company_secret_proposals"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "company_secret_versions_secret_version_uq" ON "hindsight_os"."company_secret_versions" USING btree ("secret_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "company_secret_versions_one_current_uq" ON "hindsight_os"."company_secret_versions" USING btree ("secret_id") WHERE "hindsight_os"."company_secret_versions"."status" = 'current';--> statement-breakpoint
CREATE INDEX "company_secret_versions_secret_idx" ON "hindsight_os"."company_secret_versions" USING btree ("secret_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "connection_grant_delegations_grant_agent_uq" ON "hindsight_os"."connection_grant_delegations" USING btree ("grant_id","agent_id");--> statement-breakpoint
CREATE INDEX "connection_grant_delegations_agent_idx" ON "hindsight_os"."connection_grant_delegations" USING btree ("company_id","agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connection_grants_connection_agent_uq" ON "hindsight_os"."connection_grants" USING btree ("connection_id","agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connection_grants_connection_org_uq" ON "hindsight_os"."connection_grants" USING btree ("connection_id") WHERE "hindsight_os"."connection_grants"."kind" = 'organization';--> statement-breakpoint
CREATE INDEX "secret_access_events_company_created_idx" ON "hindsight_os"."secret_access_events" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "secret_access_events_key_idx" ON "hindsight_os"."secret_access_events" USING btree ("company_id","key","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "secret_provider_configs_company_provider_uq" ON "hindsight_os"."secret_provider_configs" USING btree ("company_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_action_requests_invocation_uq" ON "hindsight_os"."tool_action_requests" USING btree ("invocation_id");--> statement-breakpoint
CREATE INDEX "tool_action_requests_company_status_idx" ON "hindsight_os"."tool_action_requests" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "tool_action_requests_expiry_idx" ON "hindsight_os"."tool_action_requests" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_applications_company_key_uq" ON "hindsight_os"."tool_applications" USING btree ("company_id","key");--> statement-breakpoint
CREATE INDEX "tool_access_audit_events_company_created_idx" ON "hindsight_os"."tool_access_audit_events" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "tool_access_audit_events_connection_idx" ON "hindsight_os"."tool_access_audit_events" USING btree ("company_id","connection_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_call_events_invocation_seq_uq" ON "hindsight_os"."tool_call_events" USING btree ("invocation_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_catalog_entries_connection_tool_uq" ON "hindsight_os"."tool_catalog_entries" USING btree ("connection_id","tool_name");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_catalog_entries_company_name_uq" ON "hindsight_os"."tool_catalog_entries" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "tool_catalog_entries_company_status_idx" ON "hindsight_os"."tool_catalog_entries" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_connections_company_name_uq" ON "hindsight_os"."tool_connections" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "tool_connections_company_enabled_idx" ON "hindsight_os"."tool_connections" USING btree ("company_id","enabled");--> statement-breakpoint
CREATE INDEX "tool_invocations_company_created_idx" ON "hindsight_os"."tool_invocations" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "tool_invocations_run_idx" ON "hindsight_os"."tool_invocations" USING btree ("company_id","run_id");--> statement-breakpoint
CREATE INDEX "tool_invocations_connection_idx" ON "hindsight_os"."tool_invocations" USING btree ("company_id","connection_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_policies_company_name_uq" ON "hindsight_os"."tool_policies" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "tool_policies_company_enabled_idx" ON "hindsight_os"."tool_policies" USING btree ("company_id","enabled","priority");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_profile_bindings_target_profile_uq" ON "hindsight_os"."tool_profile_bindings" USING btree ("company_id","target_type","target_id","profile_id");--> statement-breakpoint
CREATE INDEX "tool_profile_bindings_target_idx" ON "hindsight_os"."tool_profile_bindings" USING btree ("company_id","target_type","target_id");--> statement-breakpoint
CREATE INDEX "tool_profile_entries_profile_idx" ON "hindsight_os"."tool_profile_entries" USING btree ("company_id","profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_profiles_company_key_uq" ON "hindsight_os"."tool_profiles" USING btree ("company_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_rate_limit_counters_window_uq" ON "hindsight_os"."tool_rate_limit_counters" USING btree ("company_id","policy_id","counter_key","window_kind","window_start_at");--> statement-breakpoint
CREATE INDEX "tool_rate_limit_counters_reset_idx" ON "hindsight_os"."tool_rate_limit_counters" USING btree ("reset_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_runtime_slots_slot_key_uq" ON "hindsight_os"."tool_runtime_slots" USING btree ("company_id","slot_key");--> statement-breakpoint
CREATE INDEX "tool_runtime_slots_idle_idx" ON "hindsight_os"."tool_runtime_slots" USING btree ("status","idle_expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_stdio_templates_company_key_uq" ON "hindsight_os"."tool_stdio_templates" USING btree ("company_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "user_secret_definitions_company_key_uq" ON "hindsight_os"."user_secret_definitions" USING btree ("company_id","key");--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD CONSTRAINT "company_secrets_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD CONSTRAINT "company_secrets_user_secret_definition_id_user_secret_definitions_id_fk" FOREIGN KEY ("user_secret_definition_id") REFERENCES "hindsight_os"."user_secret_definitions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_secrets_company_key_unique" ON "hindsight_os"."company_secrets" USING btree ("company_id","key") WHERE "hindsight_os"."company_secrets"."scope" = 'company';--> statement-breakpoint
CREATE UNIQUE INDEX "company_secrets_user_key_unique" ON "hindsight_os"."company_secrets" USING btree ("company_id","key","owner_user_id") WHERE "hindsight_os"."company_secrets"."scope" = 'user';--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD CONSTRAINT "company_secrets_scope_shape" CHECK (("hindsight_os"."company_secrets"."scope" = 'company' and "hindsight_os"."company_secrets"."owner_user_id" is null) or ("hindsight_os"."company_secrets"."scope" = 'user' and "hindsight_os"."company_secrets"."owner_user_id" is not null));