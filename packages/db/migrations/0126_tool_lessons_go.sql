-- contract: 0.1.2
-- The server keeps no lesson about a tool. The table of tool lessons goes with its rows.
DROP TABLE "hindsight_os"."tool_lessons" CASCADE;
--> statement-breakpoint
-- The server opens no task "Look back on your work". An open one stays, and its agent works it as any other task.
-- Only that task used these 2 columns of a task.
ALTER TABLE "hindsight_os"."tasks" DROP CONSTRAINT "tasks_reflects_on_work_product_id_work_products_id_fk";
--> statement-breakpoint
DROP INDEX "hindsight_os"."tasks_reflects_on_work_product_idx";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" DROP COLUMN "reflects_on_work_product_id";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" DROP COLUMN "reflection_recorded_at";
--> statement-breakpoint
-- Only the text of that task read the error text of a tool call. The error code stays.
ALTER TABLE "hindsight_os"."tool_invocations" DROP COLUMN "error_text";
--> statement-breakpoint
-- The wake reason "reflection" goes. A wake and a run with it read as "assigned". A task opened with it has no reason.
ALTER TABLE "hindsight_os"."agent_wakeup_requests" ALTER COLUMN "reason" SET DATA TYPE text;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."runs" ALTER COLUMN "invocation_source" SET DATA TYPE text;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ALTER COLUMN "opened_with" SET DATA TYPE text;
--> statement-breakpoint
UPDATE "hindsight_os"."agent_wakeup_requests" SET "reason" = 'assigned' WHERE "reason" = 'reflection';
--> statement-breakpoint
UPDATE "hindsight_os"."runs" SET "invocation_source" = 'assigned' WHERE "invocation_source" = 'reflection';
--> statement-breakpoint
UPDATE "hindsight_os"."tasks" SET "opened_with" = NULL WHERE "opened_with" = 'reflection';
--> statement-breakpoint
DROP TYPE "hindsight_os"."wake_reason";
--> statement-breakpoint
CREATE TYPE "hindsight_os"."wake_reason" AS ENUM('assigned', 'reassigned', 'commented', 'mentioned', 'children_completed', 'continuation', 'dependency_cleared', 'reopened', 'cancelled', 'approval_approved', 'checked_out', 'scheduled', 'timer', 'manual', 'retry', 'recovery', 'question_answered', 'supervision', 'task_closed_by_other', 'look_back', 'scheduled_start', 'plan_ahead', 'goal_ended', 'strategy_review', 'setup_change');
--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_wakeup_requests" ALTER COLUMN "reason" SET DATA TYPE "hindsight_os"."wake_reason" USING "reason"::"hindsight_os"."wake_reason";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."runs" ALTER COLUMN "invocation_source" SET DATA TYPE "hindsight_os"."wake_reason" USING "invocation_source"::"hindsight_os"."wake_reason";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ALTER COLUMN "opened_with" SET DATA TYPE "hindsight_os"."wake_reason" USING "opened_with"::"hindsight_os"."wake_reason";
--> statement-breakpoint
-- The server asks the decision d1 only. The rows of d4 go, so the check admits 1 kind.
ALTER TABLE "hindsight_os"."decisions" DROP CONSTRAINT "decisions_decision_check";
--> statement-breakpoint
DELETE FROM "hindsight_os"."decisions" WHERE "decision" <> 'd1';
--> statement-breakpoint
ALTER TABLE "hindsight_os"."decisions" ADD CONSTRAINT "decisions_decision_check" CHECK ("hindsight_os"."decisions"."decision" in ('d1'));
--> statement-breakpoint
-- No code reads the setting "lookBacks". An organization that stored a value for it loses the key.
UPDATE "hindsight_os"."companies" SET "settings" = "settings" - 'lookBacks' WHERE "settings" ? 'lookBacks';
