CREATE TABLE "hindsight_os"."web_tool_permissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid,
	"tool_name" text NOT NULL,
	"permission" text NOT NULL,
	"set_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "web_tool_permissions_tool_name" CHECK ("hindsight_os"."web_tool_permissions"."tool_name" in ('web_search', 'web_fetch')),
	CONSTRAINT "web_tool_permissions_permission" CHECK ("hindsight_os"."web_tool_permissions"."permission" in ('allow', 'off'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."web_tool_permissions" ADD CONSTRAINT "web_tool_permissions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."web_tool_permissions" ADD CONSTRAINT "web_tool_permissions_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "web_tool_permissions_scope_uq" ON "hindsight_os"."web_tool_permissions" USING btree ("company_id","tool_name",coalesce("business_function_id", '00000000-0000-0000-0000-000000000000'::uuid));