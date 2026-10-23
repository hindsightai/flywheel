CREATE TABLE "hindsight_os"."supervisor_findings" (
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
	CONSTRAINT "supervisor_findings_severity" CHECK ("hindsight_os"."supervisor_findings"."severity" in ('info', 'stuck', 'wrong'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."supervisor_limits" (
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
ALTER TABLE "hindsight_os"."supervisor_actions" ADD COLUMN "finding_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_findings" ADD CONSTRAINT "supervisor_findings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_findings" ADD CONSTRAINT "supervisor_findings_supervisor_agent_id_agents_id_fk" FOREIGN KEY ("supervisor_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_findings" ADD CONSTRAINT "supervisor_findings_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_findings" ADD CONSTRAINT "supervisor_findings_subject_agent_id_agents_id_fk" FOREIGN KEY ("subject_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_limits" ADD CONSTRAINT "supervisor_limits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supervisor_findings_company_recent_idx" ON "hindsight_os"."supervisor_findings" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "supervisor_findings_task_idx" ON "hindsight_os"."supervisor_findings" USING btree ("task_id");