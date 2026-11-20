-- A connection the person connected is the team's to use. No guardrail asks before the first use of a tool.
-- On 2026-11-20 the first-use guardrail (new_kind_of_act) asked the person again and again about the tools of
-- connections they had made. This file drops each current guardrail row of that act, as a drop by the person does:
-- the old row gets retired_at, and a new row with the status dropped replaces it. A rule the person wrote with that
-- act stays. A second run finds no current active guardrail row and writes nothing.
WITH "old" AS (
  UPDATE "hindsight_os"."rules"
  SET "retired_at" = now(), "updated_at" = now()
  WHERE "act"::text = 'new_kind_of_act' AND "source" = 'guardrail' AND "status" = 'active' AND "retired_at" IS NULL
  RETURNING *
)
INSERT INTO "hindsight_os"."rules" ("id", "company_id", "business_function_id", "text", "reason", "act", "effect", "tool", "setting", "source", "status", "clean_in_a_row", "changes_asked", "replaces_rule_id", "created_by_kind", "created_by_id")
SELECT gen_random_uuid(), "company_id", "business_function_id", "text",
  'A connection the person connected is the team''s to use. To make one tool ask first, give it an "Ask me first" tool rule.',
  "act", "effect", "tool", "setting", "source", 'dropped', 0, 0, "id", 'system', '00000000-0000-0000-0000-000000000000'
FROM "old";
