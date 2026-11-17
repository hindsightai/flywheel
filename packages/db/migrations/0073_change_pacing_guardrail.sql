-- The change_pacing guardrail for every function made before it existed. A new function gets it from
-- STANDARD_GUARDRAILS when it is made. This file copies the insert of 0070.
--
-- A function gets no row when it has a change_pacing row in any status, current or retired. A dropped row means the
-- person chose, so it stays as the person left it. An agent's proposal that waits or that the person declined is not
-- a choice of the person, so it does not stop the insert. A second run inserts nothing.
-- created_by copies the creator of the function's first rule, a guardrail first. A function with no rule gets the
-- system actor. The text is the text of STANDARD_GUARDRAILS. A unit test keeps the two the same.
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
  ('change_pacing', 'Ask me before the lead changes how often the team plans and reviews.')
) AS g("act", "text")
WHERE NOT EXISTS (
  SELECT 1 FROM "hindsight_os"."rules" AS x
  WHERE x."company_id" = f."company_id" AND x."business_function_id" = f."id" AND x."act"::text = g."act"
    AND NOT (x."source" = 'proposed' AND x."status" <> 'active')
);
