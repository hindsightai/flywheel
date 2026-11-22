-- Task A6 of the tool permissions plan. Each tool has one permission: Allow, Ask me first or Off. The call path no
-- longer reads tool allow rules, policies for one tool, trust rules or the delete_outside guardrail. This file writes
-- each of those choices as a permission row, then drops or disables the old row.
--
-- What each old row becomes:
-- - An active allow rule with a tool: Allow for the rule's team. No tool name gives "*". No connection gives a row on
--   each connection of the application. A Composio tool name is upper case, as the call path reads it.
-- - An enabled allow, block or require_approval policy whose selector names one catalog entry or one connection, and no
--   agent and no risk level: Allow, Off or Ask me first for every team.
-- - An enabled trust rule: Allow for each team of its agent. Those are the team the agent leads and the agent's own
--   team. An agent with neither, on a team with one function, gets that function, as `scopeOfCall` reads it. Any
--   other agent gets no row, because a wider row would allow the tool for other agents too. Its trust rule stays.
-- - A person's active delete_outside rule: Ask me first for the rule's team, on each destructive catalog tool.
-- - A delete_outside guardrail that the person dropped before this file: Allow for that team, on each destructive
--   catalog tool. A built-in browser tool gets no row from a delete rule. Its default is Allow, written by hand.
--
-- A choice about the Composio execute meta-tool writes no row. The call path reads the slugs that an execute call
-- runs, and each slug keeps its default. A "*" Allow would let a delete, a spend or a publish run with no request,
-- and the old trust rule never did that: guardrail 3 still held each destructive slug.
--
-- Two old rows can give the same permission row. Then the strictest wins: Off, then Ask me first, then Allow. A row
-- that exists already is a choice of the person, and it stays. A row for a team or a connection that no longer exists
-- is not written.
--
-- Then each converted allow rule and each current delete_outside rule is dropped, as 0086 drops a guardrail: the old
-- row gets retired_at, and a new row with the status dropped replaces it. The drop copies the same columns as 0086.
--
-- A policy also gives reach. `decideToolAccess` reads the allow, require_approval and trust_rule policies before the
-- profiles, so an agent with no profile for the tool reaches it through such a policy. The call path ignores an allow
-- policy that names no agent, and a trust rule, when it reads the permission. So each of those stays enabled. A
-- converted require_approval policy becomes an allow policy: it keeps the reach, and the Ask me first row asks. Else
-- the policy would ask on every call, and the person could not change the tool to Allow. A converted block policy
-- gets enabled = false, because it gives no reach and its Off row refuses the call.
--
-- A second run converts the same policies and trust rules again. It gives the same rows, and ON CONFLICT DO NOTHING
-- writes nothing new.
WITH "connection" AS (
  SELECT c."id", c."company_id", a."key" AS "application_key",
    (coalesce(c."config"->>'url', '') = 'hindsight://browser' OR coalesce(c."config"->>'url', '') LIKE 'https://api.browser-use.com%') AS "built_in"
  FROM "hindsight_os"."tool_connections" c
  JOIN "hindsight_os"."tool_applications" a ON a."id" = c."application_id"
),
"allow_rule" AS (
  SELECT r."company_id", r."business_function_id", c."id" AS "connection_id",
    CASE
      WHEN r."tool"->>'toolName' IS NULL THEN '*'
      WHEN c."application_key" = 'composio' THEN upper(r."tool"->>'toolName')
      ELSE r."tool"->>'toolName'
    END AS "tool_name",
    'allow' AS "permission"
  FROM "hindsight_os"."rules" r
  JOIN "connection" c ON c."company_id" = r."company_id"
    AND CASE WHEN r."tool"->>'connectionId' IS NOT NULL THEN c."id"::text = r."tool"->>'connectionId' ELSE c."application_key" = r."tool"->>'applicationKey' END
  WHERE r."effect" = 'allow' AND r."tool" IS NOT NULL AND r."status" = 'active' AND r."retired_at" IS NULL
),
"policy" AS (
  SELECT p."id", p."company_id", p."policy_type", p."selector", e."tool_name" AS "entry_tool_name", c."id" AS "connection_id"
  FROM "hindsight_os"."tool_policies" p
  LEFT JOIN "hindsight_os"."tool_catalog_entries" e ON e."company_id" = p."company_id" AND e."id"::text = p."selector"->>'catalogEntryId'
  JOIN "connection" c ON c."company_id" = p."company_id" AND c."id"::text = coalesce(e."connection_id"::text, p."selector"->>'connectionId')
  WHERE p."enabled"
    AND (p."selector"->>'catalogEntryId' IS NULL OR e."id" IS NOT NULL)
    AND (p."selector"->>'connectionId' IS NULL OR p."selector"->>'connectionId' = c."id"::text)
    AND (p."selector"->>'applicationKey' IS NULL OR p."selector"->>'applicationKey' = c."application_key")
    AND (p."selector"->>'toolName' IS NULL OR e."id" IS NULL OR p."selector"->>'toolName' = e."tool_name")
),
"one_tool_policy" AS (
  SELECT p."company_id", NULL::uuid AS "business_function_id", p."connection_id",
    coalesce(p."entry_tool_name", p."selector"->>'toolName', '*') AS "tool_name",
    CASE p."policy_type" WHEN 'allow' THEN 'allow' WHEN 'block' THEN 'off' ELSE 'ask' END AS "permission"
  FROM "policy" p
  WHERE p."policy_type" IN ('allow', 'block', 'require_approval')
    AND p."selector"->>'agentId' IS NULL AND p."selector"->>'riskLevel' IS NULL
    AND (p."selector" - 'applicationKey' - 'connectionId' - 'catalogEntryId' - 'toolName') = '{}'::jsonb
),
"own_function" AS (
  SELECT a."id" AS "agent_id", a."business_function_id" AS "function_id" FROM "hindsight_os"."agents" a WHERE a."business_function_id" IS NOT NULL
  UNION
  SELECT f."lead_agent_id", f."id" FROM "hindsight_os"."business_functions" f WHERE f."lead_agent_id" IS NOT NULL
),
"agent_function" AS (
  SELECT * FROM "own_function"
  UNION
  SELECT a."id", min(f."id"::text)::uuid
  FROM "hindsight_os"."agents" a
  JOIN "hindsight_os"."business_functions" f ON f."company_id" = a."company_id" AND f."team_id" = a."team_id"
  WHERE NOT EXISTS (SELECT 1 FROM "own_function" o WHERE o."agent_id" = a."id")
  GROUP BY a."id"
  HAVING count(*) = 1
),
"trust_rule" AS (
  SELECT p."company_id", t."function_id" AS "business_function_id", p."connection_id",
    coalesce(p."entry_tool_name", p."selector"->>'toolName', '*') AS "tool_name",
    'allow' AS "permission"
  FROM "policy" p
  JOIN "hindsight_os"."agents" a ON a."company_id" = p."company_id" AND a."id"::text = p."selector"->>'agentId'
  JOIN "agent_function" t ON t."agent_id" = a."id"
  WHERE p."policy_type" = 'trust_rule'
),
"destructive_tool" AS (
  SELECT e."company_id", e."connection_id", e."tool_name"
  FROM "hindsight_os"."tool_catalog_entries" e
  JOIN "connection" c ON c."id" = e."connection_id" AND c."company_id" = e."company_id"
  WHERE e."risk_level" = 'destructive' AND e."status" <> 'removed' AND NOT c."built_in"
),
"person_delete_rule" AS (
  SELECT r."company_id", r."business_function_id", d."connection_id", d."tool_name", 'ask' AS "permission"
  FROM "hindsight_os"."rules" r
  JOIN "destructive_tool" d ON d."company_id" = r."company_id"
  WHERE r."act"::text = 'delete_outside' AND r."effect" = 'hold' AND r."source" IN ('person', 'proposed') AND r."status" = 'active' AND r."retired_at" IS NULL
),
"dropped_delete_guardrail" AS (
  SELECT r."company_id", r."business_function_id", d."connection_id", d."tool_name", 'allow' AS "permission"
  FROM "hindsight_os"."rules" r
  JOIN "destructive_tool" d ON d."company_id" = r."company_id"
  WHERE r."act"::text = 'delete_outside' AND r."source" = 'guardrail' AND r."status" = 'dropped' AND r."retired_at" IS NULL
    -- A drop that this file wrote is no choice of the person. Its reason is the text of the drop below.
    AND r."reason" IS DISTINCT FROM 'Each tool has a permission now: Allow, Ask me first or Off. A tool that deletes, spends or publishes asks first. Change a tool on the Tools page.'
),
"raw_candidate" AS (
  SELECT * FROM "allow_rule"
  UNION ALL SELECT * FROM "one_tool_policy"
  UNION ALL SELECT * FROM "trust_rule"
  UNION ALL SELECT * FROM "person_delete_rule"
  UNION ALL SELECT * FROM "dropped_delete_guardrail"
),
-- A choice about the Composio execute meta-tool writes no row. See the top of this file.
"candidate" AS (
  SELECT r.* FROM "raw_candidate" r
  JOIN "connection" c ON c."id" = r."connection_id"
  WHERE NOT (c."application_key" = 'composio' AND upper(r."tool_name") IN ('COMPOSIO_MULTI_EXECUTE_TOOL', 'COMPOSIO_EXECUTE_TOOL'))
)
INSERT INTO "hindsight_os"."tool_permissions" ("id", "company_id", "business_function_id", "connection_id", "tool_name", "permission", "set_by_kind")
SELECT gen_random_uuid(), x."company_id", x."business_function_id", x."connection_id", x."tool_name",
  (CASE max(CASE x."permission" WHEN 'off' THEN 3 WHEN 'ask' THEN 2 ELSE 1 END) WHEN 3 THEN 'off' WHEN 2 THEN 'ask' ELSE 'allow' END)::"hindsight_os"."tool_permission",
  'migration'
