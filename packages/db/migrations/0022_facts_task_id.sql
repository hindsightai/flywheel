ALTER TABLE "flywheel"."facts" DROP CONSTRAINT "facts_case_id_cases_id_fk";
--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD COLUMN "task_id" uuid;--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD CONSTRAINT "facts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."facts" DROP COLUMN "case_id";