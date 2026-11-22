ALTER TABLE "hindsight_os"."rules" ADD COLUMN "plan_task_id" uuid;--> statement-breakpoint
-- The task that asks the lead to change the plan moves from a plan_task hit to the first row of its rule.
UPDATE "hindsight_os"."rules" AS r SET "plan_task_id" = substring(h."source_id" from 6)::uuid
FROM (
  SELECT DISTINCT ON ("company_id", "rule_key") "company_id", "rule_key", "source_id"
  FROM "hindsight_os"."rule_hits"
  WHERE "kind" = 'plan_task' AND "source_id" ~ '^task:[0-9a-f-]{36}$'
  ORDER BY "company_id", "rule_key", "created_at" DESC
) AS h
WHERE r."id" = h."rule_key" AND r."company_id" = h."company_id";--> statement-breakpoint
DELETE FROM "hindsight_os"."rule_hits" WHERE "kind" = 'plan_task';