FROM "candidate" x
WHERE x."business_function_id" IS NULL
  OR EXISTS (SELECT 1 FROM "hindsight_os"."business_functions" f WHERE f."id" = x."business_function_id" AND f."company_id" = x."company_id")
GROUP BY x."company_id", x."business_function_id", x."connection_id", x."tool_name"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
WITH "old" AS (
  UPDATE "hindsight_os"."rules"
  SET "retired_at" = now(), "updated_at" = now()
  WHERE "effect" = 'allow' AND "tool" IS NOT NULL AND "status" = 'active' AND "retired_at" IS NULL
  RETURNING *
)
INSERT INTO "hindsight_os"."rules" ("id", "company_id", "business_function_id", "text", "reason", "act", "effect", "tool", "setting", "source", "status", "clean_in_a_row", "changes_asked", "replaces_rule_id", "created_by_kind", "created_by_id")
SELECT gen_random_uuid(), "company_id", "business_function_id", "text",
  'Each tool has a permission now: Allow, Ask me first or Off. This rule is the tool''s Allow on the Tools page.',
  "act", "effect", "tool", "setting", "source", 'dropped', 0, 0, "id", 'system', '00000000-0000-0000-0000-000000000000'
FROM "old";
--> statement-breakpoint
WITH "old" AS (
  UPDATE "hindsight_os"."rules"
  SET "retired_at" = now(), "updated_at" = now()
  WHERE "act"::text = 'delete_outside' AND "status" IN ('active', 'proposed') AND "retired_at" IS NULL
  RETURNING *
)
INSERT INTO "hindsight_os"."rules" ("id", "company_id", "business_function_id", "text", "reason", "act", "effect", "tool", "setting", "source", "status", "clean_in_a_row", "changes_asked", "replaces_rule_id", "created_by_kind", "created_by_id")
SELECT gen_random_uuid(), "company_id", "business_function_id", "text",
  'Each tool has a permission now: Allow, Ask me first or Off. A tool that deletes, spends or publishes asks first. Change a tool on the Tools page.',
  "act", "effect", "tool", "setting", "source", 'dropped', 0, 0, "id", 'system', '00000000-0000-0000-0000-000000000000'
