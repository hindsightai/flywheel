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
--   team. An agent with neither gets each team of its group, else each team of the organization.
-- - A person's active delete_outside rule: Ask me first for the rule's team, on each destructive catalog tool.
-- - A delete_outside guardrail that the person dropped before this file: Allow for that team, on each destructive
--   catalog tool. A built-in browser tool gets no row from a delete rule. Its default is Allow, written by hand.
--
-- A choice about the Composio execute meta-tool becomes a "*" row on its connection, because the call path reads the
-- slugs that an execute call runs. See "mapped" below.
--
-- Two old rows can give the same permission row. Then the strictest wins: Off, then Ask me first, then Allow. A row
-- that exists already is a choice of the person, and it stays. A row for a team or a connection that no longer exists
-- is not written.
--
-- Then each converted allow rule and each current delete_outside rule is dropped, as 0086 drops a guardrail: the old
-- row gets retired_at, and a new row with the status dropped replaces it. Each converted policy and trust rule gets
-- enabled = false. A second run finds nothing to convert, and ON CONFLICT DO NOTHING keeps the rows it wrote.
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
"agent_function" AS (
  SELECT a."id" AS "agent_id", a."business_function_id" AS "function_id" FROM "hindsight_os"."agents" a WHERE a."business_function_id" IS NOT NULL
  UNION
  SELECT f."lead_agent_id", f."id" FROM "hindsight_os"."business_functions" f WHERE f."lead_agent_id" IS NOT NULL
),
"trust_rule" AS (
  SELECT p."company_id", t."function_id" AS "business_function_id", p."connection_id",
    coalesce(p."entry_tool_name", p."selector"->>'toolName', '*') AS "tool_name",
    'allow' AS "permission"
  FROM "policy" p
  JOIN "hindsight_os"."agents" a ON a."company_id" = p."company_id" AND a."id"::text = p."selector"->>'agentId'
  CROSS JOIN LATERAL (
    SELECT af."function_id" FROM "agent_function" af WHERE af."agent_id" = a."id"
    UNION ALL
    SELECT f."id" FROM "hindsight_os"."business_functions" f
    WHERE f."company_id" = a."company_id" AND f."team_id" = a."team_id"
      AND NOT EXISTS (SELECT 1 FROM "agent_function" af WHERE af."agent_id" = a."id")
    UNION ALL
    SELECT f."id" FROM "hindsight_os"."business_functions" f
    WHERE f."company_id" = a."company_id"
      AND NOT EXISTS (SELECT 1 FROM "agent_function" af WHERE af."agent_id" = a."id")
      AND NOT EXISTS (SELECT 1 FROM "hindsight_os"."business_functions" g WHERE g."company_id" = a."company_id" AND g."team_id" = a."team_id")
    UNION ALL
    SELECT NULL::uuid WHERE NOT EXISTS (SELECT 1 FROM "hindsight_os"."business_functions" g WHERE g."company_id" = a."company_id")
  ) t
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
-- A Composio execute call reads the slugs it runs, never the name of the execute meta-tool. So a choice about the
-- execute meta-tool was a choice about each slug it runs, and it becomes a "*" row. The connection manager is a tool
-- of its own. A "*" Allow from the execute meta-tool also writes Ask me first on the manager, so it keeps its default.
-- That row has rank 0: any other choice about the manager for the same team wins over it.
"mapped" AS (
  SELECT r."company_id", r."business_function_id", r."connection_id",
    CASE WHEN c."application_key" = 'composio' AND upper(r."tool_name") IN ('COMPOSIO_MULTI_EXECUTE_TOOL', 'COMPOSIO_EXECUTE_TOOL') THEN '*' ELSE r."tool_name" END AS "tool_name",
    r."permission",
    (c."application_key" = 'composio' AND upper(r."tool_name") IN ('COMPOSIO_MULTI_EXECUTE_TOOL', 'COMPOSIO_EXECUTE_TOOL')) AS "from_execute"
  FROM "raw_candidate" r
  JOIN "connection" c ON c."id" = r."connection_id"
),
"candidate" AS (
  SELECT "company_id", "business_function_id", "connection_id", "tool_name", "permission" FROM "mapped"
  UNION ALL
  SELECT "company_id", "business_function_id", "connection_id", 'COMPOSIO_MANAGE_CONNECTIONS', 'keep_ask' FROM "mapped" WHERE "from_execute" AND "permission" = 'allow'
)
INSERT INTO "hindsight_os"."tool_permissions" ("id", "company_id", "business_function_id", "connection_id", "tool_name", "permission", "set_by_kind")
SELECT gen_random_uuid(), x."company_id", x."business_function_id", x."connection_id", x."tool_name",
  (CASE max(CASE x."permission" WHEN 'off' THEN 3 WHEN 'ask' THEN 2 WHEN 'allow' THEN 1 ELSE 0 END) WHEN 3 THEN 'off' WHEN 1 THEN 'allow' ELSE 'ask' END)::"hindsight_os"."tool_permission",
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
UPDATE "hindsight_os"."tool_policies"
SET "enabled" = false, "updated_at" = now()
WHERE "enabled" AND (
  "policy_type" = 'trust_rule'
  OR (
    "policy_type" IN ('allow', 'block', 'require_approval')
    AND ("selector"->>'catalogEntryId' IS NOT NULL OR "selector"->>'connectionId' IS NOT NULL)
    AND "selector"->>'agentId' IS NULL AND "selector"->>'riskLevel' IS NULL
    AND ("selector" - 'applicationKey' - 'connectionId' - 'catalogEntryId' - 'toolName') = '{}'::jsonb
  )
);
