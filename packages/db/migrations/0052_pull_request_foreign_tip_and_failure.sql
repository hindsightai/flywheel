ALTER TABLE "hindsight_os"."pull_requests" ADD COLUMN "foreign_tip_sha" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" ADD COLUMN "last_failure" text;