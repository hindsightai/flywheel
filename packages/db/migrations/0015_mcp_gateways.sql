CREATE TABLE "hindsight_os"."tool_mcp_gateway_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"gateway_id" uuid NOT NULL,
	"token_id" uuid NOT NULL,
	"client_name" text DEFAULT '' NOT NULL,
	"protocol_version" text DEFAULT '' NOT NULL,
	"session_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_mcp_gateway_sessions_session_hash_unique" UNIQUE("session_hash")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_mcp_gateway_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"gateway_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_mcp_gateway_tokens_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_mcp_gateways" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"public_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"agent_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_mcp_gateways_status" CHECK ("hindsight_os"."tool_mcp_gateways"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_mcp_gateway_sessions" ADD CONSTRAINT "tool_mcp_gateway_sessions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_mcp_gateway_sessions" ADD CONSTRAINT "tool_mcp_gateway_sessions_gateway_id_tool_mcp_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "hindsight_os"."tool_mcp_gateways"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_mcp_gateway_sessions" ADD CONSTRAINT "tool_mcp_gateway_sessions_token_id_tool_mcp_gateway_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "hindsight_os"."tool_mcp_gateway_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_mcp_gateway_tokens" ADD CONSTRAINT "tool_mcp_gateway_tokens_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_mcp_gateway_tokens" ADD CONSTRAINT "tool_mcp_gateway_tokens_gateway_id_tool_mcp_gateways_id_fk" FOREIGN KEY ("gateway_id") REFERENCES "hindsight_os"."tool_mcp_gateways"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_mcp_gateways" ADD CONSTRAINT "tool_mcp_gateways_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_mcp_gateways" ADD CONSTRAINT "tool_mcp_gateways_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tool_mcp_gateway_sessions_gateway_idx" ON "hindsight_os"."tool_mcp_gateway_sessions" USING btree ("company_id","gateway_id","created_at");--> statement-breakpoint
CREATE INDEX "tool_mcp_gateway_tokens_gateway_idx" ON "hindsight_os"."tool_mcp_gateway_tokens" USING btree ("company_id","gateway_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_mcp_gateways_public_id_uq" ON "hindsight_os"."tool_mcp_gateways" USING btree ("public_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_mcp_gateways_company_name_uq" ON "hindsight_os"."tool_mcp_gateways" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "tool_mcp_gateways_company_status_idx" ON "hindsight_os"."tool_mcp_gateways" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "tool_mcp_gateways_agent_idx" ON "hindsight_os"."tool_mcp_gateways" USING btree ("company_id","agent_id");