ALTER TABLE "flywheel"."pull_requests" ADD COLUMN "foreign_tip_sha" text;--> statement-breakpoint
ALTER TABLE "flywheel"."pull_requests" ADD COLUMN "last_failure" text;