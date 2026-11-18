-- PRD 4.10: the decision of a team test keeps the other causes the team checked, the reason and the time.
ALTER TABLE "hindsight_os"."team_tests" ADD COLUMN "other_causes_checked" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."team_tests" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."team_tests" ADD COLUMN "decided_at" timestamp with time zone;