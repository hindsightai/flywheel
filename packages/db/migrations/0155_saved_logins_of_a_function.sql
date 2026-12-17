ALTER TABLE "flywheel"."access_requests" ADD COLUMN "business_function_id" uuid;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_identities" ADD COLUMN "business_function_id" uuid;--> statement-breakpoint
ALTER TABLE "flywheel"."browser_sessions" ADD COLUMN "business_function_id" uuid;