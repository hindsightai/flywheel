-- A task that the server opens for the lead after a rule of the person keeps that rule. Each other task has none.
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "rule_id" uuid CONSTRAINT "tasks_rule_id_rules_id_fk" REFERENCES "hindsight_os"."rules"("id") ON DELETE SET NULL;
