-- contract: 0.1.2
-- The server keeps no lesson about a tool. The table of tool lessons goes with its rows.
DROP TABLE "flywheel"."tool_lessons" CASCADE;
--> statement-breakpoint
-- The server opens no task "Look back on your work". An open one stays, and its agent works it as any other task.
-- Only that task used these 2 columns of a task.
ALTER TABLE "flywheel"."tasks" DROP CONSTRAINT "tasks_reflects_on_work_product_id_work_products_id_fk";
--> statement-breakpoint
DROP INDEX "flywheel"."tasks_reflects_on_work_product_idx";
--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" DROP COLUMN "reflects_on_work_product_id";
--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" DROP COLUMN "reflection_recorded_at";
--> statement-breakpoint
-- Only the text of that task read the error text of a tool call. The error code stays.
ALTER TABLE "flywheel"."tool_invocations" DROP COLUMN "error_text";
--> statement-breakpoint
-- The wake reason "reflection" goes. A wake and a run with it read as "assigned". A task opened with it has no reason.
ALTER TABLE "flywheel"."agent_wakeup_requests" ALTER COLUMN "reason" SET DATA TYPE text;
--> statement-breakpoint
ALTER TABLE "flywheel"."runs" ALTER COLUMN "invocation_source" SET DATA TYPE text;
--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ALTER COLUMN "opened_with" SET DATA TYPE text;
--> statement-breakpoint
UPDATE "flywheel"."agent_wakeup_requests" SET "reason" = 'assigned' WHERE "reason" = 'reflection';
--> statement-breakpoint
UPDATE "flywheel"."runs" SET "invocation_source" = 'assigned' WHERE "invocation_source" = 'reflection';
--> statement-breakpoint
UPDATE "flywheel"."tasks" SET "opened_with" = NULL WHERE "opened_with" = 'reflection';
--> statement-breakpoint
DROP TYPE "flywheel"."wake_reason";
--> statement-breakpoint
CREATE TYPE "flywheel"."wake_reason" AS ENUM('assigned', 'reassigned', 'commented', 'mentioned', 'children_completed', 'continuation', 'dependency_cleared', 'reopened', 'cancelled', 'approval_approved', 'checked_out', 'scheduled', 'timer', 'manual', 'retry', 'recovery', 'question_answered', 'supervision', 'task_closed_by_other', 'look_back', 'scheduled_start', 'plan_ahead', 'goal_ended', 'strategy_review', 'setup_change');
--> statement-breakpoint
ALTER TABLE "flywheel"."agent_wakeup_requests" ALTER COLUMN "reason" SET DATA TYPE "flywheel"."wake_reason" USING "reason"::"flywheel"."wake_reason";
--> statement-breakpoint
ALTER TABLE "flywheel"."runs" ALTER COLUMN "invocation_source" SET DATA TYPE "flywheel"."wake_reason" USING "invocation_source"::"flywheel"."wake_reason";
--> statement-breakpoint
ALTER TABLE "flywheel"."tasks" ALTER COLUMN "opened_with" SET DATA TYPE "flywheel"."wake_reason" USING "opened_with"::"flywheel"."wake_reason";
--> statement-breakpoint
-- The server asks the decision d1 only. The rows of d4 go, so the check admits 1 kind.
ALTER TABLE "flywheel"."decisions" DROP CONSTRAINT "decisions_decision_check";
--> statement-breakpoint
DELETE FROM "flywheel"."decisions" WHERE "decision" <> 'd1';
--> statement-breakpoint
ALTER TABLE "flywheel"."decisions" ADD CONSTRAINT "decisions_decision_check" CHECK ("flywheel"."decisions"."decision" in ('d1'));
--> statement-breakpoint
-- No code reads the setting "lookBacks". An organization that stored a value for it loses the key.
UPDATE "flywheel"."companies" SET "settings" = "settings" - 'lookBacks' WHERE "settings" ? 'lookBacks';
