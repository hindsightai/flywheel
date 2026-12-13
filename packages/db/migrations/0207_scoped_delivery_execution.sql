-- contract: 0.1.1-next.224
-- An older dispatcher assumes at most one claim per product, connection and tool.
DROP INDEX "hindsight_os"."tool_invocations_delivery_idx";--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "plan_delivery_scopes" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD COLUMN "delivery_scope" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD COLUMN "delivery_key" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_invocations" ADD COLUMN "delivery_verification" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "tool_invocations_delivery_key_idx" ON "hindsight_os"."tool_invocations" USING btree ("delivery_key") WHERE "hindsight_os"."tool_invocations"."delivery_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "tool_invocations_delivery_idx" ON "hindsight_os"."tool_invocations" USING btree ("delivery_work_product_id","connection_id","tool_name") WHERE "hindsight_os"."tool_invocations"."delivery_work_product_id" is not null and "hindsight_os"."tool_invocations"."delivery_key" is null;