ALTER TABLE "hindsight_os"."browser_sessions" ADD COLUMN "launcher" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD COLUMN "endpoint_ref" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD COLUMN "portable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD COLUMN "billed_through_at" timestamp with time zone;