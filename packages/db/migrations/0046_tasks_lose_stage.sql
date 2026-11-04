ALTER TABLE "hindsight_os"."tasks" DROP CONSTRAINT "tasks_deliverable_type_id_deliverable_types_id_fk";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" DROP CONSTRAINT "tasks_stage_id_pipeline_stages_id_fk";
--> statement-breakpoint
DROP INDEX "hindsight_os"."tasks_company_type_idx";--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" DROP COLUMN "deliverable_type_id";--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" DROP COLUMN "stage_id";--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" DROP COLUMN "entered_stage_at";