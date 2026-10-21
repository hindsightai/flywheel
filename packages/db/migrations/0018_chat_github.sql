ALTER TABLE "hindsight_os"."chat_deliveries" DROP CONSTRAINT "chat_deliveries_outcome_code";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" DROP CONSTRAINT "chat_endpoints_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" DROP CONSTRAINT "chat_external_principals_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ALTER COLUMN "bot_token_secret_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD COLUMN "app_private_key_secret_key" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD COLUMN "provider_app_id" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD COLUMN "repository_selection" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_outcome_code" CHECK ("hindsight_os"."chat_deliveries"."outcome_code" is null or "hindsight_os"."chat_deliveries"."outcome_code" in ('delivered', 'at_mention_required', 'unlinked_person_refused', 'direct_messages_refused', 'group_chats_refused', 'endpoint_not_active', 'author_is_a_bot', 'unsupported_event', 'foreign_installation'));--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_repository_selection" CHECK ("hindsight_os"."chat_endpoints"."repository_selection" is null or "hindsight_os"."chat_endpoints"."repository_selection" in ('all', 'selected'));--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_provider" CHECK ("hindsight_os"."chat_endpoints"."provider" in ('slack', 'github'));--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" ADD CONSTRAINT "chat_external_principals_provider" CHECK ("hindsight_os"."chat_external_principals"."provider" in ('slack', 'github'));