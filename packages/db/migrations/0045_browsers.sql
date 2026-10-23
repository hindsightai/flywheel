CREATE TABLE "hindsight_os"."browser_instances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"provider_browser_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."browser_runs" (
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
	CONSTRAINT "browser_runs_status" CHECK ("hindsight_os"."browser_runs"."status" in ('creating', 'queued', 'running', 'completed', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."browser_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_session_id" text,
	"status" text DEFAULT 'starting' NOT NULL,
	"stop_requested" text,
	"idle_deadline" timestamp with time zone,
	"keep_open" boolean DEFAULT false NOT NULL,
	"error" text,
	"next_poll_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "browser_sessions_status" CHECK ("hindsight_os"."browser_sessions"."status" in ('starting', 'running', 'idle', 'stopping', 'closed', 'failed')),
	CONSTRAINT "browser_sessions_provider" CHECK ("hindsight_os"."browser_sessions"."provider" in ('browser_use_cloud', 'self_hosted'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."browser_settings" (
	"connection_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"allowed_profile_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"max_cost_usd" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_instances" ADD CONSTRAINT "browser_instances_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_instances" ADD CONSTRAINT "browser_instances_session_id_browser_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "hindsight_os"."browser_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_runs" ADD CONSTRAINT "browser_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_runs" ADD CONSTRAINT "browser_runs_session_id_browser_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "hindsight_os"."browser_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD CONSTRAINT "browser_sessions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD CONSTRAINT "browser_sessions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD CONSTRAINT "browser_sessions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD CONSTRAINT "browser_sessions_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_settings" ADD CONSTRAINT "browser_settings_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_settings" ADD CONSTRAINT "browser_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "browser_instances_provider_uq" ON "hindsight_os"."browser_instances" USING btree ("provider_browser_id");--> statement-breakpoint
CREATE INDEX "browser_instances_session_idx" ON "hindsight_os"."browser_instances" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "browser_runs_request_uq" ON "hindsight_os"."browser_runs" USING btree ("session_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "browser_runs_provider_uq" ON "hindsight_os"."browser_runs" USING btree ("provider_run_id");--> statement-breakpoint
CREATE INDEX "browser_runs_session_idx" ON "hindsight_os"."browser_runs" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "browser_sessions_task_idx" ON "hindsight_os"."browser_sessions" USING btree ("company_id","task_id");--> statement-breakpoint
CREATE INDEX "browser_sessions_poll_idx" ON "hindsight_os"."browser_sessions" USING btree ("next_poll_at");--> statement-breakpoint
CREATE UNIQUE INDEX "browser_sessions_provider_uq" ON "hindsight_os"."browser_sessions" USING btree ("provider_session_id");