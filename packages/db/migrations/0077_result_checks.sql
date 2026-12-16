-- PRD 4.5: the work product whose result a result check reads.
ALTER TABLE "flywheel"."tasks" ADD COLUMN "result_of_work_product_id" uuid REFERENCES "flywheel"."work_products"("id") ON DELETE set null;--> statement-breakpoint
CREATE INDEX "tasks_result_of_work_product_idx" ON "flywheel"."tasks" USING btree ("result_of_work_product_id");
