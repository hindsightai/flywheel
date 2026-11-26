-- contract: 0.1.2
DELETE FROM "hindsight_os"."rules" WHERE "act"::text IN ('approve_preview', 'merge_pull_request', 'close_pull_request', 'choose_repository');--> statement-breakpoint
DELETE FROM "hindsight_os"."act_samples" WHERE "act"::text IN ('approve_preview', 'merge_pull_request', 'close_pull_request', 'choose_repository');--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_deliveries" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."repositories" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" DROP CONSTRAINT "tasks_repository_id_repositories_id_fk";--> statement-breakpoint
DROP TABLE "hindsight_os"."function_deliveries" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."pull_requests" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."repositories" CASCADE;--> statement-breakpoint
DELETE FROM "hindsight_os"."chat_endpoints" WHERE "provider" = 'github';--> statement-breakpoint
DELETE FROM "hindsight_os"."chat_external_principals" WHERE "provider" = 'github';--> statement-breakpoint
DELETE FROM "hindsight_os"."chat_deliveries" WHERE "outcome_code" = 'foreign_installation';--> statement-breakpoint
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
