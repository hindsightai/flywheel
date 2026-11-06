ALTER TABLE "hindsight_os"."pull_requests" ADD COLUMN "preview_building_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" ADD COLUMN "preview_notice_sha" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" ADD COLUMN "last_comment_ids" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" ADD COLUMN "failed_check_key" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."repositories" ADD COLUMN "preview_seen_at" timestamp with time zone;