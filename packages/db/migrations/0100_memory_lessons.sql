-- How memory drives improvement, Task A1: lessons, their inputs and checks, tool lessons, team instructions and the
-- decisions of the decision model. A stage and a task name a skill. A tool call keeps its error text.
-- The new columns on old tables are nullable, and their foreign keys are in the ADD COLUMN, so the previous version
-- can still write those tables.
CREATE TABLE "hindsight_os"."decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"state" jsonb NOT NULL,
	"answer" text,
	"confidence" double precision,
	"probabilities" jsonb,
	"threshold" double precision NOT NULL,
	"outcome" text NOT NULL,
	"subject_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decisions_decision_check" CHECK ("hindsight_os"."decisions"."decision" in ('d1', 'd2', 'd3', 'd4', 'd5')),
	CONSTRAINT "decisions_outcome_check" CHECK ("hindsight_os"."decisions"."outcome" in ('decided', 'asked', 'unreachable'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."lesson_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"lesson_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"agent_id" uuid,
	"passed" boolean NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."lesson_inputs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"skill_id" uuid,
	"agent_id" uuid,
	"kind" text NOT NULL,
	"authority" text NOT NULL,
	"source_ref" text NOT NULL,
	"memory_document_id" text,
	"text" text NOT NULL,
	"used_in_set_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_inputs_kind_check" CHECK ("hindsight_os"."lesson_inputs"."kind" in ('note', 'finding', 'reflection', 'evidence')),
	CONSTRAINT "lesson_inputs_authority_check" CHECK ("hindsight_os"."lesson_inputs"."authority" in ('evidence', 'person', 'agent', 'self')),
	CONSTRAINT "lesson_inputs_skill_or_agent" CHECK (("hindsight_os"."lesson_inputs"."skill_id" is null) <> ("hindsight_os"."lesson_inputs"."agent_id" is null))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."lesson_sets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid,
	"agent_id" uuid,
	"version_number" integer NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"reason" text,
	"baseline_failures" integer,
	"baseline_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_sets_status_check" CHECK ("hindsight_os"."lesson_sets"."status" in ('proposed', 'active', 'inactive', 'reverted')),
	CONSTRAINT "lesson_sets_skill_or_agent" CHECK (("hindsight_os"."lesson_sets"."skill_id" is null) <> ("hindsight_os"."lesson_sets"."agent_id" is null))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."lessons" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"set_id" uuid NOT NULL,
	"skill_id" uuid,
	"agent_id" uuid,
	"text" text NOT NULL,
	"authority" text NOT NULL,
	"source_input_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"times_repeated" integer DEFAULT 0 NOT NULL,
	"times_missed" integer DEFAULT 0 NOT NULL,
	"missed_in_a_row" integer DEFAULT 0 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lessons_authority_check" CHECK ("hindsight_os"."lessons"."authority" in ('evidence', 'person', 'agent', 'self')),
	CONSTRAINT "lessons_skill_or_agent" CHECK (("hindsight_os"."lessons"."skill_id" is null) <> ("hindsight_os"."lessons"."agent_id" is null))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."team_instructions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"text" text NOT NULL,
	"quote" text,
	"person_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"source_comment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_instructions_status_check" CHECK ("hindsight_os"."team_instructions"."status" in ('active', 'removed'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_lessons" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"connection_id" uuid,
	"mistake" text NOT NULL,
	"fix" text NOT NULL,
	"times_written" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_stages" ADD COLUMN "skill_id" uuid CONSTRAINT "pipeline_stages_skill_id_skills_id_fk" REFERENCES "hindsight_os"."skills"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "skill_id" uuid CONSTRAINT "tasks_skill_id_skills_id_fk" REFERENCES "hindsight_os"."skills"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD COLUMN "error_text" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decisions" ADD CONSTRAINT "decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_checks" ADD CONSTRAINT "lesson_checks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_checks" ADD CONSTRAINT "lesson_checks_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "hindsight_os"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_checks" ADD CONSTRAINT "lesson_checks_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_checks" ADD CONSTRAINT "lesson_checks_revision_id_document_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_checks" ADD CONSTRAINT "lesson_checks_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_inputs" ADD CONSTRAINT "lesson_inputs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_inputs" ADD CONSTRAINT "lesson_inputs_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_inputs" ADD CONSTRAINT "lesson_inputs_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_inputs" ADD CONSTRAINT "lesson_inputs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_inputs" ADD CONSTRAINT "lesson_inputs_used_in_set_id_lesson_sets_id_fk" FOREIGN KEY ("used_in_set_id") REFERENCES "hindsight_os"."lesson_sets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_sets" ADD CONSTRAINT "lesson_sets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_sets" ADD CONSTRAINT "lesson_sets_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_sets" ADD CONSTRAINT "lesson_sets_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lessons" ADD CONSTRAINT "lessons_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lessons" ADD CONSTRAINT "lessons_set_id_lesson_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "hindsight_os"."lesson_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lessons" ADD CONSTRAINT "lessons_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lessons" ADD CONSTRAINT "lessons_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."team_instructions" ADD CONSTRAINT "team_instructions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."team_instructions" ADD CONSTRAINT "team_instructions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."team_instructions" ADD CONSTRAINT "team_instructions_person_id_users_id_fk" FOREIGN KEY ("person_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_lessons" ADD CONSTRAINT "tool_lessons_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_lessons" ADD CONSTRAINT "tool_lessons_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "decisions_company_created_idx" ON "hindsight_os"."decisions" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "decisions_subject_idx" ON "hindsight_os"."decisions" USING btree ("company_id","subject_ref");--> statement-breakpoint
CREATE INDEX "lesson_checks_lesson_idx" ON "hindsight_os"."lesson_checks" USING btree ("lesson_id","created_at");--> statement-breakpoint
CREATE INDEX "lesson_checks_wp_rev_idx" ON "hindsight_os"."lesson_checks" USING btree ("company_id","work_product_id","revision_id");--> statement-breakpoint
CREATE INDEX "lesson_inputs_skill_idx" ON "hindsight_os"."lesson_inputs" USING btree ("company_id","skill_id","created_at");--> statement-breakpoint
CREATE INDEX "lesson_inputs_agent_idx" ON "hindsight_os"."lesson_inputs" USING btree ("company_id","agent_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "lesson_sets_skill_version_uq" ON "hindsight_os"."lesson_sets" USING btree ("skill_id","version_number") WHERE "hindsight_os"."lesson_sets"."skill_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "lesson_sets_agent_version_uq" ON "hindsight_os"."lesson_sets" USING btree ("agent_id","version_number") WHERE "hindsight_os"."lesson_sets"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX "lessons_set_idx" ON "hindsight_os"."lessons" USING btree ("set_id","position");--> statement-breakpoint
CREATE INDEX "lessons_company_skill_idx" ON "hindsight_os"."lessons" USING btree ("company_id","skill_id");--> statement-breakpoint
CREATE INDEX "lessons_company_agent_idx" ON "hindsight_os"."lessons" USING btree ("company_id","agent_id");--> statement-breakpoint
CREATE INDEX "team_instructions_team_idx" ON "hindsight_os"."team_instructions" USING btree ("company_id","team_id");--> statement-breakpoint
CREATE INDEX "tool_lessons_company_tool_idx" ON "hindsight_os"."tool_lessons" USING btree ("company_id","tool_name");