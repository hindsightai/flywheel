ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "dashboard_definition" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "dashboard_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "kickoff_path" jsonb;