CREATE TYPE "hindsight_os"."skill_origin" AS ENUM('authored', 'catalog', 'source');--> statement-breakpoint
CREATE TYPE "hindsight_os"."skill_test_status" AS ENUM('queued', 'running', 'passed', 'failed', 'cancelled');--> statement-breakpoint
ALTER TYPE "hindsight_os"."folder_kind" ADD VALUE 'skills';--> statement-breakpoint
CREATE TABLE "hindsight_os"."agent_skills" (
	"agent_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_skills_agent_id_skill_id_pk" PRIMARY KEY("agent_id","skill_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."skill_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author_kind" "hindsight_os"."actor_kind",
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_comments_author_pair" CHECK (("hindsight_os"."skill_comments"."author_kind" IS NULL) = ("hindsight_os"."skill_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."skill_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"path" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_files_version_path_unique" UNIQUE("version_id","path"),
	CONSTRAINT "skill_files_path_relative" CHECK ("hindsight_os"."skill_files"."path" !~ '^/' and "hindsight_os"."skill_files"."path" !~ '(^|/)..(/|$)')
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."skill_policies" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"allowed_origins" jsonb DEFAULT '["authored","catalog","source"]'::jsonb NOT NULL,
	"allowed_slugs" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."skill_sources" (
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
CREATE TABLE "hindsight_os"."skill_stars" (
	"skill_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_stars_skill_id_user_id_pk" PRIMARY KEY("skill_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."skill_test_inputs" (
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
CREATE TABLE "hindsight_os"."skill_test_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"version_id" uuid,
	"input_id" uuid,
	"agent_id" uuid,
	"status" "hindsight_os"."skill_test_status" DEFAULT 'queued' NOT NULL,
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
CREATE TABLE "hindsight_os"."skill_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"declared_version" text,
	"summary" text,
	"author_kind" "hindsight_os"."actor_kind",
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_versions_skill_number_unique" UNIQUE("skill_id","version_number"),
	CONSTRAINT "skill_versions_number_positive" CHECK ("hindsight_os"."skill_versions"."version_number" >= 1),
	CONSTRAINT "skill_versions_author_pair" CHECK (("hindsight_os"."skill_versions"."author_kind" IS NULL) = ("hindsight_os"."skill_versions"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."skills" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"origin" "hindsight_os"."skill_origin" DEFAULT 'authored' NOT NULL,
	"origin_ref" text,
	"source_id" uuid,
	"current_version_id" uuid,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"license" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skills_created_by_pair" CHECK (("hindsight_os"."skills"."created_by_kind" IS NULL) = ("hindsight_os"."skills"."created_by_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_skills" ADD CONSTRAINT "agent_skills_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_skills" ADD CONSTRAINT "agent_skills_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_comments" ADD CONSTRAINT "skill_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_comments" ADD CONSTRAINT "skill_comments_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_files" ADD CONSTRAINT "skill_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_files" ADD CONSTRAINT "skill_files_version_id_skill_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "hindsight_os"."skill_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_policies" ADD CONSTRAINT "skill_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_sources" ADD CONSTRAINT "skill_sources_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_stars" ADD CONSTRAINT "skill_stars_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_stars" ADD CONSTRAINT "skill_stars_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_test_inputs" ADD CONSTRAINT "skill_test_inputs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_test_inputs" ADD CONSTRAINT "skill_test_inputs_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_version_id_skill_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "hindsight_os"."skill_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_input_id_skill_test_inputs_id_fk" FOREIGN KEY ("input_id") REFERENCES "hindsight_os"."skill_test_inputs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_test_runs" ADD CONSTRAINT "skill_test_runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_versions" ADD CONSTRAINT "skill_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_versions" ADD CONSTRAINT "skill_versions_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skills" ADD CONSTRAINT "skills_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skills" ADD CONSTRAINT "skills_source_id_skill_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "hindsight_os"."skill_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skills" ADD CONSTRAINT "skills_current_version_id_skill_versions_id_fk" FOREIGN KEY ("current_version_id") REFERENCES "hindsight_os"."skill_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_skills_skill_idx" ON "hindsight_os"."agent_skills" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "skill_comments_skill_idx" ON "hindsight_os"."skill_comments" USING btree ("skill_id","created_at");--> statement-breakpoint
CREATE INDEX "skill_sources_company_idx" ON "hindsight_os"."skill_sources" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "skill_test_inputs_skill_idx" ON "hindsight_os"."skill_test_inputs" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "skill_test_runs_skill_idx" ON "hindsight_os"."skill_test_runs" USING btree ("skill_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "skills_company_slug_uq" ON "hindsight_os"."skills" USING btree ("company_id","slug");--> statement-breakpoint
CREATE INDEX "skills_company_origin_idx" ON "hindsight_os"."skills" USING btree ("company_id","origin");