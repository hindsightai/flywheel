CREATE TABLE "hindsight_os"."browser_identities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"name" text NOT NULL,
	"origins" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"check_url" text NOT NULL,
	"device" jsonb NOT NULL,
	"has_proxy" boolean DEFAULT false NOT NULL,
	"has_state" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'unknown' NOT NULL,
	"status_detail" text,
	"last_checked_at" timestamp with time zone,
	"last_saved_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "browser_identities_status" CHECK ("hindsight_os"."browser_identities"."status" in ('unknown', 'signed_in', 'needs_sign_in'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ALTER COLUMN "agent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD COLUMN "identity_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_identities" ADD CONSTRAINT "browser_identities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_identities" ADD CONSTRAINT "browser_identities_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "browser_identities_connection_idx" ON "hindsight_os"."browser_identities" USING btree ("company_id","connection_id");--> statement-breakpoint
ALTER TABLE "hindsight_os"."browser_sessions" ADD CONSTRAINT "browser_sessions_identity_id_browser_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "hindsight_os"."browser_identities"("id") ON DELETE set null ON UPDATE no action;