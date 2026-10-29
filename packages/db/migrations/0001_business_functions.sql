CREATE TYPE "hindsight_os"."business_function_status" AS ENUM('setting_up', 'running', 'paused');--> statement-breakpoint
CREATE TYPE "hindsight_os"."commitment_kind" AS ENUM('clock_slot', 'rate', 'response_window');--> statement-breakpoint
CREATE TYPE "hindsight_os"."commitment_slot_status" AS ENUM('filled', 'skipped');--> statement-breakpoint
CREATE TABLE "hindsight_os"."business_functions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"solution_key" text DEFAULT '' NOT NULL,
	"status" "hindsight_os"."business_function_status" DEFAULT 'setting_up' NOT NULL,
	"pipeline_id" uuid,
	"reviewable_output" boolean DEFAULT false NOT NULL,
	"owed_to_a_person" boolean DEFAULT false NOT NULL,
	"has_stages" boolean DEFAULT false NOT NULL,
	"waits_outside" boolean DEFAULT false NOT NULL,
	"has_window" boolean DEFAULT false NOT NULL,
	"has_arms" boolean DEFAULT false NOT NULL,
	"many_instances" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."commitment_slots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"slot_at" timestamp with time zone NOT NULL,
	"status" "hindsight_os"."commitment_slot_status" NOT NULL,
	"case_id" uuid,
	"reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commitment_slots_skip_reason" CHECK ("hindsight_os"."commitment_slots"."status" <> 'skipped' or length(btrim("hindsight_os"."commitment_slots"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."commitments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"kind" "hindsight_os"."commitment_kind" NOT NULL,
	"times" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"timezone" text,
	"count" integer,
	"period_minutes" integer,
	"within_minutes" integer,
	"wip_cap" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commitments_business_function_id_unique" UNIQUE("business_function_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."deliverable_types" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"completed_by" text,
	"max_bytes" bigint,
	"is_deliverable" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."teams" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"lead_agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "team_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."approvals" ADD COLUMN "effect" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."approvals" ADD COLUMN "effect_state" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."approvals" ADD COLUMN "effect_error" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD COLUMN "business_function_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD COLUMN "deliverable_type_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD COLUMN "asks" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipelines" ADD COLUMN "business_function_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD CONSTRAINT "business_functions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD CONSTRAINT "business_functions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD CONSTRAINT "business_functions_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "hindsight_os"."pipelines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."commitment_slots" ADD CONSTRAINT "commitment_slots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."commitment_slots" ADD CONSTRAINT "commitment_slots_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."commitment_slots" ADD CONSTRAINT "commitment_slots_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "hindsight_os"."cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."commitments" ADD CONSTRAINT "commitments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."commitments" ADD CONSTRAINT "commitments_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."deliverable_types" ADD CONSTRAINT "deliverable_types_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."deliverable_types" ADD CONSTRAINT "deliverable_types_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."teams" ADD CONSTRAINT "teams_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."teams" ADD CONSTRAINT "teams_lead_agent_id_agents_id_fk" FOREIGN KEY ("lead_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "business_functions_company_slug_uq" ON "hindsight_os"."business_functions" USING btree ("company_id","slug");--> statement-breakpoint
CREATE INDEX "business_functions_team_idx" ON "hindsight_os"."business_functions" USING btree ("company_id","team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commitment_slots_function_at_uq" ON "hindsight_os"."commitment_slots" USING btree ("business_function_id","slot_at");--> statement-breakpoint
CREATE INDEX "commitment_slots_company_at_idx" ON "hindsight_os"."commitment_slots" USING btree ("company_id","slot_at");--> statement-breakpoint
CREATE INDEX "commitments_company_idx" ON "hindsight_os"."commitments" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deliverable_types_function_key_uq" ON "hindsight_os"."deliverable_types" USING btree ("business_function_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "teams_company_slug_uq" ON "hindsight_os"."teams" USING btree ("company_id","slug");--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD CONSTRAINT "agents_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD CONSTRAINT "cases_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD CONSTRAINT "cases_deliverable_type_id_deliverable_types_id_fk" FOREIGN KEY ("deliverable_type_id") REFERENCES "hindsight_os"."deliverable_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipelines" ADD CONSTRAINT "pipelines_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agents_team_idx" ON "hindsight_os"."agents" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "cases_company_function_idx" ON "hindsight_os"."cases" USING btree ("company_id","business_function_id");--> statement-breakpoint
ALTER TABLE "hindsight_os"."approvals" ADD CONSTRAINT "approvals_effect_state" CHECK ("hindsight_os"."approvals"."effect_state" is null or "hindsight_os"."approvals"."effect_state" in ('pending', 'done', 'failed'));