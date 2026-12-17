ALTER TABLE "flywheel"."tool_action_requests" DROP CONSTRAINT "tool_action_requests_approval_id_approvals_id_fk";--> statement-breakpoint
ALTER TABLE "flywheel"."tool_action_requests" DROP COLUMN "approval_id";--> statement-breakpoint
DROP TABLE "flywheel"."approval_comments" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."task_approvals" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."approvals" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."decision_queue_items" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."decision_triage" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."decision_training_examples" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."decision_queues" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."decision_retention" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."decision_model_settings" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."decisions" CASCADE;--> statement-breakpoint
DROP TYPE "flywheel"."approval_kind";--> statement-breakpoint
DROP TYPE "flywheel"."approval_status";--> statement-breakpoint
DROP TYPE "flywheel"."decision_status";--> statement-breakpoint
DROP TYPE "flywheel"."decision_urgency";
