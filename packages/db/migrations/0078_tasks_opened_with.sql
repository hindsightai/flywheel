-- PRD 4.6: the wake reason the server opened a task of the outcome loop with, such as plan_ahead.
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "opened_with" "hindsight_os"."wake_reason";--> statement-breakpoint
CREATE INDEX "tasks_function_opened_with_idx" ON "hindsight_os"."tasks" USING btree ("business_function_id","opened_with");