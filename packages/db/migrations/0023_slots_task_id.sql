ALTER TABLE "hindsight_os"."commitment_slots" DROP CONSTRAINT "commitment_slots_case_id_cases_id_fk";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."commitment_slots" ADD COLUMN "task_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."commitment_slots" ADD CONSTRAINT "commitment_slots_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."commitment_slots" DROP COLUMN "case_id";