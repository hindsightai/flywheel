-- contract: 0.1.2
-- The prompt holds no page from Hindsight. The table of the pages goes with its rows.
DROP TABLE "hindsight_os"."memory_pages" CASCADE;
--> statement-breakpoint
-- No code reads the settings "outcomePagesChars" and "pageMaxTokens". A function or an organization that stored a value loses the key.
UPDATE "hindsight_os"."business_functions" SET "pacing" = "pacing" - 'outcomePagesChars' - 'pageMaxTokens' WHERE "pacing" ?| array['outcomePagesChars', 'pageMaxTokens'];
--> statement-breakpoint
UPDATE "hindsight_os"."companies" SET "pacing" = "pacing" - 'outcomePagesChars' - 'pageMaxTokens' WHERE "pacing" ?| array['outcomePagesChars', 'pageMaxTokens'];
--> statement-breakpoint
-- A request to change the pacing that still waits for a person loses each of the 2 keys, in its change and in each ask.
-- An ask with no key left goes, and the request then holds the agent and the reason of its last ask. A request with no
-- key left is withdrawn. An answered request stays as it is.
WITH "hit" AS (
	SELECT "id", "payload"->'effect' AS "effect", ("payload"#>'{effect,change}') - 'outcomePagesChars' - 'pageMaxTokens' AS "change"
	FROM "hindsight_os"."task_interactions"
	WHERE "kind" = 'approve' AND "status" IN ('pending', 'change_requested') AND "payload"->'effect'->>'kind' = 'change_pacing'
		AND ("payload"#>'{effect,change}' ?| array['outcomePagesChars', 'pageMaxTokens']
			OR jsonb_path_exists("payload", '$.effect.asks[*].change ? (exists(@.outcomePagesChars) || exists(@.pageMaxTokens))'))
), "kept" AS (
	SELECT "hit"."id",
		jsonb_agg(jsonb_set("ask"."value", '{change}', ("ask"."value"->'change') - 'outcomePagesChars' - 'pageMaxTokens') ORDER BY "ask"."ordinality")
			FILTER (WHERE "hit"."change" = '{}'::jsonb OR ("ask"."value"->'change') - 'outcomePagesChars' - 'pageMaxTokens' <> '{}'::jsonb) AS "asks"
	FROM "hit" CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof("hit"."effect"->'asks') = 'array' THEN "hit"."effect"->'asks' ELSE '[]'::jsonb END) WITH ORDINALITY AS "ask"
	GROUP BY "hit"."id"
)
UPDATE "hindsight_os"."task_interactions" AS "request"
SET "payload" = jsonb_set("request"."payload", '{effect}', "hit"."effect" || jsonb_build_object('change', "hit"."change") || CASE WHEN "kept"."asks" IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('asks', "kept"."asks", 'agentId', "kept"."asks"->-1->'agentId', 'reason', "kept"."asks"->-1->'reason') END),
	"status" = CASE WHEN "hit"."change" = '{}'::jsonb THEN 'withdrawn' ELSE "request"."status" END,
	"resolved_at" = CASE WHEN "hit"."change" = '{}'::jsonb THEN now() ELSE "request"."resolved_at" END,
	"updated_at" = now()
FROM "hit" LEFT JOIN "kept" ON "kept"."id" = "hit"."id"
WHERE "request"."id" = "hit"."id";
