CREATE TABLE "hindsight_os"."connector_agent_off" (
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"identity" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_agent_off_connection_id_identity_agent_id_pk" PRIMARY KEY("connection_id","identity","agent_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."connector_scope_teams" (
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"identity" text NOT NULL,
	"team_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_scope_teams_connection_id_identity_team_id_pk" PRIMARY KEY("connection_id","identity","team_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."connector_scopes" (
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"identity" text NOT NULL,
	"scope" text DEFAULT 'organization' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_scopes_connection_id_identity_pk" PRIMARY KEY("connection_id","identity"),
	CONSTRAINT "connector_scopes_scope" CHECK ("hindsight_os"."connector_scopes"."scope" in ('organization', 'teams'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."pending_connects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"identity" text NOT NULL,
	"return_path" text NOT NULL,
	"user_id" uuid NOT NULL,
	"oauth_state" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pending_connects_provider" CHECK ("hindsight_os"."pending_connects"."provider" in ('composio', 'arcade')),
	CONSTRAINT "pending_connects_return_path" CHECK ("hindsight_os"."pending_connects"."return_path" ~ '^/[^/]')
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."access_requests" ADD COLUMN "identity" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."access_requests" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_agent_off" ADD CONSTRAINT "connector_agent_off_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_agent_off" ADD CONSTRAINT "connector_agent_off_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_agent_off" ADD CONSTRAINT "connector_agent_off_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_scope_teams" ADD CONSTRAINT "connector_scope_teams_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_scope_teams" ADD CONSTRAINT "connector_scope_teams_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_scope_teams" ADD CONSTRAINT "connector_scope_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_scopes" ADD CONSTRAINT "connector_scopes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."connector_scopes" ADD CONSTRAINT "connector_scopes_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pending_connects" ADD CONSTRAINT "pending_connects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pending_connects" ADD CONSTRAINT "pending_connects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connector_agent_off_company_idx" ON "hindsight_os"."connector_agent_off" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "connector_scope_teams_company_idx" ON "hindsight_os"."connector_scope_teams" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "connector_scopes_company_idx" ON "hindsight_os"."connector_scopes" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pending_connects_oauth_state_uq" ON "hindsight_os"."pending_connects" USING btree ("oauth_state");