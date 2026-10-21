CREATE TABLE "hindsight_os"."connector_app_snapshots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"credential_key" text NOT NULL,
	"toolkit" text NOT NULL,
	"status" text NOT NULL,
	"accounts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error_at" timestamp with time zone,
	CONSTRAINT "connector_app_snapshots_status" CHECK ("hindsight_os"."connector_app_snapshots"."status" in ('connected', 'not_connected'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."connector_app_syncs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"credential_key" text NOT NULL,
	"lease_id" uuid NOT NULL,
	"status" text NOT NULL,
	"checked" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"last_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_app_syncs_status" CHECK ("hindsight_os"."connector_app_syncs"."status" in ('syncing', 'ready', 'error', 'unsupported'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_app_snapshots" ADD CONSTRAINT "connector_app_snapshots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_app_snapshots" ADD CONSTRAINT "connector_app_snapshots_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_app_snapshots" ADD CONSTRAINT "connector_app_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_app_syncs" ADD CONSTRAINT "connector_app_syncs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_app_syncs" ADD CONSTRAINT "connector_app_syncs_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_app_syncs" ADD CONSTRAINT "connector_app_syncs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "connector_app_snapshots_owner_toolkit_uq" ON "hindsight_os"."connector_app_snapshots" USING btree ("company_id","connection_id","user_id","toolkit");--> statement-breakpoint
CREATE INDEX "connector_app_snapshots_company_status_idx" ON "hindsight_os"."connector_app_snapshots" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "connector_app_syncs_owner_credential_uq" ON "hindsight_os"."connector_app_syncs" USING btree ("company_id","connection_id","user_id","credential_key");