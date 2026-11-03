-- Part 1: a connect task the lead raises carries its own slot, because the entry has no slot for it.
-- Each function records the first time it reaches a milestone: one row per function and key.
CREATE TABLE "hindsight_os"."function_milestones" (
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"key" text NOT NULL,
	"reached_at" timestamp with time zone NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "function_milestones_business_function_id_key_pk" PRIMARY KEY("business_function_id","key")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "setup_slot" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_milestones" ADD CONSTRAINT "function_milestones_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_milestones" ADD CONSTRAINT "function_milestones_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;