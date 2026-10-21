ALTER TABLE "hindsight_os"."chat_endpoints" DROP CONSTRAINT "chat_endpoints_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" DROP CONSTRAINT "chat_external_principals_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ALTER COLUMN "client_secret_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_conversations" ADD COLUMN "routing_token" text;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_conversations_routing_token_uq" ON "hindsight_os"."chat_conversations" USING btree ("endpoint_id","routing_token");--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_provider" CHECK ("hindsight_os"."chat_endpoints"."provider" in ('slack', 'email'));--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" ADD CONSTRAINT "chat_external_principals_provider" CHECK ("hindsight_os"."chat_external_principals"."provider" in ('slack', 'email'));