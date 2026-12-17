-- contract: 0.1.2
ALTER TYPE "flywheel"."wake_reason" ADD VALUE 'setup_change';--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD COLUMN "note_source_id" text;