-- PRD 4.6: the wake reason the server opened a task of the outcome loop with, such as plan_ahead.
ALTER TABLE "flywheel"."tasks" ADD COLUMN "opened_with" "flywheel"."wake_reason";--> statement-breakpoint
CREATE INDEX "tasks_function_opened_with_idx" ON "flywheel"."tasks" USING btree ("business_function_id","opened_with");