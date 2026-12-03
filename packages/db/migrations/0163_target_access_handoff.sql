ALTER TABLE "hindsight_os"."access_requests" ADD COLUMN "target" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."access_requests" ADD COLUMN "handoff" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pending_connects" ADD COLUMN "access_request" jsonb;