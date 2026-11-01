ALTER TABLE "hindsight_os"."facts" DROP CONSTRAINT "facts_case_id_cases_id_fk";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD COLUMN "task_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD CONSTRAINT "facts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" DROP COLUMN "case_id";