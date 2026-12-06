DROP INDEX "hindsight_os"."work_product_memory_due_idx";--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_memory_cases" ADD COLUMN "receipt_refs" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "work_product_memory_due_idx" ON "hindsight_os"."work_product_memory_cases" USING btree ("next_delivery_at","id");