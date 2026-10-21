ALTER TABLE "hindsight_os"."aggregator_accounts" ADD COLUMN "auth_kind" text DEFAULT 'api_key' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."aggregator_accounts" ADD COLUMN "oauth_state" text;--> statement-breakpoint
CREATE UNIQUE INDEX "aggregator_accounts_oauth_state_uq" ON "hindsight_os"."aggregator_accounts" USING btree ("oauth_state");--> statement-breakpoint
ALTER TABLE "hindsight_os"."aggregator_accounts" ADD CONSTRAINT "aggregator_accounts_auth_kind" CHECK ("hindsight_os"."aggregator_accounts"."auth_kind" in ('api_key', 'oauth'));