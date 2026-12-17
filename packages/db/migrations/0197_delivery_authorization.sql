-- contract: 0.1.2
ALTER TABLE "flywheel"."work_products" ADD COLUMN "delivery_authorization" jsonb;
--> statement-breakpoint
ALTER TABLE "flywheel"."tool_invocations" ADD COLUMN "delivery_work_product_id" uuid REFERENCES "flywheel"."work_products"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "flywheel"."tool_invocations" ADD COLUMN "delivery_revision_id" uuid REFERENCES "flywheel"."document_revisions"("id");
--> statement-breakpoint
CREATE UNIQUE INDEX "tool_invocations_delivery_idx" ON "flywheel"."tool_invocations" ("delivery_work_product_id","connection_id","tool_name") WHERE "delivery_work_product_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "flywheel"."artifacts" ADD COLUMN "delivery_revision_id" uuid REFERENCES "flywheel"."document_revisions"("id");
--> statement-breakpoint
CREATE UNIQUE INDEX "artifacts_delivery_revision_idx" ON "flywheel"."artifacts" ("work_product_id","delivery_revision_id") WHERE "delivery_revision_id" IS NOT NULL;
