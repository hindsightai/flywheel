CREATE TYPE "hindsight_os"."approval_kind" AS ENUM('hire_agent', 'budget_override', 'generic');--> statement-breakpoint
CREATE TYPE "hindsight_os"."approval_status" AS ENUM('pending', 'revision_requested', 'approved', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TYPE "hindsight_os"."budget_scope_kind" AS ENUM('company', 'project', 'agent');--> statement-breakpoint
CREATE TYPE "hindsight_os"."budget_window_kind" AS ENUM('day', 'week', 'month');--> statement-breakpoint
CREATE TYPE "hindsight_os"."cost_status" AS ENUM('reported', 'estimated', 'unpriced');--> statement-breakpoint
CREATE TYPE "hindsight_os"."delivery_status" AS ENUM('not_applicable', 'pending', 'delivered', 'failed');--> statement-breakpoint
CREATE TYPE "hindsight_os"."incident_resolution" AS ENUM('keep_paused', 'raise_budget_and_resume');--> statement-breakpoint
CREATE TYPE "hindsight_os"."incident_status" AS ENUM('open', 'resolved', 'dismissed');--> statement-breakpoint
CREATE TYPE "hindsight_os"."interaction_kind" AS ENUM('questions', 'confirmation', 'checkbox_confirmation', 'item_verdicts', 'suggested_tasks');--> statement-breakpoint
CREATE TYPE "hindsight_os"."interaction_status" AS ENUM('pending', 'answered', 'accepted', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TYPE "hindsight_os"."pause_reason" AS ENUM('manual', 'budget');--> statement-breakpoint
CREATE TYPE "hindsight_os"."reservation_state" AS ENUM('held', 'settled', 'released');--> statement-breakpoint
CREATE TYPE "hindsight_os"."supervisor_action_kind" AS ENUM('retried', 'reconciled', 'released_and_rewoke', 'waited_and_rewoke');--> statement-breakpoint
CREATE TYPE "hindsight_os"."threshold_kind" AS ENUM('warn', 'hard');--> statement-breakpoint
CREATE TYPE "hindsight_os"."unpriced_usage_policy" AS ENUM('block', 'allow');--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'approval_requested';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'approval_decided';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'question_asked';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'question_answered';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'budget_incident';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'supervisor_action';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'promoted';--> statement-breakpoint
ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'question_answered';--> statement-breakpoint
CREATE TABLE "hindsight_os"."approval_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"author_kind" "hindsight_os"."actor_kind",
	"author_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_comments_author_pair" CHECK (("hindsight_os"."approval_comments"."author_kind" IS NULL) = ("hindsight_os"."approval_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."approvals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "hindsight_os"."approval_kind" NOT NULL,
	"status" "hindsight_os"."approval_status" DEFAULT 'pending' NOT NULL,
	"title" text NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"requested_by_kind" "hindsight_os"."actor_kind",
	"requested_by_id" uuid,
	"decision_note" text,
	"decided_by_kind" "hindsight_os"."actor_kind",
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approvals_requested_by_pair" CHECK (("hindsight_os"."approvals"."requested_by_kind" IS NULL) = ("hindsight_os"."approvals"."requested_by_id" IS NULL)),
	CONSTRAINT "approvals_decided_by_pair" CHECK (("hindsight_os"."approvals"."decided_by_kind" IS NULL) = ("hindsight_os"."approvals"."decided_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."budget_incidents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"scope_kind" "hindsight_os"."budget_scope_kind" NOT NULL,
	"scope_id" uuid NOT NULL,
	"window_kind" "hindsight_os"."budget_window_kind" NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"threshold_kind" "hindsight_os"."threshold_kind" NOT NULL,
	"amount_limit_cents" integer NOT NULL,
	"amount_observed_cents" numeric(20, 6) NOT NULL,
	"status" "hindsight_os"."incident_status" DEFAULT 'open' NOT NULL,
	"resolution" "hindsight_os"."incident_resolution",
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."budget_policies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"scope_kind" "hindsight_os"."budget_scope_kind" NOT NULL,
	"scope_id" uuid NOT NULL,
	"window_kind" "hindsight_os"."budget_window_kind" DEFAULT 'month' NOT NULL,
	"amount_cents" integer DEFAULT 0 NOT NULL,
	"reservation_cents" integer DEFAULT 0 NOT NULL,
	"warn_percent" integer DEFAULT 80 NOT NULL,
	"hard_stop_enabled" boolean DEFAULT true NOT NULL,
	"unpriced_usage_policy" "hindsight_os"."unpriced_usage_policy" DEFAULT 'block' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_policies_scope_window_unique" UNIQUE("company_id","scope_kind","scope_id","window_kind"),
	CONSTRAINT "budget_policies_warn_range" CHECK ("hindsight_os"."budget_policies"."warn_percent" BETWEEN 1 AND 99),
	CONSTRAINT "budget_policies_amounts" CHECK ("hindsight_os"."budget_policies"."amount_cents" >= 0 AND "hindsight_os"."budget_policies"."reservation_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."budget_reservations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"project_id" uuid,
	"amount_cents" integer DEFAULT 0 NOT NULL,
	"state" "hindsight_os"."reservation_state" DEFAULT 'held' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "budget_reservations_policy_run_unique" UNIQUE("policy_id","run_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."cost_events" (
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
	"status" "hindsight_os"."cost_status" NOT NULL,
	"pricing_version" text,
	"pricing" jsonb,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_events_company_key_unique" UNIQUE("company_id","idempotency_key"),
	CONSTRAINT "cost_events_non_negative" CHECK ("hindsight_os"."cost_events"."cost_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."run_usage_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"receipt" jsonb NOT NULL,
	"complete" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_usage_receipts_run_sequence_unique" UNIQUE("run_id","sequence"),
	CONSTRAINT "run_usage_receipts_sequence_positive" CHECK ("hindsight_os"."run_usage_receipts"."sequence" >= 1)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."supervisor_actions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid,
	"run_id" uuid,
	"agent_id" uuid,
	"cause" text NOT NULL,
	"action" "hindsight_os"."supervisor_action_kind" NOT NULL,
	"code" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."task_approvals" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_approvals_task_id_approval_id_pk" PRIMARY KEY("task_id","approval_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."task_interactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"kind" "hindsight_os"."interaction_kind" NOT NULL,
	"status" "hindsight_os"."interaction_status" DEFAULT 'pending' NOT NULL,
	"title" text NOT NULL,
	"payload" jsonb NOT NULL,
	"result" jsonb,
	"requested_by_agent_id" uuid,
	"source_run_id" uuid,
	"idempotency_key" text,
	"resolved_by_kind" "hindsight_os"."actor_kind",
	"resolved_by_id" uuid,
	"resolved_at" timestamp with time zone,
	"delivery" "hindsight_os"."delivery_status" DEFAULT 'not_applicable' NOT NULL,
	"delivery_attempts" integer DEFAULT 0 NOT NULL,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_interactions_resolved_by_pair" CHECK (("hindsight_os"."task_interactions"."resolved_by_kind" IS NULL) = ("hindsight_os"."task_interactions"."resolved_by_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "permissions" jsonb DEFAULT '{"preset":"standard","extraClaims":[],"revokedClaims":[],"boundary":null,"assignment":{"mode":"company_default","blockAssignment":false}}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "pause_reason" "hindsight_os"."pause_reason";--> statement-breakpoint
ALTER TABLE "hindsight_os"."companies" ADD COLUMN "pause_reason" "hindsight_os"."pause_reason";--> statement-breakpoint
ALTER TABLE "hindsight_os"."documents" ADD COLUMN "source_trust" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD COLUMN "pause_reason" "hindsight_os"."pause_reason";--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_comments" ADD COLUMN "source_trust" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."approval_comments" ADD CONSTRAINT "approval_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."approval_comments" ADD CONSTRAINT "approval_comments_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "hindsight_os"."approvals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."approvals" ADD CONSTRAINT "approvals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."budget_incidents" ADD CONSTRAINT "budget_incidents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."budget_incidents" ADD CONSTRAINT "budget_incidents_policy_id_budget_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "hindsight_os"."budget_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."budget_policies" ADD CONSTRAINT "budget_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."budget_reservations" ADD CONSTRAINT "budget_reservations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."budget_reservations" ADD CONSTRAINT "budget_reservations_policy_id_budget_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "hindsight_os"."budget_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cost_events" ADD CONSTRAINT "cost_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cost_events" ADD CONSTRAINT "cost_events_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cost_events" ADD CONSTRAINT "cost_events_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cost_events" ADD CONSTRAINT "cost_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "hindsight_os"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."run_usage_receipts" ADD CONSTRAINT "run_usage_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_actions" ADD CONSTRAINT "supervisor_actions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_actions" ADD CONSTRAINT "supervisor_actions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_actions" ADD CONSTRAINT "supervisor_actions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_approvals" ADD CONSTRAINT "task_approvals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_approvals" ADD CONSTRAINT "task_approvals_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_approvals" ADD CONSTRAINT "task_approvals_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "hindsight_os"."approvals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_interactions" ADD CONSTRAINT "task_interactions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_interactions" ADD CONSTRAINT "task_interactions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_interactions" ADD CONSTRAINT "task_interactions_requested_by_agent_id_agents_id_fk" FOREIGN KEY ("requested_by_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_comments_approval_idx" ON "hindsight_os"."approval_comments" USING btree ("approval_id","created_at");--> statement-breakpoint
CREATE INDEX "approvals_company_status_idx" ON "hindsight_os"."approvals" USING btree ("company_id","status","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "budget_incidents_open_unique" ON "hindsight_os"."budget_incidents" USING btree ("policy_id","window_start","threshold_kind") WHERE "hindsight_os"."budget_incidents"."status" = 'open';--> statement-breakpoint
CREATE INDEX "budget_incidents_company_status_idx" ON "hindsight_os"."budget_incidents" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "budget_reservations_held_idx" ON "hindsight_os"."budget_reservations" USING btree ("policy_id","state");--> statement-breakpoint
CREATE INDEX "cost_events_company_occurred_idx" ON "hindsight_os"."cost_events" USING btree ("company_id","occurred_at");--> statement-breakpoint
CREATE INDEX "cost_events_agent_occurred_idx" ON "hindsight_os"."cost_events" USING btree ("agent_id","occurred_at");--> statement-breakpoint
CREATE INDEX "cost_events_project_occurred_idx" ON "hindsight_os"."cost_events" USING btree ("project_id","occurred_at");--> statement-breakpoint
CREATE INDEX "cost_events_task_idx" ON "hindsight_os"."cost_events" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "cost_events_run_idx" ON "hindsight_os"."cost_events" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "supervisor_actions_company_recent_idx" ON "hindsight_os"."supervisor_actions" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "supervisor_actions_task_idx" ON "hindsight_os"."supervisor_actions" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "supervisor_actions_run_idx" ON "hindsight_os"."supervisor_actions" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "task_approvals_approval_idx" ON "hindsight_os"."task_approvals" USING btree ("approval_id");--> statement-breakpoint
CREATE INDEX "task_interactions_task_idx" ON "hindsight_os"."task_interactions" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "task_interactions_company_status_idx" ON "hindsight_os"."task_interactions" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "task_interactions_idempotency_unique" ON "hindsight_os"."task_interactions" USING btree ("company_id","task_id","idempotency_key") WHERE "hindsight_os"."task_interactions"."idempotency_key" IS NOT NULL;