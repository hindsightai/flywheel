-- contract: 0.1.2
CREATE TYPE "flywheel"."goal_shape" AS ENUM('linear', 'compound');--> statement-breakpoint
CREATE TYPE "flywheel"."goal_status" AS ENUM('proposed', 'active', 'declined', 'met', 'missed', 'dropped');--> statement-breakpoint
CREATE TYPE "flywheel"."hypothesis_scope" AS ENUM('piece', 'team');--> statement-breakpoint
CREATE TYPE "flywheel"."hypothesis_status" AS ENUM('proposed', 'testing', 'held', 'failed', 'dropped');--> statement-breakpoint
CREATE TYPE "flywheel"."north_star_status" AS ENUM('active', 'ended');--> statement-breakpoint
CREATE TYPE "flywheel"."pace_status" AS ENUM('no-data', 'on-pace', 'behind', 'far-behind');--> statement-breakpoint
CREATE TYPE "flywheel"."team_test_status" AS ENUM('running', 'due', 'decided');--> statement-breakpoint
CREATE TABLE "flywheel"."north_stars" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "flywheel"."companies"("id") ON DELETE cascade,
	"business_function_id" uuid NOT NULL REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade,
	"statement" text NOT NULL,
	"measure_key" text NOT NULL,
	"done_value" double precision,
	"status" "flywheel"."north_star_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."north_star_days" (
	"north_star_id" uuid NOT NULL REFERENCES "flywheel"."north_stars"("id") ON DELETE cascade,
	"day" date NOT NULL,
	"current" double precision,
	"trend" double precision,
	"projected_done_on" date,
	CONSTRAINT "north_star_days_north_star_id_day_pk" PRIMARY KEY("north_star_id","day")
);
--> statement-breakpoint
CREATE TABLE "flywheel"."hypotheses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "flywheel"."companies"("id") ON DELETE cascade,
	"team_id" uuid NOT NULL REFERENCES "flywheel"."teams"("id") ON DELETE cascade,
	"business_function_id" uuid NOT NULL REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"statement" text NOT NULL,
	"measure_key" text NOT NULL,
	"expected" jsonb NOT NULL,
	"scope" "flywheel"."hypothesis_scope" NOT NULL,
	"status" "flywheel"."hypothesis_status" DEFAULT 'proposed' NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decision" text,
	"decided_on" date,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hypotheses_created_by_pair" CHECK (("flywheel"."hypotheses"."created_by_kind" IS NULL) = ("flywheel"."hypotheses"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."goals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "flywheel"."companies"("id") ON DELETE cascade,
	"business_function_id" uuid NOT NULL REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade,
	"hypothesis_id" uuid NOT NULL REFERENCES "flywheel"."hypotheses"("id"),
	"measure_key" text NOT NULL,
	"start_value" double precision NOT NULL,
	"target" double precision NOT NULL,
	"start_on" date NOT NULL,
	"end_on" date NOT NULL,
	"shape" "flywheel"."goal_shape" DEFAULT 'linear' NOT NULL,
	"approach" text NOT NULL,
	"status" "flywheel"."goal_status" DEFAULT 'proposed' NOT NULL,
	"decision" text,
	"plan_quiet_since" timestamp with time zone,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goals_created_by_pair" CHECK (("flywheel"."goals"."created_by_kind" IS NULL) = ("flywheel"."goals"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."goal_paces" (
	"goal_id" uuid NOT NULL REFERENCES "flywheel"."goals"("id") ON DELETE cascade,
	"day" date NOT NULL,
	"current" double precision,
	"expected_now" double precision NOT NULL,
	"needed_rate" double precision,
	"needed_rate_kind" text,
	"actual_rate" double precision,
	"actual_rate_kind" text,
	"projected" double precision,
	"status" "flywheel"."pace_status" NOT NULL,
	CONSTRAINT "goal_paces_goal_id_day_pk" PRIMARY KEY("goal_id","day"),
	CONSTRAINT "goal_paces_needed_rate_kind" CHECK ("flywheel"."goal_paces"."needed_rate_kind" in ('linear', 'compound')),
	CONSTRAINT "goal_paces_actual_rate_kind" CHECK ("flywheel"."goal_paces"."actual_rate_kind" in ('linear', 'compound'))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."team_tests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "flywheel"."companies"("id") ON DELETE cascade,
	"business_function_id" uuid NOT NULL REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade,
	"hypothesis_id" uuid NOT NULL REFERENCES "flywheel"."hypotheses"("id"),
	"measure_key" text NOT NULL,
	"change" text NOT NULL,
	"start_on" date NOT NULL,
	"period_days" integer NOT NULL,
	"alternate" boolean DEFAULT false NOT NULL,
	"review_on" date NOT NULL,
	"review_task_id" uuid REFERENCES "flywheel"."tasks"("id") ON DELETE set null,
	"status" "flywheel"."team_test_status" DEFAULT 'running' NOT NULL,
	"result" jsonb,
	"decision" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flywheel"."memory_pages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "flywheel"."companies"("id") ON DELETE cascade,
	"team_id" uuid NOT NULL REFERENCES "flywheel"."teams"("id") ON DELETE cascade,
	"business_function_id" uuid NOT NULL REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"owner_id" uuid,
	"slug" text NOT NULL,
	"page_id" text,
	"model_id" text,
	"name" text NOT NULL,
	"source_query" text NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"read_by" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by_kind" "flywheel"."actor_kind",
	"created_by_id" uuid,
	"reason" text,
	"frozen_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_pages_kind" CHECK ("flywheel"."memory_pages"."kind" in ('north-star', 'tried', 'effects', 'hypothesis', 'goal', 'team')),
	CONSTRAINT "memory_pages_created_by_pair" CHECK (("flywheel"."memory_pages"."created_by_kind" IS NULL) = ("flywheel"."memory_pages"."created_by_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "flywheel"."business_functions" ADD COLUMN "pacing" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."business_functions" ADD COLUMN "result_reader_agent_id" uuid REFERENCES "flywheel"."agents"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "flywheel"."business_functions" ADD COLUMN "outcome_daily_on" date;--> statement-breakpoint
ALTER TABLE "flywheel"."companies" ADD COLUMN "pacing" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."deliverable_types" ADD COLUMN "result_after_hours" integer;--> statement-breakpoint
ALTER TABLE "flywheel"."experiments" ADD COLUMN "hypothesis_id" uuid REFERENCES "flywheel"."hypotheses"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "flywheel"."measures" ADD COLUMN "settle_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD COLUMN "starts_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD COLUMN "goal_id" uuid REFERENCES "flywheel"."goals"("id") ON DELETE set null;--> statement-breakpoint
CREATE INDEX "goals_function_status_idx" ON "flywheel"."goals" USING btree ("business_function_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "hypotheses_team_slug_uq" ON "flywheel"."hypotheses" USING btree ("team_id","slug");--> statement-breakpoint
CREATE INDEX "hypotheses_function_idx" ON "flywheel"."hypotheses" USING btree ("business_function_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "memory_pages_function_slug_uq" ON "flywheel"."memory_pages" USING btree ("business_function_id","slug");--> statement-breakpoint
CREATE INDEX "memory_pages_owner_idx" ON "flywheel"."memory_pages" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "north_stars_function_active_uq" ON "flywheel"."north_stars" USING btree ("business_function_id") WHERE "flywheel"."north_stars"."status" = 'active';--> statement-breakpoint
CREATE INDEX "team_tests_function_idx" ON "flywheel"."team_tests" USING btree ("business_function_id");--> statement-breakpoint
CREATE INDEX "team_tests_review_idx" ON "flywheel"."team_tests" USING btree ("status","review_on");--> statement-breakpoint
CREATE INDEX "experiments_hypothesis_idx" ON "flywheel"."experiments" USING btree ("hypothesis_id");--> statement-breakpoint
CREATE INDEX "tasks_goal_idx" ON "flywheel"."tasks" USING btree ("goal_id");--> statement-breakpoint
CREATE INDEX "tasks_scheduled_starts_idx" ON "flywheel"."tasks" USING btree ("status","starts_at") WHERE "flywheel"."tasks"."status" = 'scheduled';