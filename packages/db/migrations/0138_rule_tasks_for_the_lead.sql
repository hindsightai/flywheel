-- contract: 0.1.2
-- The lead gets a task when the person makes, changes or removes a rule. Each task has its own wake reason.
-- A proposed rule keeps the task of the run that proposed it.
ALTER TYPE "flywheel"."wake_reason" ADD VALUE 'rule_made';--> statement-breakpoint
ALTER TYPE "flywheel"."wake_reason" ADD VALUE 'rule_changed';--> statement-breakpoint
ALTER TYPE "flywheel"."wake_reason" ADD VALUE 'rule_removed';--> statement-breakpoint
ALTER TABLE "flywheel"."rules" ADD COLUMN "proposed_on_task_id" uuid;--> statement-breakpoint
ALTER TABLE "flywheel"."rules" ADD CONSTRAINT "rules_proposed_on_task_id_tasks_id_fk" FOREIGN KEY ("proposed_on_task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;