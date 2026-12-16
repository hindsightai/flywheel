ALTER TABLE "flywheel"."task_comments" ADD COLUMN "mail_kind" text;--> statement-breakpoint
ALTER TABLE "flywheel"."task_comments" ADD COLUMN "reply_to" uuid;