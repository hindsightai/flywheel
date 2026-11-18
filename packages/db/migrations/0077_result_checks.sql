-- PRD 4.5: the work product whose result a result check reads.
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "result_of_work_product_id" uuid REFERENCES "hindsight_os"."work_products"("id") ON DELETE set null;--> statement-breakpoint
CREATE INDEX "tasks_result_of_work_product_idx" ON "hindsight_os"."tasks" USING btree ("result_of_work_product_id");
