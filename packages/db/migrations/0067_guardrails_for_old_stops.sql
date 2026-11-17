-- Part C6: existing organizations keep every stop. Part C made each fixed stop a rule. An install writes those rules
-- for each new function. This file writes them for each function that existed before.
--
-- A function gets the new guardrails when it has an active current rule with the act new_kind_of_act (guardrail 6).
-- A function whose person dropped guardrail 6 gets none. A function gets no row of an act when it has a current row
-- of that act, active or dropped, so a guardrail the person dropped stays dropped. A second run inserts nothing.
-- Each text is the text of STANDARD_GUARDRAILS and ORGANIZATION_GUARDRAILS. A unit test keeps the two the same.
-- The migrator commits 0066 before this file runs, so the act labels of 0066 are usable here.
INSERT INTO "hindsight_os"."rules" ("id", "company_id", "business_function_id", "text", "act", "effect", "source", "status", "created_by_kind", "created_by_id")
SELECT gen_random_uuid(), f."company_id", f."business_function_id", g."text", g."act"::"hindsight_os"."act_kind", 'hold', 'guardrail', 'active', f."created_by_kind", f."created_by_id"
FROM (
  SELECT DISTINCT ON (r."business_function_id") r."company_id", r."business_function_id", r."created_by_kind", r."created_by_id"
  FROM "hindsight_os"."rules" AS r
  WHERE r."act"::text = 'new_kind_of_act' AND r."status" = 'active' AND r."retired_at" IS NULL AND r."business_function_id" IS NOT NULL
  ORDER BY r."business_function_id", (r."source" = 'guardrail') DESC, r."created_at"
) AS f
CROSS JOIN (VALUES
  ('approve_preview', 'Ask me to approve the preview of a pull request before it can be merged.'),
  ('merge_pull_request', 'Ask me before a pull request is merged.'),
  ('close_pull_request', 'Ask me before an agent closes a pull request with no merge.'),
  ('accept_plan', 'Ask me before the team''s plan is accepted.'),
  ('cancel_task', 'Ask me before an agent cancels a task it did not create.'),
  ('change_testing', 'Ask me before the lead turns testing on or off.'),
  ('choose_repository', 'Ask me before the lead picks or changes the repository.'),
  ('retire_agent', 'Ask me before an agent retires another agent.')
) AS g("act", "text")
WHERE NOT EXISTS (
  SELECT 1 FROM "hindsight_os"."rules" AS x
  WHERE x."company_id" = f."company_id" AND x."business_function_id" = f."business_function_id" AND x."act"::text = g."act"
    AND x."retired_at" IS NULL AND x."status" IN ('active', 'dropped')
);
--> statement-breakpoint
-- One organization guardrail for each organization with a function that has an active guardrail 6. An organization
-- that ever had an organization row of the act gets none, as the install does.
INSERT INTO "hindsight_os"."rules" ("id", "company_id", "business_function_id", "text", "act", "effect", "source", "status", "created_by_kind", "created_by_id")
SELECT gen_random_uuid(), f."company_id", NULL, g."text", g."act"::"hindsight_os"."act_kind", 'hold', 'guardrail', 'active', f."created_by_kind", f."created_by_id"
FROM (
  SELECT DISTINCT ON (r."company_id") r."company_id", r."created_by_kind", r."created_by_id"
  FROM "hindsight_os"."rules" AS r
  WHERE r."act"::text = 'new_kind_of_act' AND r."status" = 'active' AND r."retired_at" IS NULL AND r."business_function_id" IS NOT NULL
  ORDER BY r."company_id", (r."source" = 'guardrail') DESC, r."created_at"
) AS f
CROSS JOIN (VALUES
  ('create_function', 'Ask me before an agent creates a team, a function or installs a catalog entry.')
) AS g("act", "text")
WHERE NOT EXISTS (
  SELECT 1 FROM "hindsight_os"."rules" AS x
  WHERE x."company_id" = f."company_id" AND x."business_function_id" IS NULL AND x."act"::text = g."act"
);
