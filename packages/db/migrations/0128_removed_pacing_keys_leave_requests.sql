-- No code reads the settings "briefTimeoutMs", "maxTeamPages" and "learnedPromptChars". A request to change the pacing
-- that still waits for a person loses each of these keys, in its change and in each ask. An ask with no key left
-- goes, and the request then holds the agent and the reason of its last ask. A request with no key left is withdrawn.
-- An answered request stays as it is.
WITH "hit" AS (
	SELECT "id", "payload"->'effect' AS "effect", ("payload"#>'{effect,change}') - 'briefTimeoutMs' - 'maxTeamPages' - 'learnedPromptChars' AS "change"
	FROM "hindsight_os"."task_interactions"
	WHERE "kind" = 'approve' AND "status" IN ('pending', 'change_requested') AND "payload"->'effect'->>'kind' = 'change_pacing'
		AND ("payload"#>'{effect,change}' ?| array['briefTimeoutMs', 'maxTeamPages', 'learnedPromptChars']
			OR jsonb_path_exists("payload", '$.effect.asks[*].change ? (exists(@.briefTimeoutMs) || exists(@.maxTeamPages) || exists(@.learnedPromptChars))'))
), "kept" AS (
	SELECT "hit"."id",
		jsonb_agg(jsonb_set("ask"."value", '{change}', ("ask"."value"->'change') - 'briefTimeoutMs' - 'maxTeamPages' - 'learnedPromptChars') ORDER BY "ask"."ordinality")
			FILTER (WHERE "hit"."change" = '{}'::jsonb OR ("ask"."value"->'change') - 'briefTimeoutMs' - 'maxTeamPages' - 'learnedPromptChars' <> '{}'::jsonb) AS "asks"
	FROM "hit" CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof("hit"."effect"->'asks') = 'array' THEN "hit"."effect"->'asks' ELSE '[]'::jsonb END) WITH ORDINALITY AS "ask"
	GROUP BY "hit"."id"
)
UPDATE "hindsight_os"."task_interactions" AS "request"
SET "payload" = jsonb_set("request"."payload", '{effect}', "hit"."effect" || jsonb_build_object('change', "hit"."change") || CASE WHEN "kept"."asks" IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('asks', "kept"."asks", 'agentId', "kept"."asks"->-1->'agentId', 'reason', "kept"."asks"->-1->'reason') END),
	"status" = CASE WHEN "hit"."change" = '{}'::jsonb THEN 'withdrawn' ELSE "request"."status" END,
	"resolved_at" = CASE WHEN "hit"."change" = '{}'::jsonb THEN now() ELSE "request"."resolved_at" END,
	"updated_at" = now()
FROM "hit" LEFT JOIN "kept" ON "kept"."id" = "hit"."id"
WHERE "request"."id" = "hit"."id";--> statement-breakpoint
-- The catalog holds no skill "keeping-team-pages". Each installed copy goes, with its versions and its links to agents.
-- A task or a stage that used the copy keeps its row and loses the link. A copy that holds a version, a comment, a
-- star or a test input of a person stays, turned off. So does a copy with a line that a person rule changed.
DELETE FROM "hindsight_os"."skills" AS "skill"
WHERE "skill"."slug" = 'keeping-team-pages' AND "skill"."origin" = 'catalog'
	AND NOT EXISTS (SELECT 1 FROM "hindsight_os"."skill_versions" "v" WHERE "v"."skill_id" = "skill"."id" AND "v"."author_kind" = 'user')
	AND NOT EXISTS (SELECT 1 FROM "hindsight_os"."skill_comments" "c" WHERE "c"."skill_id" = "skill"."id" AND "c"."author_kind" = 'user')
	AND NOT EXISTS (SELECT 1 FROM "hindsight_os"."skill_stars" "s" WHERE "s"."skill_id" = "skill"."id")
	AND NOT EXISTS (SELECT 1 FROM "hindsight_os"."skill_test_inputs" "i" WHERE "i"."skill_id" = "skill"."id")
	AND NOT EXISTS (SELECT 1 FROM "hindsight_os"."skill_amendments" "a" WHERE "a"."skill_id" = "skill"."id");
