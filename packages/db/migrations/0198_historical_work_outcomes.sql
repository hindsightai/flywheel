-- contract: 0.1.2
ALTER TABLE "hindsight_os"."work_product_lookbacks" DROP CONSTRAINT "work_product_lookbacks_outcome";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD CONSTRAINT "work_product_lookbacks_outcome"
CHECK (terminal_outcome IN ('sent_out', 'closed', 'stopped', 'handed_over', 'published', 'completed'));
--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_activity" DROP CONSTRAINT "work_product_activity_kind";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_activity" ADD CONSTRAINT "work_product_activity_kind"
CHECK (kind IN ('created','moved','sent_back','sent_out','closed','fields_changed','outcome_corrected','outcome_confirmed'));
