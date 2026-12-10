ALTER TABLE "hindsight_os"."request_thread_messages" ADD COLUMN "shared_document" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_comments" ADD COLUMN "shared_document" jsonb;