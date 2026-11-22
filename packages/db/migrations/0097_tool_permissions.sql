CREATE TYPE "hindsight_os"."tool_permission" AS ENUM('allow', 'ask', 'off');--> statement-breakpoint
CREATE TABLE "hindsight_os"."tool_permissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid,
	"connection_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"permission" "hindsight_os"."tool_permission" NOT NULL,
	"set_by_kind" text NOT NULL,
	"set_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_permissions_set_by_kind" CHECK ("hindsight_os"."tool_permissions"."set_by_kind" in ('person', 'migration'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_catalog_entries" ADD COLUMN "annotations" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_permissions" ADD CONSTRAINT "tool_permissions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_permissions" ADD CONSTRAINT "tool_permissions_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tool_permissions" ADD CONSTRAINT "tool_permissions_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tool_permissions_scope_uq" ON "hindsight_os"."tool_permissions" USING btree ("company_id","connection_id","tool_name",coalesce("business_function_id", '00000000-0000-0000-0000-000000000000'::uuid));--> statement-breakpoint
CREATE INDEX "tool_permissions_company_idx" ON "hindsight_os"."tool_permissions" USING btree ("company_id");