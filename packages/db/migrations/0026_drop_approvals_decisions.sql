ALTER TABLE "hindsight_os"."tool_action_requests" DROP CONSTRAINT "tool_action_requests_approval_id_approvals_id_fk";--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_action_requests" DROP COLUMN "approval_id";--> statement-breakpoint
DROP TABLE "hindsight_os"."approval_comments" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."task_approvals" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."approvals" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."decision_queue_items" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."decision_triage" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."decision_training_examples" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."decision_queues" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."decision_retention" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."decision_model_settings" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."decisions" CASCADE;--> statement-breakpoint
DROP TYPE "hindsight_os"."approval_kind";--> statement-breakpoint
DROP TYPE "hindsight_os"."approval_status";--> statement-breakpoint
DROP TYPE "hindsight_os"."decision_status";--> statement-breakpoint
DROP TYPE "hindsight_os"."decision_urgency";
