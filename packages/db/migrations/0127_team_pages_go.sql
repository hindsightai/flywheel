-- contract: 0.1.2
-- A team keeps no page of its own, and the act "keep_page" goes with it. The 5 kinds of page that the server keeps stay.
-- Rows: each pending request for a team page is withdrawn. Each rule whose current row holds the act "keep_page" goes,
-- with its history. An older row of another rule that held the act keeps its text and loses the act. Each team page
-- goes. Each installed copy of the skill "keeping-team-pages" is turned off.
-- Schema: 5 columns of memory_pages that only a team page used, and 1 label of act_kind.
-- Hindsight keeps each team page and each mental model that it holds. No statement here reaches Hindsight.
UPDATE "hindsight_os"."task_interactions" SET "status" = 'withdrawn', "resolved_at" = now(), "updated_at" = now() WHERE "kind" = 'approve' AND "status" IN ('pending', 'change_requested') AND "payload"->'effect'->>'kind' = 'keep_page';--> statement-breakpoint
WITH RECURSIVE "chain" AS (
	SELECT "id", "replaces_rule_id" FROM "hindsight_os"."rules" WHERE "retired_at" IS NULL AND "act"::text = 'keep_page'
	UNION ALL
	SELECT "older"."id", "older"."replaces_rule_id" FROM "hindsight_os"."rules" "older" JOIN "chain" ON "older"."id" = "chain"."replaces_rule_id"
)
DELETE FROM "hindsight_os"."rules" WHERE "id" IN (SELECT "id" FROM "chain" WHERE "replaces_rule_id" IS NULL);--> statement-breakpoint
UPDATE "hindsight_os"."rules" SET "act" = NULL WHERE "act"::text = 'keep_page';--> statement-breakpoint
DELETE FROM "hindsight_os"."act_samples" WHERE "act"::text = 'keep_page';--> statement-breakpoint
UPDATE "hindsight_os"."skills" SET "enabled" = false WHERE "slug" = 'keeping-team-pages';--> statement-breakpoint
DELETE FROM "hindsight_os"."memory_pages" WHERE "kind" = 'team';--> statement-breakpoint
-- No code reads the settings "maxTeamPages" and "learnedPromptChars". A function or an organization that stored a value
-- for one loses the key. Each other setting stays as it is.
UPDATE "hindsight_os"."business_functions" SET "pacing" = "pacing" - 'maxTeamPages' - 'learnedPromptChars' WHERE "pacing" ?| array['maxTeamPages', 'learnedPromptChars'];--> statement-breakpoint
UPDATE "hindsight_os"."companies" SET "pacing" = "pacing" - 'maxTeamPages' - 'learnedPromptChars' WHERE "pacing" ?| array['maxTeamPages', 'learnedPromptChars'];--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_pages" DROP CONSTRAINT "memory_pages_created_by_pair";--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_pages" DROP CONSTRAINT "memory_pages_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."act_samples" ALTER COLUMN "act" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ALTER COLUMN "act" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "hindsight_os"."act_kind";--> statement-breakpoint
CREATE TYPE "hindsight_os"."act_kind" AS ENUM('send_out_deliverable', 'outside_tool_write', 'message_many', 'spend', 'delete_outside', 'account_change', 'accept_terms', 'new_kind_of_act', 'hire_agent', 'change_skill', 'accept_plan', 'cancel_task', 'change_testing', 'create_function', 'retire_agent', 'change_north_star', 'set_goal', 'decide_goal', 'change_pacing', 'schedule_work', 'decide_hypothesis');--> statement-breakpoint
ALTER TABLE "hindsight_os"."act_samples" ALTER COLUMN "act" SET DATA TYPE "hindsight_os"."act_kind" USING "act"::"hindsight_os"."act_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ALTER COLUMN "act" SET DATA TYPE "hindsight_os"."act_kind" USING "act"::"hindsight_os"."act_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_pages" DROP COLUMN "read_by";--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_pages" DROP COLUMN "created_by_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_pages" DROP COLUMN "created_by_id";--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_pages" DROP COLUMN "reason";--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_pages" DROP COLUMN "retired_at";--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_pages" ADD CONSTRAINT "memory_pages_kind" CHECK ("hindsight_os"."memory_pages"."kind" in ('north-star', 'tried', 'effects', 'hypothesis', 'goal'));
