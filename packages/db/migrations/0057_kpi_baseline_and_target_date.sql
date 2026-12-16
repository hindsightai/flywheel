ALTER TABLE "flywheel"."kpis" ADD COLUMN "baseline" numeric(30, 6);--> statement-breakpoint
ALTER TABLE "flywheel"."kpis" ADD COLUMN "baseline_at" date;--> statement-breakpoint
ALTER TABLE "flywheel"."kpis" ADD COLUMN "target_by" date;