CREATE TYPE "hindsight_os"."routine_run_outcome" AS ENUM('materialised', 'skipped', 'refused');--> statement-breakpoint
CREATE TYPE "hindsight_os"."routine_run_trigger" AS ENUM('schedule', 'public', 'manual', 'test');--> statement-breakpoint
CREATE TYPE "hindsight_os"."routine_trigger_kind" AS ENUM('schedule', 'public');--> statement-breakpoint
ALTER TYPE "hindsight_os"."document_owner_kind" ADD VALUE 'routine';--> statement-breakpoint
ALTER TYPE "hindsight_os"."folder_kind" ADD VALUE 'routines';--> statement-breakpoint
CREATE TABLE "hindsight_os"."document_annotation_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"annotation_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author_kind" "hindsight_os"."actor_kind",
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_annotation_comments_author_pair" CHECK (("hindsight_os"."document_annotation_comments"."author_kind" IS NULL) = ("hindsight_os"."document_annotation_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."document_annotations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"revision_id" uuid,
	"quote" text NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" uuid,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_annotations_created_by_pair" CHECK (("hindsight_os"."document_annotations"."created_by_kind" IS NULL) = ("hindsight_os"."document_annotations"."created_by_id" IS NULL)),
	CONSTRAINT "document_annotations_resolved_shape" CHECK (("hindsight_os"."document_annotations"."resolved_at" is null) = ("hindsight_os"."document_annotations"."resolved_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."routine_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"routine_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"summary" text,
	"author_kind" "hindsight_os"."actor_kind",
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routine_revisions_routine_number_unique" UNIQUE("routine_id","revision_number"),
	CONSTRAINT "routine_revisions_number_positive" CHECK ("hindsight_os"."routine_revisions"."revision_number" >= 1),
	CONSTRAINT "routine_revisions_author_pair" CHECK (("hindsight_os"."routine_revisions"."author_kind" IS NULL) = ("hindsight_os"."routine_revisions"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."routine_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"routine_id" uuid NOT NULL,
	"trigger_id" uuid,
	"trigger" "hindsight_os"."routine_run_trigger" NOT NULL,
	"outcome" "hindsight_os"."routine_run_outcome" NOT NULL,
	"task_id" uuid,
	"detail" text DEFAULT '' NOT NULL,
	"started_by_kind" "hindsight_os"."actor_kind",
	"started_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routine_runs_started_by_pair" CHECK (("hindsight_os"."routine_runs"."started_by_kind" IS NULL) = ("hindsight_os"."routine_runs"."started_by_id" IS NULL)),
	CONSTRAINT "routine_runs_task_shape" CHECK (("hindsight_os"."routine_runs"."outcome" = 'materialised') = ("hindsight_os"."routine_runs"."task_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."routine_triggers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"routine_id" uuid NOT NULL,
	"kind" "hindsight_os"."routine_trigger_kind" NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"schedule" jsonb,
	"next_due_at" timestamp with time zone,
	"last_fired_at" timestamp with time zone,
	"public_id" text,
	"secret_hash" text,
	"secret_rotated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routine_triggers_schedule_shape" CHECK (("hindsight_os"."routine_triggers"."kind" = 'schedule') = ("hindsight_os"."routine_triggers"."schedule" is not null)),
	CONSTRAINT "routine_triggers_public_shape" CHECK (("hindsight_os"."routine_triggers"."kind" = 'public') = ("hindsight_os"."routine_triggers"."public_id" is not null and "hindsight_os"."routine_triggers"."secret_hash" is not null))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."routines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"task_title" text NOT NULL,
	"agent_id" uuid,
	"project_id" uuid,
	"goal_id" uuid,
	"priority" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"skip_when_open" boolean DEFAULT true NOT NULL,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routines_created_by_pair" CHECK (("hindsight_os"."routines"."created_by_kind" IS NULL) = ("hindsight_os"."routines"."created_by_id" IS NULL)),
	CONSTRAINT "routines_priority_range" CHECK ("hindsight_os"."routines"."priority" BETWEEN 0 AND 4)
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "routine_run_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_annotation_comments" ADD CONSTRAINT "document_annotation_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_annotation_comments" ADD CONSTRAINT "document_annotation_comments_annotation_id_document_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "hindsight_os"."document_annotations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_annotations" ADD CONSTRAINT "document_annotations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_annotations" ADD CONSTRAINT "document_annotations_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "hindsight_os"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_annotations" ADD CONSTRAINT "document_annotations_revision_id_document_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_annotations" ADD CONSTRAINT "document_annotations_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_revisions" ADD CONSTRAINT "routine_revisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_revisions" ADD CONSTRAINT "routine_revisions_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "hindsight_os"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_runs" ADD CONSTRAINT "routine_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_runs" ADD CONSTRAINT "routine_runs_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "hindsight_os"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_runs" ADD CONSTRAINT "routine_runs_trigger_id_routine_triggers_id_fk" FOREIGN KEY ("trigger_id") REFERENCES "hindsight_os"."routine_triggers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_runs" ADD CONSTRAINT "routine_runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_triggers" ADD CONSTRAINT "routine_triggers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_triggers" ADD CONSTRAINT "routine_triggers_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "hindsight_os"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routines" ADD CONSTRAINT "routines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routines" ADD CONSTRAINT "routines_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routines" ADD CONSTRAINT "routines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "hindsight_os"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routines" ADD CONSTRAINT "routines_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "hindsight_os"."goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_annotation_comments_annotation_idx" ON "hindsight_os"."document_annotation_comments" USING btree ("annotation_id","created_at");--> statement-breakpoint
CREATE INDEX "document_annotations_document_idx" ON "hindsight_os"."document_annotations" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE INDEX "routine_runs_company_created_idx" ON "hindsight_os"."routine_runs" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "routine_runs_routine_created_idx" ON "hindsight_os"."routine_runs" USING btree ("routine_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "routine_triggers_public_id_uq" ON "hindsight_os"."routine_triggers" USING btree ("public_id");--> statement-breakpoint
CREATE INDEX "routine_triggers_due_idx" ON "hindsight_os"."routine_triggers" USING btree ("enabled","next_due_at");--> statement-breakpoint
CREATE INDEX "routine_triggers_routine_idx" ON "hindsight_os"."routine_triggers" USING btree ("routine_id");--> statement-breakpoint
CREATE INDEX "routines_company_enabled_idx" ON "hindsight_os"."routines" USING btree ("company_id","enabled");--> statement-breakpoint
CREATE INDEX "routines_company_agent_idx" ON "hindsight_os"."routines" USING btree ("company_id","agent_id");