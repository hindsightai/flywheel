-- contract: 0.1.2
ALTER TYPE "flywheel"."wake_reason" ADD VALUE 'reflection';--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD COLUMN "reflects_on_work_product_id" uuid;--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ADD CONSTRAINT "tasks_reflects_on_work_product_id_work_products_id_fk" FOREIGN KEY ("reflects_on_work_product_id") REFERENCES "flywheel"."work_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_reflects_on_work_product_idx" ON "flywheel"."tasks" USING btree ("reflects_on_work_product_id");