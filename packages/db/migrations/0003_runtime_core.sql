CREATE TYPE "hindsight_os"."blocker_resolution" AS ENUM('wake_admitted', 'run_advanced', 'operator', 'superseded');--> statement-breakpoint
CREATE TYPE "hindsight_os"."log_stream" AS ENUM('stdout', 'stderr', 'system');--> statement-breakpoint
CREATE TYPE "hindsight_os"."queued_comment_mode" AS ENUM('steer', 'interrupt');--> statement-breakpoint
CREATE TYPE "hindsight_os"."queued_comment_status" AS ENUM('queued', 'delivered', 'discarded');--> statement-breakpoint
CREATE TYPE "hindsight_os"."run_event_kind" AS ENUM('status', 'system', 'assistant', 'tool_use', 'tool_result', 'stderr', 'usage', 'adapter', 'watchdog', 'effect', 'comment_delivered', 'log');--> statement-breakpoint
CREATE TYPE "hindsight_os"."run_scope" AS ENUM('company', 'task');--> statement-breakpoint
CREATE TYPE "hindsight_os"."run_status" AS ENUM('queued', 'running', 'completed', 'failed', 'cancelled', 'scheduled_retry');--> statement-breakpoint
CREATE TYPE "hindsight_os"."wake_reason" AS ENUM('assigned', 'reassigned', 'commented', 'mentioned', 'children_completed', 'continuation', 'dependency_cleared', 'reopened', 'cancelled', 'approval_approved', 'checked_out', 'scheduled', 'timer', 'manual', 'retry', 'recovery');--> statement-breakpoint
CREATE TYPE "hindsight_os"."wake_status" AS ENUM('pending', 'claimed', 'coalesced', 'deferred', 'refused', 'done');--> statement-breakpoint
CREATE TYPE "hindsight_os"."watchdog_decision_kind" AS ENUM('snooze', 'dismiss', 'kill');--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'run_started';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'run_finished';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'blocked';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'unblocked';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'checked_out';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'released';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'wake_refused';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'comment_queued';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_status" ADD VALUE 'blocked' BEFORE 'done';--> statement-breakpoint
CREATE TABLE "hindsight_os"."agent_api_keys" (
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
CREATE TABLE "hindsight_os"."agent_task_sessions" (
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
CREATE TABLE "hindsight_os"."agent_wakeup_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"task_id" uuid,
	"reason" "hindsight_os"."wake_reason" NOT NULL,
	"status" "hindsight_os"."wake_status" DEFAULT 'pending' NOT NULL,
	"requested_by_kind" "hindsight_os"."actor_kind",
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
	CONSTRAINT "agent_wakeup_requests_requested_by_pair" CHECK (("hindsight_os"."agent_wakeup_requests"."requested_by_kind" IS NULL) = ("hindsight_os"."agent_wakeup_requests"."requested_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."queued_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"author_kind" "hindsight_os"."actor_kind",
	"author_id" uuid,
	"body" text NOT NULL,
	"mode" "hindsight_os"."queued_comment_mode" DEFAULT 'steer' NOT NULL,
	"position" integer NOT NULL,
	"status" "hindsight_os"."queued_comment_status" DEFAULT 'queued' NOT NULL,
	"delivered_run_id" uuid,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "queued_comments_author_pair" CHECK (("hindsight_os"."queued_comments"."author_kind" IS NULL) = ("hindsight_os"."queued_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."run_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" "hindsight_os"."run_event_kind" NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_events_run_seq_unique" UNIQUE("run_id","seq")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."run_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"stream" "hindsight_os"."log_stream" NOT NULL,
	"byte_offset" bigint NOT NULL,
	"byte_length" integer NOT NULL,
	"chunk" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_logs_run_seq_unique" UNIQUE("run_id","seq")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."run_watchdog_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"decision" "hindsight_os"."watchdog_decision_kind" NOT NULL,
	"snoozed_until" timestamp with time zone,
	"note" text,
	"decided_by_kind" "hindsight_os"."actor_kind",
	"decided_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_watchdog_decisions_actor_pair" CHECK (("hindsight_os"."run_watchdog_decisions"."decided_by_kind" IS NULL) = ("hindsight_os"."run_watchdog_decisions"."decided_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"task_id" uuid,
	"wake_id" uuid,
	"scope" "hindsight_os"."run_scope" NOT NULL,
	"invocation_source" "hindsight_os"."wake_reason" NOT NULL,
	"status" "hindsight_os"."run_status" DEFAULT 'queued' NOT NULL,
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
	CONSTRAINT "runs_attempt_positive" CHECK ("hindsight_os"."runs"."attempt" >= 1)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."task_blockers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"cause" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"run_id" uuid,
	"wake_id" uuid,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" "hindsight_os"."blocker_resolution"
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."task_checkouts" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"run_id" uuid,
	"checked_out_at" timestamp with time zone DEFAULT now() NOT NULL,
	"forced" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "heartbeat" jsonb DEFAULT '{"enabled":true,"intervalSec":0,"wakeOnDemand":true,"maxConcurrentRuns":1,"skipTimerWhenNoActionableWork":true,"maxDailyRuns":null,"maxDailyCostCents":null}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "blocked_reason_code" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "blocked_reason_params" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "blocked_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "last_run_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "last_check_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_revisions" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "blocked_reason_code" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "blocked_reason_params" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "blocked_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "created_by_run_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_api_keys" ADD CONSTRAINT "agent_api_keys_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_api_keys" ADD CONSTRAINT "agent_api_keys_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_task_sessions" ADD CONSTRAINT "agent_task_sessions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_task_sessions" ADD CONSTRAINT "agent_task_sessions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_task_sessions" ADD CONSTRAINT "agent_task_sessions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_wakeup_requests" ADD CONSTRAINT "agent_wakeup_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_wakeup_requests" ADD CONSTRAINT "agent_wakeup_requests_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_wakeup_requests" ADD CONSTRAINT "agent_wakeup_requests_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."queued_comments" ADD CONSTRAINT "queued_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."queued_comments" ADD CONSTRAINT "queued_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."run_events" ADD CONSTRAINT "run_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."run_events" ADD CONSTRAINT "run_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."run_logs" ADD CONSTRAINT "run_logs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."run_logs" ADD CONSTRAINT "run_logs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."run_watchdog_decisions" ADD CONSTRAINT "run_watchdog_decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."run_watchdog_decisions" ADD CONSTRAINT "run_watchdog_decisions_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."runs" ADD CONSTRAINT "runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."runs" ADD CONSTRAINT "runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."runs" ADD CONSTRAINT "runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."runs" ADD CONSTRAINT "runs_wake_id_agent_wakeup_requests_id_fk" FOREIGN KEY ("wake_id") REFERENCES "hindsight_os"."agent_wakeup_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_blockers" ADD CONSTRAINT "task_blockers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_blockers" ADD CONSTRAINT "task_blockers_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_checkouts" ADD CONSTRAINT "task_checkouts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_checkouts" ADD CONSTRAINT "task_checkouts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_checkouts" ADD CONSTRAINT "task_checkouts_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_checkouts" ADD CONSTRAINT "task_checkouts_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_api_keys_agent_idx" ON "hindsight_os"."agent_api_keys" USING btree ("company_id","agent_id");--> statement-breakpoint
CREATE INDEX "agent_wakeup_requests_due_idx" ON "hindsight_os"."agent_wakeup_requests" USING btree ("status","not_before","created_at");--> statement-breakpoint
CREATE INDEX "agent_wakeup_requests_agent_idx" ON "hindsight_os"."agent_wakeup_requests" USING btree ("agent_id","status");--> statement-breakpoint
CREATE INDEX "agent_wakeup_requests_task_idx" ON "hindsight_os"."agent_wakeup_requests" USING btree ("task_id","status");--> statement-breakpoint
CREATE INDEX "queued_comments_task_idx" ON "hindsight_os"."queued_comments" USING btree ("task_id","status","position");--> statement-breakpoint
CREATE INDEX "run_logs_run_offset_idx" ON "hindsight_os"."run_logs" USING btree ("run_id","byte_offset");--> statement-breakpoint
CREATE INDEX "run_watchdog_decisions_run_idx" ON "hindsight_os"."run_watchdog_decisions" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "runs_company_created_idx" ON "hindsight_os"."runs" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "runs_agent_status_idx" ON "hindsight_os"."runs" USING btree ("agent_id","status");--> statement-breakpoint
CREATE INDEX "runs_task_idx" ON "hindsight_os"."runs" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "runs_status_idx" ON "hindsight_os"."runs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "task_blockers_task_idx" ON "hindsight_os"."task_blockers" USING btree ("task_id","since");--> statement-breakpoint
CREATE INDEX "task_blockers_open_idx" ON "hindsight_os"."task_blockers" USING btree ("company_id","resolved_at");--> statement-breakpoint
CREATE INDEX "agents_last_check_in_idx" ON "hindsight_os"."agents" USING btree ("last_check_in_at");--> statement-breakpoint
CREATE INDEX "tasks_company_blocked_idx" ON "hindsight_os"."tasks" USING btree ("company_id","blocked_reason_code");