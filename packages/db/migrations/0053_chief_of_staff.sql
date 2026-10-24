CREATE TYPE "hindsight_os"."orientation_stage" AS ENUM('objective', 'details', 'okr', 'team_pending', 'team', 'running', 'complete');--> statement-breakpoint
ALTER TYPE "hindsight_os"."agent_role" ADD VALUE 'chief_of_staff';--> statement-breakpoint
ALTER TYPE "hindsight_os"."approval_kind" ADD VALUE 'org_proposal';--> statement-breakpoint
ALTER TYPE "hindsight_os"."goal_status" ADD VALUE 'draft';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'key_result_edited';--> statement-breakpoint
CREATE TABLE "hindsight_os"."chief_orientations" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"chief_agent_id" uuid NOT NULL,
	"conversation_task_id" uuid NOT NULL,
	"stage" "hindsight_os"."orientation_stage" DEFAULT 'objective' NOT NULL,
	"questions_asked" integer DEFAULT 0 NOT NULL,
	"draft_goal_id" uuid,
	"proposal_approval_id" uuid,
	"agreed_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."key_results" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"goal_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"metric" text NOT NULL,
	"unit" text DEFAULT 'count' NOT NULL,
	"current" numeric(20, 4) DEFAULT '0' NOT NULL,
	"target" numeric(20, 4) NOT NULL,
	"due_date" date NOT NULL,
	"owner_kind" "hindsight_os"."actor_kind",
	"owner_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "key_results_owner_pair" CHECK (("hindsight_os"."key_results"."owner_kind" IS NULL) = ("hindsight_os"."key_results"."owner_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ALTER COLUMN "ceo_agent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ADD COLUMN "chief_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ADD COLUMN "conversation_task_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD CONSTRAINT "chief_orientations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD CONSTRAINT "chief_orientations_chief_agent_id_agents_id_fk" FOREIGN KEY ("chief_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD CONSTRAINT "chief_orientations_conversation_task_id_tasks_id_fk" FOREIGN KEY ("conversation_task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD CONSTRAINT "chief_orientations_draft_goal_id_goals_id_fk" FOREIGN KEY ("draft_goal_id") REFERENCES "hindsight_os"."goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD CONSTRAINT "chief_orientations_proposal_approval_id_approvals_id_fk" FOREIGN KEY ("proposal_approval_id") REFERENCES "hindsight_os"."approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD CONSTRAINT "key_results_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD CONSTRAINT "key_results_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "hindsight_os"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "key_results_goal_idx" ON "hindsight_os"."key_results" USING btree ("goal_id");--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ADD CONSTRAINT "company_onboarding_chief_agent_id_agents_id_fk" FOREIGN KEY ("chief_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ADD CONSTRAINT "company_onboarding_conversation_task_id_tasks_id_fk" FOREIGN KEY ("conversation_task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;