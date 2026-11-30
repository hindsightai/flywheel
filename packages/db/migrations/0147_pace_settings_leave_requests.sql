-- No code reads the settings "minReadingsForPace", "farBehindShare" and "behindDays". The server no longer judges a
-- goal. A request to change the pacing that still waits for a person loses each of these keys, in its change and in
-- each ask. An ask with no key left goes, and the request then holds the agent and the reason of its last ask. A
-- request with no key left is withdrawn. An answered request stays as it is.
WITH "hit" AS (
	SELECT "id", "payload"->'effect' AS "effect", ("payload"#>'{effect,change}') - 'minReadingsForPace' - 'farBehindShare' - 'behindDays' AS "change"
	FROM "hindsight_os"."task_interactions"
	WHERE "kind" = 'approve' AND "status" IN ('pending', 'change_requested') AND "payload"->'effect'->>'kind' = 'change_pacing'
		AND ("payload"#>'{effect,change}' ?| array['minReadingsForPace', 'farBehindShare', 'behindDays']
			OR jsonb_path_exists("payload", '$.effect.asks[*].change ? (exists(@.minReadingsForPace) || exists(@.farBehindShare) || exists(@.behindDays))'))
), "kept" AS (
	SELECT "hit"."id",
		jsonb_agg(jsonb_set("ask"."value", '{change}', ("ask"."value"->'change') - 'minReadingsForPace' - 'farBehindShare' - 'behindDays') ORDER BY "ask"."ordinality")
			FILTER (WHERE "hit"."change" = '{}'::jsonb OR ("ask"."value"->'change') - 'minReadingsForPace' - 'farBehindShare' - 'behindDays' <> '{}'::jsonb) AS "asks"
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
