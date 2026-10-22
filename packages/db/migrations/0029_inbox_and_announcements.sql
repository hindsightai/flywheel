CREATE TYPE "hindsight_os"."inbox_agent_mode" AS ENUM('open', 'allowlist', 'muted');--> statement-breakpoint
CREATE TYPE "hindsight_os"."resource_kind" AS ENUM('project', 'agent', 'goal');--> statement-breakpoint
CREATE TABLE "hindsight_os"."announcement_dismissals" (
	"announcement_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcement_dismissals_announcement_id_user_id_pk" PRIMARY KEY("announcement_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."announcements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"tone" text DEFAULT 'info' NOT NULL,
	"link_url" text,
	"published_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcements_tone" CHECK ("hindsight_os"."announcements"."tone" in ('info', 'warning'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."resource_memberships" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"resource_kind" "hindsight_os"."resource_kind" NOT NULL,
	"resource_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_memberships_company_id_user_id_resource_kind_resource_id_pk" PRIMARY KEY("company_id","user_id","resource_kind","resource_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."task_inbox_archives" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_inbox_archives_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."user_inbox_agent_policies" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"mode" "hindsight_os"."inbox_agent_mode" DEFAULT 'open' NOT NULL,
	"allowed_agent_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_inbox_agent_policies_company_id_user_id_pk" PRIMARY KEY("company_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "hindsight_os"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."resource_memberships" ADD CONSTRAINT "resource_memberships_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."resource_memberships" ADD CONSTRAINT "resource_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_inbox_archives" ADD CONSTRAINT "task_inbox_archives_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_inbox_archives" ADD CONSTRAINT "task_inbox_archives_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_inbox_archives" ADD CONSTRAINT "task_inbox_archives_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."user_inbox_agent_policies" ADD CONSTRAINT "user_inbox_agent_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."user_inbox_agent_policies" ADD CONSTRAINT "user_inbox_agent_policies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcements_published_idx" ON "hindsight_os"."announcements" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "resource_memberships_resource_idx" ON "hindsight_os"."resource_memberships" USING btree ("company_id","resource_kind","resource_id");--> statement-breakpoint
CREATE INDEX "task_inbox_archives_company_user_idx" ON "hindsight_os"."task_inbox_archives" USING btree ("company_id","user_id");