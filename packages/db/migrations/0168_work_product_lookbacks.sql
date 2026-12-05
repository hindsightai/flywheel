CREATE TABLE "hindsight_os"."work_product_lookbacks" (
	"company_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"terminal_outcome" text NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"stages" jsonb NOT NULL,
	"lead_task_id" uuid,
	"disposition" text,
	"report_revision_id" uuid,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"retention_status" text DEFAULT 'none' NOT NULL,
	"retained_revision_id" uuid,
	"next_delivery_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_delivery_error" text,
	CONSTRAINT "work_product_lookbacks_company_id_work_product_id_pk" PRIMARY KEY("company_id","work_product_id"),
	CONSTRAINT "work_product_lookbacks_outcome" CHECK ("hindsight_os"."work_product_lookbacks"."terminal_outcome" in ('sent_out', 'closed', 'stopped')),
	CONSTRAINT "work_product_lookbacks_disposition" CHECK ("hindsight_os"."work_product_lookbacks"."disposition" in ('finding', 'no_finding')),
	CONSTRAINT "work_product_lookbacks_retention" CHECK ("hindsight_os"."work_product_lookbacks"."retention_status" in ('none', 'pending', 'delivered'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "lookbacks_enabled" boolean;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD CONSTRAINT "work_product_lookbacks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD CONSTRAINT "work_product_lookbacks_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD CONSTRAINT "work_product_lookbacks_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD CONSTRAINT "work_product_lookbacks_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD CONSTRAINT "work_product_lookbacks_lead_task_id_tasks_id_fk" FOREIGN KEY ("lead_task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD CONSTRAINT "work_product_lookbacks_report_revision_id_document_revisions_id_fk" FOREIGN KEY ("report_revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_lookbacks" ADD CONSTRAINT "work_product_lookbacks_retained_revision_id_document_revisions_id_fk" FOREIGN KEY ("retained_revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "work_product_lookbacks_lead_task_idx" ON "hindsight_os"."work_product_lookbacks" USING btree ("lead_task_id");--> statement-breakpoint
CREATE INDEX "work_product_lookbacks_dispatch_idx" ON "hindsight_os"."work_product_lookbacks" USING btree ("closed_at") WHERE "hindsight_os"."work_product_lookbacks"."lead_task_id" is null;--> statement-breakpoint
CREATE INDEX "work_product_lookbacks_delivery_idx" ON "hindsight_os"."work_product_lookbacks" USING btree ("next_delivery_at") WHERE "hindsight_os"."work_product_lookbacks"."retention_status" = 'pending';