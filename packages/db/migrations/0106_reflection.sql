-- contract: 0.1.2
ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'reflection';--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "reflects_on_work_product_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_reflects_on_work_product_id_work_products_id_fk" FOREIGN KEY ("reflects_on_work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_reflects_on_work_product_idx" ON "hindsight_os"."tasks" USING btree ("reflects_on_work_product_id");