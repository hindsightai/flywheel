-- contract: 0.1.2
ALTER TABLE "hindsight_os"."work_products" ADD COLUMN "delivery_authorization" jsonb;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD COLUMN "delivery_work_product_id" uuid REFERENCES "hindsight_os"."work_products"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD COLUMN "delivery_revision_id" uuid REFERENCES "hindsight_os"."document_revisions"("id");
--> statement-breakpoint
CREATE UNIQUE INDEX "tool_invocations_delivery_idx" ON "hindsight_os"."tool_invocations" ("delivery_work_product_id","connection_id","tool_name") WHERE "delivery_work_product_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."artifacts" ADD COLUMN "delivery_revision_id" uuid REFERENCES "hindsight_os"."document_revisions"("id");
--> statement-breakpoint
CREATE UNIQUE INDEX "artifacts_delivery_revision_idx" ON "hindsight_os"."artifacts" ("work_product_id","delivery_revision_id") WHERE "delivery_revision_id" IS NOT NULL;
