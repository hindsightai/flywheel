-- contract: 0.1.2
-- The wake reason "look_back" goes. A look-back that still waits is refused, so no run starts for it.
-- A wake and a run with the reason read as "assigned". A task opened with it has no reason.
ALTER TABLE "hindsight_os"."agent_wakeup_requests" ALTER COLUMN "reason" SET DATA TYPE text;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."runs" ALTER COLUMN "invocation_source" SET DATA TYPE text;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ALTER COLUMN "opened_with" SET DATA TYPE text;
--> statement-breakpoint
UPDATE "hindsight_os"."agent_wakeup_requests"
SET "status" = 'refused', "refused_code" = 'task_closed', "resolved_at" = now(), "idempotency_key" = "idempotency_key" || '#refused:' || "id"
WHERE "reason" = 'look_back' AND "status" IN ('pending', 'deferred');
--> statement-breakpoint
UPDATE "hindsight_os"."agent_wakeup_requests" SET "reason" = 'assigned' WHERE "reason" = 'look_back';
--> statement-breakpoint
UPDATE "hindsight_os"."runs" SET "invocation_source" = 'assigned' WHERE "invocation_source" = 'look_back';
--> statement-breakpoint
UPDATE "hindsight_os"."tasks" SET "opened_with" = NULL WHERE "opened_with" = 'look_back';
--> statement-breakpoint
DROP TYPE "hindsight_os"."wake_reason";
--> statement-breakpoint
CREATE TYPE "hindsight_os"."wake_reason" AS ENUM('assigned', 'reassigned', 'commented', 'mentioned', 'children_completed', 'continuation', 'dependency_cleared', 'reopened', 'cancelled', 'approval_approved', 'checked_out', 'scheduled', 'timer', 'manual', 'retry', 'recovery', 'question_answered', 'supervision', 'task_closed_by_other', 'scheduled_start', 'plan_ahead', 'goal_ended', 'strategy_review', 'setup_change');
--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_wakeup_requests" ALTER COLUMN "reason" SET DATA TYPE "hindsight_os"."wake_reason" USING "reason"::"hindsight_os"."wake_reason";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."runs" ALTER COLUMN "invocation_source" SET DATA TYPE "hindsight_os"."wake_reason" USING "invocation_source"::"hindsight_os"."wake_reason";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ALTER COLUMN "opened_with" SET DATA TYPE "hindsight_os"."wake_reason" USING "opened_with"::"hindsight_os"."wake_reason";
--> statement-breakpoint
-- No look-back exists, so a hypothesis keeps no link of the kind "look-back". Each such link goes from the evidence.
UPDATE "hindsight_os"."hypotheses" AS "h"
SET "evidence" = COALESCE((SELECT jsonb_agg("link"."value" ORDER BY "link"."ordinality") FROM jsonb_array_elements("h"."evidence") WITH ORDINALITY AS "link" WHERE "link"."value"->>'kind' <> 'look-back'), '[]'::jsonb)
WHERE "h"."evidence" @> '[{"kind": "look-back"}]'::jsonb;
--> statement-breakpoint
-- A request to decide a hypothesis loses each link of the kind "look-back", in its decision and in each ask.
UPDATE "hindsight_os"."task_interactions" AS "request"
SET "payload" = jsonb_set(
		jsonb_set("request"."payload", '{effect,change,evidence}', COALESCE((SELECT jsonb_agg("link"."value" ORDER BY "link"."ordinality") FROM jsonb_array_elements("request"."payload"#>'{effect,change,evidence}') WITH ORDINALITY AS "link" WHERE "link"."value"->>'kind' <> 'look-back'), '[]'::jsonb)),
		'{effect,asks}',
		COALESCE((
			SELECT jsonb_agg(jsonb_set("ask"."value", '{change,evidence}', COALESCE((SELECT jsonb_agg("link"."value" ORDER BY "link"."ordinality") FROM jsonb_array_elements("ask"."value"#>'{change,evidence}') WITH ORDINALITY AS "link" WHERE "link"."value"->>'kind' <> 'look-back'), '[]'::jsonb)) ORDER BY "ask"."ordinality")
			FROM jsonb_array_elements("request"."payload"#>'{effect,asks}') WITH ORDINALITY AS "ask"
		), '[]'::jsonb)),
	"updated_at" = now()
WHERE "request"."payload"->'effect'->>'kind' = 'decide_hypothesis'
	AND jsonb_typeof("request"."payload"#>'{effect,change,evidence}') = 'array'
	AND jsonb_typeof("request"."payload"#>'{effect,asks}') = 'array'
	AND jsonb_path_exists("request"."payload", '$.effect.**.evidence[*] ? (@.kind == "look-back")');
--> statement-breakpoint
-- No agent has the tools "record_lookback" and "recall". A routine that asks for one of them loses that sentence.
UPDATE "hindsight_os"."routines"
SET "instructions" = replace(replace("instructions", ' Record a look-back on each one with record_lookback.', ''), ' Search the team''s memory with recall.', '')
WHERE "instructions" LIKE '% Record a look-back on each one with record_lookback.%' OR "instructions" LIKE '% Search the team''s memory with recall.%';
