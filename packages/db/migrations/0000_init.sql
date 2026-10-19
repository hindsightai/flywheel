CREATE SCHEMA "hindsight_os";
--> statement-breakpoint
CREATE TYPE "hindsight_os"."actor_kind" AS ENUM('agent', 'user');--> statement-breakpoint
CREATE TYPE "hindsight_os"."agent_status" AS ENUM('draft', 'active', 'paused', 'retired');--> statement-breakpoint
CREATE TYPE "hindsight_os"."document_format" AS ENUM('markdown');--> statement-breakpoint
CREATE TYPE "hindsight_os"."document_owner_kind" AS ENUM('company', 'agent', 'goal', 'task');--> statement-breakpoint
CREATE TYPE "hindsight_os"."goal_status" AS ENUM('active', 'achieved', 'abandoned');--> statement-breakpoint
CREATE TYPE "hindsight_os"."hindsight_entity_kind" AS ENUM('company', 'agent', 'task', 'comment', 'project', 'goal', 'document');--> statement-breakpoint
CREATE TYPE "hindsight_os"."hindsight_kind" AS ENUM('document', 'memory', 'operation', 'attachment', 'mental_model', 'directive', 'knowledge_page');--> statement-breakpoint
CREATE TYPE "hindsight_os"."member_role" AS ENUM('owner', 'admin', 'member');--> statement-breakpoint
CREATE TYPE "hindsight_os"."project_status" AS ENUM('planned', 'active', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "hindsight_os"."task_activity_kind" AS ENUM('created', 'status_changed', 'assigned', 'priority_changed', 'relation_added', 'relation_removed', 'parent_changed', 'project_changed', 'commented');--> statement-breakpoint
CREATE TYPE "hindsight_os"."task_relation_kind" AS ENUM('blocks', 'relates_to', 'duplicates');--> statement-breakpoint
CREATE TYPE "hindsight_os"."task_status" AS ENUM('triage', 'backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled');--> statement-breakpoint
CREATE TABLE "hindsight_os"."agents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"charter" text DEFAULT '' NOT NULL,
	"status" "hindsight_os"."agent_status" DEFAULT 'draft' NOT NULL,
	"reports_to_agent_id" uuid,
	"harness" jsonb,
	"avatar_seed" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agents_company_slug_unique" UNIQUE("company_id","slug")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."companies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"mission" text DEFAULT '' NOT NULL,
	"settings" jsonb NOT NULL,
	"task_key" text NOT NULL,
	"next_task_number" integer DEFAULT 1 NOT NULL,
	"hindsight_bank_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_slug_unique" UNIQUE("slug"),
	CONSTRAINT "companies_task_key_format" CHECK ("hindsight_os"."companies"."task_key" ~ '^[A-Z]{2,6}$')
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."company_members" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "hindsight_os"."member_role" DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_members_company_id_user_id_pk" PRIMARY KEY("company_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."document_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"body" text NOT NULL,
	"author_kind" "hindsight_os"."actor_kind",
	"author_id" uuid,
	"summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_revisions_document_number_unique" UNIQUE("document_id","revision_number"),
	CONSTRAINT "document_revisions_number_positive" CHECK ("hindsight_os"."document_revisions"."revision_number" >= 1),
	CONSTRAINT "document_revisions_author_pair" CHECK (("hindsight_os"."document_revisions"."author_kind" IS NULL) = ("hindsight_os"."document_revisions"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"owner_kind" "hindsight_os"."document_owner_kind" NOT NULL,
	"owner_id" uuid NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"format" "hindsight_os"."document_format" DEFAULT 'markdown' NOT NULL,
	"current_revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_owner_key_unique" UNIQUE("owner_kind","owner_id","key")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."goals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" "hindsight_os"."goal_status" DEFAULT 'active' NOT NULL,
	"parent_goal_id" uuid,
	"owner_kind" "hindsight_os"."actor_kind",
	"owner_id" uuid,
	"target_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goals_company_slug_unique" UNIQUE("company_id","slug"),
	CONSTRAINT "goals_owner_pair" CHECK (("hindsight_os"."goals"."owner_kind" IS NULL) = ("hindsight_os"."goals"."owner_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."hindsight_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"entity_kind" "hindsight_os"."hindsight_entity_kind" NOT NULL,
	"entity_id" uuid NOT NULL,
	"bank_id" text NOT NULL,
	"hindsight_kind" "hindsight_os"."hindsight_kind" NOT NULL,
	"hindsight_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hindsight_links_unique" UNIQUE("entity_kind","entity_id","hindsight_kind","hindsight_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"status" "hindsight_os"."project_status" DEFAULT 'planned' NOT NULL,
	"goal_id" uuid,
	"lead_kind" "hindsight_os"."actor_kind",
	"lead_id" uuid,
	"start_date" date,
	"target_date" date,
	"next_task_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_company_key_unique" UNIQUE("company_id","key"),
	CONSTRAINT "projects_key_format" CHECK ("hindsight_os"."projects"."key" ~ '^[A-Z]{2,6}$'),
	CONSTRAINT "projects_lead_pair" CHECK (("hindsight_os"."projects"."lead_kind" IS NULL) = ("hindsight_os"."projects"."lead_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."task_activity" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"actor_kind" "hindsight_os"."actor_kind",
	"actor_id" uuid,
	"kind" "hindsight_os"."task_activity_kind" NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_activity_actor_pair" CHECK (("hindsight_os"."task_activity"."actor_kind" IS NULL) = ("hindsight_os"."task_activity"."actor_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."task_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"author_kind" "hindsight_os"."actor_kind",
	"author_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	CONSTRAINT "task_comments_author_pair" CHECK (("hindsight_os"."task_comments"."author_kind" IS NULL) = ("hindsight_os"."task_comments"."author_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."task_relations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"related_task_id" uuid NOT NULL,
	"kind" "hindsight_os"."task_relation_kind" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_relations_unique" UNIQUE("task_id","related_task_id","kind"),
	CONSTRAINT "task_relations_not_self" CHECK ("hindsight_os"."task_relations"."task_id" <> "hindsight_os"."task_relations"."related_task_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid,
	"identifier" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" "hindsight_os"."task_status" DEFAULT 'triage' NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"assignee_kind" "hindsight_os"."actor_kind",
	"assignee_id" uuid,
	"parent_task_id" uuid,
	"goal_id" uuid,
	"due_date" date,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_by_id" uuid,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_company_identifier_unique" UNIQUE("company_id","identifier"),
	CONSTRAINT "tasks_priority_range" CHECK ("hindsight_os"."tasks"."priority" BETWEEN 0 AND 4),
	CONSTRAINT "tasks_assignee_pair" CHECK (("hindsight_os"."tasks"."assignee_kind" IS NULL) = ("hindsight_os"."tasks"."assignee_id" IS NULL)),
	CONSTRAINT "tasks_created_by_pair" CHECK (("hindsight_os"."tasks"."created_by_kind" IS NULL) = ("hindsight_os"."tasks"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"email" text,
	"avatar_seed" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD CONSTRAINT "agents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD CONSTRAINT "agents_reports_to_agent_id_agents_id_fk" FOREIGN KEY ("reports_to_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_members" ADD CONSTRAINT "company_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_members" ADD CONSTRAINT "company_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_revisions" ADD CONSTRAINT "document_revisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_revisions" ADD CONSTRAINT "document_revisions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "hindsight_os"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."documents" ADD CONSTRAINT "documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."documents" ADD CONSTRAINT "documents_current_revision_id_document_revisions_id_fk" FOREIGN KEY ("current_revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."goals" ADD CONSTRAINT "goals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."goals" ADD CONSTRAINT "goals_parent_goal_id_goals_id_fk" FOREIGN KEY ("parent_goal_id") REFERENCES "hindsight_os"."goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."hindsight_links" ADD CONSTRAINT "hindsight_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD CONSTRAINT "projects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD CONSTRAINT "projects_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "hindsight_os"."goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_activity" ADD CONSTRAINT "task_activity_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_activity" ADD CONSTRAINT "task_activity_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_comments" ADD CONSTRAINT "task_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_comments" ADD CONSTRAINT "task_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_relations" ADD CONSTRAINT "task_relations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_relations" ADD CONSTRAINT "task_relations_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_relations" ADD CONSTRAINT "task_relations_related_task_id_tasks_id_fk" FOREIGN KEY ("related_task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "hindsight_os"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_parent_task_id_tasks_id_fk" FOREIGN KEY ("parent_task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "hindsight_os"."goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agents_company_id_idx" ON "hindsight_os"."agents" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "agents_reports_to_idx" ON "hindsight_os"."agents" USING btree ("reports_to_agent_id");--> statement-breakpoint
CREATE INDEX "documents_company_owner_idx" ON "hindsight_os"."documents" USING btree ("company_id","owner_kind","owner_id");--> statement-breakpoint
CREATE INDEX "goals_company_id_idx" ON "hindsight_os"."goals" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "hindsight_links_company_idx" ON "hindsight_os"."hindsight_links" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "projects_company_id_idx" ON "hindsight_os"."projects" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "task_activity_task_idx" ON "hindsight_os"."task_activity" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "task_activity_company_recent_idx" ON "hindsight_os"."task_activity" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "task_comments_task_idx" ON "hindsight_os"."task_comments" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "task_relations_related_idx" ON "hindsight_os"."task_relations" USING btree ("related_task_id");--> statement-breakpoint
CREATE INDEX "tasks_company_status_idx" ON "hindsight_os"."tasks" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "tasks_company_project_idx" ON "hindsight_os"."tasks" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE INDEX "tasks_company_goal_idx" ON "hindsight_os"."tasks" USING btree ("company_id","goal_id");--> statement-breakpoint
CREATE INDEX "tasks_parent_idx" ON "hindsight_os"."tasks" USING btree ("parent_task_id");