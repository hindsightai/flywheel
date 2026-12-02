ALTER TABLE "hindsight_os"."access_requests" ADD COLUMN "business_function_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_identities" ADD COLUMN "business_function_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD COLUMN "business_function_id" uuid;