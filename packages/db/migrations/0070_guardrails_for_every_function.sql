-- 0067 wrote the new stops only for a function with an active guardrail 6. A function whose person dropped guardrail 6
-- got none, and so did each function a person made by hand. This file writes the new stops for every function.
--
-- A function gets no row of an act when it has a row of that act in any status, current or retired. A dropped row
-- means the person chose, so it stays as the person left it. An agent's proposal that waits or that the person
-- declined is not a choice of the person, so it does not stop the insert. A second run inserts nothing.
-- created_by copies the creator of the function's first rule, a guardrail first. A function with no rule gets the
-- system actor. The table of functions has no creator column.
-- Each text is the text of STANDARD_GUARDRAILS and ORGANIZATION_GUARDRAILS. A unit test keeps the two the same.
INSERT INTO "hindsight_os"."rules" ("id", "company_id", "business_function_id", "text", "act", "effect", "source", "status", "created_by_kind", "created_by_id")
SELECT gen_random_uuid(), f."company_id", f."id", g."text", g."act"::"hindsight_os"."act_kind", 'hold', 'guardrail', 'active',
  COALESCE(c."created_by_kind", 'system'), COALESCE(c."created_by_id", '00000000-0000-0000-0000-000000000000')
FROM "hindsight_os"."business_functions" AS f
LEFT JOIN LATERAL (
  SELECT r."created_by_kind", r."created_by_id"
  FROM "hindsight_os"."rules" AS r
  WHERE r."company_id" = f."company_id" AND r."business_function_id" = f."id"
  ORDER BY (r."source" = 'guardrail') DESC, r."created_at", r."id"
  LIMIT 1
) AS c ON true
CROSS JOIN (VALUES
  ('approve_preview', 'Ask me to approve the preview of a pull request before it can be merged.'),
  ('merge_pull_request', 'Ask me before a pull request is merged.'),
  ('close_pull_request', 'Ask me before an agent closes a pull request with no merge.'),
  ('accept_plan', 'Ask me before the team''s plan is accepted.'),
  ('cancel_task', 'Ask me before an agent cancels a task it did not create.'),
  ('change_testing', 'Ask me before the lead turns testing on or off.'),
  ('choose_repository', 'Ask me before the lead picks the repository.'),
  ('retire_agent', 'Ask me before an agent retires another agent.')
) AS g("act", "text")
WHERE NOT EXISTS (
  SELECT 1 FROM "hindsight_os"."rules" AS x
  WHERE x."company_id" = f."company_id" AND x."business_function_id" = f."id" AND x."act"::text = g."act"
    AND NOT (x."source" = 'proposed' AND x."status" <> 'active')
);
--> statement-breakpoint
-- One organization guardrail for each organization that has no organization row of the act in any status. An agent's
-- proposal that waits or that the person declined does not count.
-- created_by copies the creator of the organization's first rule. An organization with no rule gets the system actor.
INSERT INTO "hindsight_os"."rules" ("id", "company_id", "business_function_id", "text", "act", "effect", "source", "status", "created_by_kind", "created_by_id")
SELECT gen_random_uuid(), o."id", NULL, g."text", g."act"::"hindsight_os"."act_kind", 'hold', 'guardrail', 'active',
  COALESCE(c."created_by_kind", 'system'), COALESCE(c."created_by_id", '00000000-0000-0000-0000-000000000000')
FROM "hindsight_os"."companies" AS o
LEFT JOIN LATERAL (
  SELECT r."created_by_kind", r."created_by_id"
  FROM "hindsight_os"."rules" AS r
  WHERE r."company_id" = o."id"
  ORDER BY (r."source" = 'guardrail') DESC, r."created_at", r."id"
  LIMIT 1
) AS c ON true
CROSS JOIN (VALUES
  ('create_function', 'Ask me before an agent creates a team, a function or installs a catalog entry.')
) AS g("act", "text")
WHERE NOT EXISTS (
  SELECT 1 FROM "hindsight_os"."rules" AS x
  WHERE x."company_id" = o."id" AND x."business_function_id" IS NULL AND x."act"::text = g."act"
    AND NOT (x."source" = 'proposed' AND x."status" <> 'active')
);
--> statement-breakpoint
-- The repository guardrail said that the lead may change the repository. The lead cannot change it. A guardrail row
-- that still has the old text gets the new text. A row the person wrote or changed keeps its text.
UPDATE "hindsight_os"."rules"
SET "text" = 'Ask me before the lead picks the repository.'
WHERE "source" = 'guardrail' AND "text" = 'Ask me before the lead picks or changes the repository.';
--> statement-breakpoint
-- A preview or plan request that was open before Part C names no rule, so a yes counts on no rule. Each pending one
-- names the active rule of its act in its function, when exactly one exists.
UPDATE "hindsight_os"."task_interactions" AS i
SET "payload" = i."payload" || jsonb_build_object('ruleId', m."rule_id")
FROM (
  SELECT q."id", (array_agg(r."id"::text))[1] AS "rule_id"
  FROM (
    SELECT p."id", p."company_id",
      CASE WHEN p."payload"->'effect'->>'kind' = 'accept_plan' THEN 'accept_plan' ELSE 'approve_preview' END AS "act",
      CASE WHEN p."payload"->'effect'->>'kind' = 'accept_plan' THEN (p."payload"->'effect'->>'businessFunctionId')::uuid ELSE t."business_function_id" END AS "business_function_id"
    FROM "hindsight_os"."task_interactions" AS p
    JOIN "hindsight_os"."tasks" AS t ON t."id" = p."task_id"
    WHERE p."kind" = 'approve' AND p."status" = 'pending' AND NOT (p."payload" ? 'ruleId')
      AND (p."payload"->'effect'->>'kind' = 'accept_plan' OR (p."payload"->'effect'->>'kind' = 'send_out' AND p."payload" ? 'previewWorkProductId'))
  ) AS q
  JOIN "hindsight_os"."rules" AS r
    ON r."company_id" = q."company_id" AND r."business_function_id" = q."business_function_id" AND r."act"::text = q."act"
    AND r."effect" = 'hold' AND r."status" = 'active' AND r."retired_at" IS NULL
  GROUP BY q."id"
  HAVING count(*) = 1
) AS m
WHERE i."id" = m."id";
