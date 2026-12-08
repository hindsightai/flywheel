ALTER TABLE "hindsight_os"."task_comments" ADD COLUMN "mail_kind" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_comments" ADD COLUMN "reply_to" uuid;