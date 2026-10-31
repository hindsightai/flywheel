CREATE TYPE "hindsight_os"."act_kind" AS ENUM('send_out_deliverable', 'outside_tool_write', 'message_many', 'spend', 'delete_outside', 'account_change', 'accept_terms', 'new_kind_of_act', 'hire_agent');--> statement-breakpoint
CREATE TYPE "hindsight_os"."rule_source" AS ENUM('entry', 'guardrail', 'person', 'proposed');--> statement-breakpoint
CREATE TYPE "hindsight_os"."rule_status" AS ENUM('active', 'proposed', 'dropped');--> statement-breakpoint
CREATE TABLE "hindsight_os"."rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid,
	"text" text NOT NULL,
	"act" "hindsight_os"."act_kind",
	"setting" jsonb,
	"source" "hindsight_os"."rule_source" NOT NULL,
	"status" "hindsight_os"."rule_status" NOT NULL,
	"clean_in_a_row" integer DEFAULT 0 NOT NULL,
	"changes_asked" integer DEFAULT 0 NOT NULL,
	"last_offered_at" timestamp with time zone,
	"replaces_rule_id" uuid,
	"retired_at" timestamp with time zone,
	"created_by_kind" "hindsight_os"."actor_kind" NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD CONSTRAINT "rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD CONSTRAINT "rules_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD CONSTRAINT "rules_replaces_rule_id_rules_id_fk" FOREIGN KEY ("replaces_rule_id") REFERENCES "hindsight_os"."rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rules_company_function_idx" ON "hindsight_os"."rules" USING btree ("company_id","business_function_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rules_replaces_uq" ON "hindsight_os"."rules" USING btree ("replaces_rule_id");