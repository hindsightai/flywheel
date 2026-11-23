-- contract: 0.1.2
ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'setup_change';--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "note_source_id" text;