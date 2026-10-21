CREATE TABLE "hindsight_os"."aggregator_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"secret_key" text NOT NULL,
	"status" text DEFAULT 'not_connected' NOT NULL,
	"account_label" text,
	"catalog_count" integer,
	"message_code" text DEFAULT 'not_connected' NOT NULL,
	"message_params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "aggregator_accounts_provider" CHECK ("hindsight_os"."aggregator_accounts"."provider" in ('composio', 'arcade')),
	CONSTRAINT "aggregator_accounts_status" CHECK ("hindsight_os"."aggregator_accounts"."status" in ('not_connected', 'connected', 'unreachable', 'rejected')),
	CONSTRAINT "aggregator_accounts_message_code" CHECK ("hindsight_os"."aggregator_accounts"."message_code" in ('not_connected', 'connected', 'key_rejected', 'provider_error', 'unreachable'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."aggregator_accounts" ADD CONSTRAINT "aggregator_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "aggregator_accounts_company_provider_uq" ON "hindsight_os"."aggregator_accounts" USING btree ("company_id","provider");