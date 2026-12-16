ALTER TYPE "flywheel"."interaction_kind" ADD VALUE 'approve';--> statement-breakpoint
ALTER TYPE "flywheel"."interaction_status" ADD VALUE 'change_requested';--> statement-breakpoint
ALTER TABLE "flywheel"."task_interactions" ADD COLUMN "pending_since" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."task_interactions" ADD COLUMN "changes_requested" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "task_interactions_pending_since_idx" ON "flywheel"."task_interactions" USING btree ("kind","status","pending_since");