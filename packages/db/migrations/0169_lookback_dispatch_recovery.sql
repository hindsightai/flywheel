DROP INDEX "hindsight_os"."work_product_lookbacks_dispatch_idx";--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD COLUMN "next_dispatch_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD COLUMN "last_dispatch_error" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD COLUMN "retired_reason" text;--> statement-breakpoint
CREATE INDEX "work_product_lookbacks_dispatch_idx" ON "hindsight_os"."work_product_lookbacks" USING btree ("next_dispatch_at") WHERE "hindsight_os"."work_product_lookbacks"."disposition" is null and "hindsight_os"."work_product_lookbacks"."retired_reason" is null;