FROM "old";
--> statement-breakpoint
-- A policy on the Composio execute meta-tool wrote no row, so it stays as it is.
UPDATE "hindsight_os"."tool_policies"
SET "enabled" = CASE WHEN "policy_type" = 'block' THEN false ELSE "enabled" END,
  "policy_type" = CASE WHEN "policy_type" = 'require_approval' THEN 'allow'::"hindsight_os"."tool_policy_type" ELSE "policy_type" END,
  "updated_at" = now()
WHERE "enabled"
  AND "policy_type" IN ('block', 'require_approval')
  AND ("selector"->>'catalogEntryId' IS NOT NULL OR "selector"->>'connectionId' IS NOT NULL)
  AND "selector"->>'agentId' IS NULL AND "selector"->>'riskLevel' IS NULL
  AND ("selector" - 'applicationKey' - 'connectionId' - 'catalogEntryId' - 'toolName') = '{}'::jsonb
  AND upper(coalesce("selector"->>'toolName', '')) NOT IN ('COMPOSIO_MULTI_EXECUTE_TOOL', 'COMPOSIO_EXECUTE_TOOL')
  AND NOT EXISTS (
    SELECT 1 FROM "hindsight_os"."tool_catalog_entries" e
    WHERE e."id"::text = "selector"->>'catalogEntryId' AND upper(e."tool_name") IN ('COMPOSIO_MULTI_EXECUTE_TOOL', 'COMPOSIO_EXECUTE_TOOL')
  );
