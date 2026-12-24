ALTER TABLE "flywheel"."inbox_subjects" ADD COLUMN "assignment_id" uuid REFERENCES "flywheel"."tasks"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."task_comments" ADD COLUMN "delivered_work" jsonb;
