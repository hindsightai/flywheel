ALTER TABLE "hindsight_os"."pull_requests" ADD COLUMN "approved_sha" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" ADD COLUMN "closed_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" ADD COLUMN "missing_reads" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."repositories" ADD COLUMN "preview_host" text;