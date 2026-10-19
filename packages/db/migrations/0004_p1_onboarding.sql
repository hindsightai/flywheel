CREATE TABLE "hindsight_os"."company_onboarding" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"ceo_agent_id" uuid NOT NULL,
	"goal_id" uuid,
	"project_id" uuid,
	"task_id" uuid,
	"harness_kind" text NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."company_secrets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"ciphertext" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_secrets_company_key_unique" UNIQUE("company_id","key"),
	CONSTRAINT "company_secrets_key_format" CHECK ("hindsight_os"."company_secrets"."key" ~ '^[A-Z][A-Z0-9_]{1,63}$')
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ADD CONSTRAINT "company_onboarding_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ADD CONSTRAINT "company_onboarding_ceo_agent_id_agents_id_fk" FOREIGN KEY ("ceo_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ADD CONSTRAINT "company_onboarding_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "hindsight_os"."goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ADD CONSTRAINT "company_onboarding_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "hindsight_os"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_onboarding" ADD CONSTRAINT "company_onboarding_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_secrets" ADD CONSTRAINT "company_secrets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;