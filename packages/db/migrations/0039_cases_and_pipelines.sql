CREATE TYPE "hindsight_os"."automation_outcome" AS ENUM('ran', 'skipped', 'failed');--> statement-breakpoint
CREATE TYPE "hindsight_os"."case_event_kind" AS ENUM('created', 'transitioned', 'claimed', 'released', 'blocked', 'unblocked', 'resolved', 'reopened', 'note', 'automation', 'linked', 'unlinked');--> statement-breakpoint
CREATE TYPE "hindsight_os"."case_status" AS ENUM('open', 'resolved', 'cancelled');--> statement-breakpoint
ALTER TYPE "hindsight_os"."document_owner_kind" ADD VALUE 'pipeline';--> statement-breakpoint
ALTER TYPE "hindsight_os"."document_owner_kind" ADD VALUE 'case';--> statement-breakpoint
ALTER TYPE "hindsight_os"."folder_kind" ADD VALUE 'cases';--> statement-breakpoint
CREATE TABLE "hindsight_os"."case_attachments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "case_attachments_asset_id_unique" UNIQUE("asset_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."case_blockers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"cause" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_by_id" uuid,
	CONSTRAINT "case_blockers_created_by_pair" CHECK (("hindsight_os"."case_blockers"."created_by_kind" IS NULL) = ("hindsight_os"."case_blockers"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."case_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"kind" "hindsight_os"."case_event_kind" NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_kind" "hindsight_os"."actor_kind",
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "case_events_actor_pair" CHECK (("hindsight_os"."case_events"."actor_kind" IS NULL) = ("hindsight_os"."case_events"."actor_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."case_labels" (
	"case_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "case_labels_case_id_label_id_pk" PRIMARY KEY("case_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."case_task_links" (
	"case_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"role" text DEFAULT 'work' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "case_task_links_case_id_task_id_pk" PRIMARY KEY("case_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"pipeline_id" uuid,
	"stage_id" uuid,
	"identifier" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "hindsight_os"."case_status" DEFAULT 'open' NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"claimed_by_agent_id" uuid,
	"claimed_at" timestamp with time zone,
	"parent_case_id" uuid,
	"entered_stage_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cases_company_identifier_unique" UNIQUE("company_id","identifier"),
	CONSTRAINT "cases_created_by_pair" CHECK (("hindsight_os"."cases"."created_by_kind" IS NULL) = ("hindsight_os"."cases"."created_by_id" IS NULL)),
	CONSTRAINT "cases_priority_range" CHECK ("hindsight_os"."cases"."priority" BETWEEN 0 AND 4),
	CONSTRAINT "cases_claim_shape" CHECK (("hindsight_os"."cases"."claimed_by_agent_id" is null) = ("hindsight_os"."cases"."claimed_at" is null)),
	CONSTRAINT "cases_resolved_shape" CHECK (("hindsight_os"."cases"."status" = 'resolved') = ("hindsight_os"."cases"."resolved_at" is not null)),
	CONSTRAINT "cases_stage_needs_pipeline" CHECK ("hindsight_os"."cases"."stage_id" is null or "hindsight_os"."cases"."pipeline_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."pipeline_automation_executions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"stage_id" uuid,
	"outcome" "hindsight_os"."automation_outcome" NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"task_id" uuid,
	"attempt" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."pipeline_stages" (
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
CREATE TABLE "hindsight_os"."pipeline_transitions" (
	"company_id" uuid NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"from_stage_id" uuid NOT NULL,
	"to_stage_id" uuid NOT NULL,
	"requires_approval" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipeline_transitions_from_stage_id_to_stage_id_pk" PRIMARY KEY("from_stage_id","to_stage_id"),
	CONSTRAINT "pipeline_transitions_not_self" CHECK ("hindsight_os"."pipeline_transitions"."from_stage_id" <> "hindsight_os"."pipeline_transitions"."to_stage_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."pipelines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"intake_form" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"next_case_number" integer DEFAULT 1 NOT NULL,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipelines_created_by_pair" CHECK (("hindsight_os"."pipelines"."created_by_kind" IS NULL) = ("hindsight_os"."pipelines"."created_by_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."companies" ADD COLUMN "next_case_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_attachments" ADD CONSTRAINT "case_attachments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_attachments" ADD CONSTRAINT "case_attachments_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "hindsight_os"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_attachments" ADD CONSTRAINT "case_attachments_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "hindsight_os"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_blockers" ADD CONSTRAINT "case_blockers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_blockers" ADD CONSTRAINT "case_blockers_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "hindsight_os"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_events" ADD CONSTRAINT "case_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_events" ADD CONSTRAINT "case_events_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "hindsight_os"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_labels" ADD CONSTRAINT "case_labels_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "hindsight_os"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_labels" ADD CONSTRAINT "case_labels_label_id_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "hindsight_os"."labels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_task_links" ADD CONSTRAINT "case_task_links_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "hindsight_os"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."case_task_links" ADD CONSTRAINT "case_task_links_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD CONSTRAINT "cases_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD CONSTRAINT "cases_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "hindsight_os"."pipelines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD CONSTRAINT "cases_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "hindsight_os"."pipeline_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD CONSTRAINT "cases_claimed_by_agent_id_agents_id_fk" FOREIGN KEY ("claimed_by_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD CONSTRAINT "cases_parent_case_id_cases_id_fk" FOREIGN KEY ("parent_case_id") REFERENCES "hindsight_os"."cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_automation_executions" ADD CONSTRAINT "pipeline_automation_executions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_automation_executions" ADD CONSTRAINT "pipeline_automation_executions_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "hindsight_os"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_automation_executions" ADD CONSTRAINT "pipeline_automation_executions_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "hindsight_os"."pipeline_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_automation_executions" ADD CONSTRAINT "pipeline_automation_executions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_stages" ADD CONSTRAINT "pipeline_stages_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_stages" ADD CONSTRAINT "pipeline_stages_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "hindsight_os"."pipelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_stages" ADD CONSTRAINT "pipeline_stages_owner_agent_id_agents_id_fk" FOREIGN KEY ("owner_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_transitions" ADD CONSTRAINT "pipeline_transitions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_transitions" ADD CONSTRAINT "pipeline_transitions_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "hindsight_os"."pipelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_transitions" ADD CONSTRAINT "pipeline_transitions_from_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("from_stage_id") REFERENCES "hindsight_os"."pipeline_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_transitions" ADD CONSTRAINT "pipeline_transitions_to_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("to_stage_id") REFERENCES "hindsight_os"."pipeline_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipelines" ADD CONSTRAINT "pipelines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "case_attachments_case_idx" ON "hindsight_os"."case_attachments" USING btree ("company_id","case_id");--> statement-breakpoint
CREATE INDEX "case_blockers_case_idx" ON "hindsight_os"."case_blockers" USING btree ("case_id","since");--> statement-breakpoint
CREATE INDEX "case_blockers_open_idx" ON "hindsight_os"."case_blockers" USING btree ("company_id","resolved_at");--> statement-breakpoint
CREATE INDEX "case_events_case_idx" ON "hindsight_os"."case_events" USING btree ("case_id","created_at");--> statement-breakpoint
CREATE INDEX "case_labels_label_idx" ON "hindsight_os"."case_labels" USING btree ("label_id");--> statement-breakpoint
CREATE INDEX "case_task_links_task_idx" ON "hindsight_os"."case_task_links" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "cases_company_status_idx" ON "hindsight_os"."cases" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "cases_pipeline_stage_idx" ON "hindsight_os"."cases" USING btree ("pipeline_id","stage_id");--> statement-breakpoint
CREATE INDEX "cases_parent_idx" ON "hindsight_os"."cases" USING btree ("parent_case_id");--> statement-breakpoint
CREATE INDEX "pipeline_automation_case_idx" ON "hindsight_os"."pipeline_automation_executions" USING btree ("case_id","created_at");--> statement-breakpoint
CREATE INDEX "pipeline_automation_stage_idx" ON "hindsight_os"."pipeline_automation_executions" USING btree ("stage_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_stages_pipeline_key_uq" ON "hindsight_os"."pipeline_stages" USING btree ("pipeline_id","key");--> statement-breakpoint
CREATE INDEX "pipeline_stages_pipeline_position_idx" ON "hindsight_os"."pipeline_stages" USING btree ("pipeline_id","position");--> statement-breakpoint
CREATE INDEX "pipeline_transitions_pipeline_idx" ON "hindsight_os"."pipeline_transitions" USING btree ("pipeline_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pipelines_company_key_uq" ON "hindsight_os"."pipelines" USING btree ("company_id","key");