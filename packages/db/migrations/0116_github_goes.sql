-- contract: 0.1.2
-- The server's GitHub code went on 2026-11-26. This file removes what only that code used.
-- Rows: each pending request for a merge, a close, a repository pick or a preview is withdrawn. A task that waits on a
-- pull request waits on nothing. A task, an agent or a run with 1 of the 3 coding codes loses the code. Each rule whose
-- current row holds 1 of the 4 GitHub acts goes, with its history. An older row of another rule that held 1 of the 4
-- acts keeps its text and loses the act. Each GitHub chat endpoint goes, with its connection and its 3 secrets.
-- The GitHub App stays installed on GitHub: a person removes it there.
-- Schema: the tables pull_requests, function_deliveries and repositories, 5 columns, and 4 labels of act_kind.
-- A stage that the server advanced stays as a stage with no flag. Its owner now finishes it with a done.
UPDATE "hindsight_os"."task_interactions" SET "status" = 'withdrawn', "resolved_at" = now(), "updated_at" = now() WHERE "kind" = 'approve' AND "status" IN ('pending', 'change_requested') AND ("payload"->'effect'->>'kind' IN ('merge_pull_request', 'close_pull_request', 'choose_repository') OR "payload" ? 'previewWorkProductId');--> statement-breakpoint
UPDATE "hindsight_os"."tasks" SET "waiting_on" = NULL, "waiting_since" = NULL WHERE "waiting_on" = 'The pull request on GitHub';--> statement-breakpoint
UPDATE "hindsight_os"."tasks" SET "blocked_reason_code" = NULL, "blocked_reason_params" = NULL, "blocked_since" = NULL WHERE "blocked_reason_code" IN ('coding_needs_local', 'coding_needs_work_product', 'coding_other_repository');--> statement-breakpoint
UPDATE "hindsight_os"."agents" SET "blocked_reason_code" = NULL, "blocked_reason_params" = NULL, "blocked_since" = NULL WHERE "blocked_reason_code" IN ('coding_needs_local', 'coding_needs_work_product', 'coding_other_repository');--> statement-breakpoint
UPDATE "hindsight_os"."runs" SET "failure_code" = 'configuration' WHERE "failure_code" IN ('coding_needs_local', 'coding_needs_work_product', 'coding_other_repository');--> statement-breakpoint
UPDATE "hindsight_os"."skills" SET "enabled" = false WHERE "slug" = 'changing-code-through-a-pull-request';--> statement-breakpoint
WITH RECURSIVE "chain" AS (
	SELECT "id", "replaces_rule_id" FROM "hindsight_os"."rules" WHERE "retired_at" IS NULL AND "act"::text IN ('approve_preview', 'merge_pull_request', 'close_pull_request', 'choose_repository')
	UNION ALL
	SELECT "older"."id", "older"."replaces_rule_id" FROM "hindsight_os"."rules" "older" JOIN "chain" ON "older"."id" = "chain"."replaces_rule_id"
)
DELETE FROM "hindsight_os"."rules" WHERE "id" IN (SELECT "id" FROM "chain" WHERE "replaces_rule_id" IS NULL);--> statement-breakpoint
UPDATE "hindsight_os"."rules" SET "act" = NULL WHERE "act"::text IN ('approve_preview', 'merge_pull_request', 'close_pull_request', 'choose_repository');--> statement-breakpoint
DELETE FROM "hindsight_os"."act_samples" WHERE "act"::text IN ('approve_preview', 'merge_pull_request', 'close_pull_request', 'choose_repository');--> statement-breakpoint
CREATE TEMPORARY TABLE "github_endpoints_gone" ON COMMIT DROP AS SELECT "company_id", "connection_id", "app_private_key_secret_key", "signing_secret_key", "client_secret_key" FROM "hindsight_os"."chat_endpoints" WHERE "provider" = 'github';--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" DROP CONSTRAINT "tasks_repository_id_repositories_id_fk";--> statement-breakpoint
DROP TABLE "hindsight_os"."function_deliveries";--> statement-breakpoint
DROP TABLE "hindsight_os"."pull_requests";--> statement-breakpoint
DROP TABLE "hindsight_os"."repositories";--> statement-breakpoint
DELETE FROM "hindsight_os"."chat_endpoints" WHERE "provider" = 'github';--> statement-breakpoint
DELETE FROM "hindsight_os"."chat_external_principals" WHERE "provider" = 'github';--> statement-breakpoint
DELETE FROM "hindsight_os"."tool_connections" WHERE "id" IN (SELECT "connection_id" FROM "github_endpoints_gone");--> statement-breakpoint
DELETE FROM "hindsight_os"."company_secrets" "secret" USING "github_endpoints_gone" "gone" WHERE "secret"."company_id" = "gone"."company_id" AND "secret"."key" IN ("gone"."app_private_key_secret_key", "gone"."signing_secret_key", "gone"."client_secret_key");--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_deliveries" DROP CONSTRAINT "chat_deliveries_outcome_code";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" DROP CONSTRAINT "chat_endpoints_repository_selection";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" DROP CONSTRAINT "chat_endpoints_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" DROP CONSTRAINT "chat_external_principals_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."act_samples" ALTER COLUMN "act" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ALTER COLUMN "act" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "hindsight_os"."act_kind";--> statement-breakpoint
CREATE TYPE "hindsight_os"."act_kind" AS ENUM('send_out_deliverable', 'outside_tool_write', 'message_many', 'spend', 'delete_outside', 'account_change', 'accept_terms', 'new_kind_of_act', 'hire_agent', 'change_skill', 'accept_plan', 'cancel_task', 'change_testing', 'create_function', 'retire_agent', 'change_north_star', 'set_goal', 'decide_goal', 'change_pacing', 'schedule_work', 'decide_hypothesis', 'keep_page');--> statement-breakpoint
ALTER TABLE "hindsight_os"."act_samples" ALTER COLUMN "act" SET DATA TYPE "hindsight_os"."act_kind" USING "act"::"hindsight_os"."act_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ALTER COLUMN "act" SET DATA TYPE "hindsight_os"."act_kind" USING "act"::"hindsight_os"."act_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" DROP COLUMN "app_private_key_secret_key";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" DROP COLUMN "provider_app_id";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" DROP COLUMN "repository_selection";--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_stages" DROP COLUMN "advanced_by_server";--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" DROP COLUMN "repository_id";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_outcome_code" CHECK ("hindsight_os"."chat_deliveries"."outcome_code" is null or "hindsight_os"."chat_deliveries"."outcome_code" in ('delivered', 'at_mention_required', 'unlinked_person_refused', 'direct_messages_refused', 'group_chats_refused', 'endpoint_not_active', 'author_is_a_bot', 'unsupported_event'));--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_provider" CHECK ("hindsight_os"."chat_endpoints"."provider" in ('slack', 'discord', 'telegram', 'teams', 'email'));--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" ADD CONSTRAINT "chat_external_principals_provider" CHECK ("hindsight_os"."chat_external_principals"."provider" in ('slack', 'discord', 'telegram', 'teams', 'email'));
