CREATE TABLE "hindsight_os"."work_product_lookback_history" (
	"generation" integer DEFAULT 1 NOT NULL,
	"evidence_key" text,
	"company_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"terminal_outcome" text NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"stages" jsonb NOT NULL,
	"lead_task_id" uuid,
	"next_dispatch_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_dispatch_error" text,
	"retired_reason" text,
	"disposition" text,
	"account_revision_id" uuid,
	"report_revision_id" uuid,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"retention_status" text DEFAULT 'none' NOT NULL,
	"retained_revision_id" uuid,
	"next_delivery_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_delivery_error" text,
	CONSTRAINT "work_product_lookback_history_company_id_work_product_id_generation_pk" PRIMARY KEY("company_id","work_product_id","generation")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD COLUMN "generation" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD COLUMN "evidence_key" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookback_history" ADD CONSTRAINT "work_product_lookback_history_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookback_history" ADD CONSTRAINT "work_product_lookback_history_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookback_history" ADD CONSTRAINT "work_product_lookback_history_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookback_history" ADD CONSTRAINT "work_product_lookback_history_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookback_history" ADD CONSTRAINT "work_product_lookback_history_lead_task_id_tasks_id_fk" FOREIGN KEY ("lead_task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookback_history" ADD CONSTRAINT "work_product_lookback_history_account_revision_id_document_revisions_id_fk" FOREIGN KEY ("account_revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookback_history" ADD CONSTRAINT "work_product_lookback_history_report_revision_id_document_revisions_id_fk" FOREIGN KEY ("report_revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookback_history" ADD CONSTRAINT "work_product_lookback_history_retained_revision_id_document_revisions_id_fk" FOREIGN KEY ("retained_revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lookback_history_task_idx" ON "hindsight_os"."work_product_lookback_history" USING btree ("lead_task_id");--> statement-breakpoint
CREATE VIEW "hindsight_os"."all_work_product_lookbacks" AS ((select "generation", "evidence_key", "company_id", "work_product_id", "team_id", "business_function_id", "terminal_outcome", "closed_at", "stages", "lead_task_id", "next_dispatch_at", "last_dispatch_error", "retired_reason", "disposition", "account_revision_id", "report_revision_id", "findings", "retention_status", "retained_revision_id", "next_delivery_at", "last_delivery_error" from "hindsight_os"."work_product_lookbacks") union all (select "generation", "evidence_key", "company_id", "work_product_id", "team_id", "business_function_id", "terminal_outcome", "closed_at", "stages", "lead_task_id", "next_dispatch_at", "last_dispatch_error", "retired_reason", "disposition", "account_revision_id", "report_revision_id", "findings", "retention_status", "retained_revision_id", "next_delivery_at", "last_delivery_error" from "hindsight_os"."work_product_lookback_history"));