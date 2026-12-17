-- A task names the stage of its work product that it served.
ALTER TABLE "flywheel"."tasks" ADD COLUMN "work_product_stage_id" uuid;--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD CONSTRAINT "tasks_work_product_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("work_product_stage_id") REFERENCES "flywheel"."pipeline_stages"("id") ON DELETE set null ON UPDATE no action;