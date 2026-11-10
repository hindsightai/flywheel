ALTER TABLE "hindsight_os"."kpis" ADD COLUMN "baseline" numeric(30, 6);--> statement-breakpoint
ALTER TABLE "hindsight_os"."kpis" ADD COLUMN "baseline_at" date;--> statement-breakpoint
ALTER TABLE "hindsight_os"."kpis" ADD COLUMN "target_by" date;