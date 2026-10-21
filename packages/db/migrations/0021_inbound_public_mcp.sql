CREATE TABLE "hindsight_os"."public_mcp_clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"client_name" text DEFAULT '' NOT NULL,
	"redirect_uris" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_clients_client_id_unique" UNIQUE("client_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."public_mcp_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"resource" text DEFAULT '' NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"consent_shown" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."public_mcp_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"client_id" uuid NOT NULL,
	"redirect_uri" text NOT NULL,
	"resource" text DEFAULT '' NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"requested_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"code_challenge" text NOT NULL,
	"consent_nonce_hash" text NOT NULL,
	"decided_at" timestamp with time zone,
	"grant_id" uuid,
	"code_hash" text,
	"consumed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_requests_public_id_unique" UNIQUE("public_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."public_mcp_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "public_mcp_tokens_kind" CHECK ("hindsight_os"."public_mcp_tokens"."kind" in ('access', 'refresh'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_grants" ADD CONSTRAINT "public_mcp_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_grants" ADD CONSTRAINT "public_mcp_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_grants" ADD CONSTRAINT "public_mcp_grants_client_id_public_mcp_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "hindsight_os"."public_mcp_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_requests" ADD CONSTRAINT "public_mcp_requests_client_id_public_mcp_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "hindsight_os"."public_mcp_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_tokens" ADD CONSTRAINT "public_mcp_tokens_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_tokens" ADD CONSTRAINT "public_mcp_tokens_grant_id_public_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "hindsight_os"."public_mcp_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "public_mcp_clients_created_idx" ON "hindsight_os"."public_mcp_clients" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "public_mcp_grants_company_user_idx" ON "hindsight_os"."public_mcp_grants" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE INDEX "public_mcp_grants_client_idx" ON "hindsight_os"."public_mcp_grants" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "public_mcp_requests_code_hash_uq" ON "hindsight_os"."public_mcp_requests" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "public_mcp_requests_expiry_idx" ON "hindsight_os"."public_mcp_requests" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "public_mcp_tokens_grant_idx" ON "hindsight_os"."public_mcp_tokens" USING btree ("grant_id","kind");