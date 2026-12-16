ALTER TABLE "flywheel"."access_requests" ADD COLUMN "target" jsonb;--> statement-breakpoint
ALTER TABLE "flywheel"."access_requests" ADD COLUMN "handoff" jsonb;--> statement-breakpoint
ALTER TABLE "flywheel"."pending_connects" ADD COLUMN "access_request" jsonb;