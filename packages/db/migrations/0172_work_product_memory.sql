CREATE TABLE "hindsight_os"."work_product_commissions" (
	"work_product_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."work_product_memory_banks" (
	"company_id" uuid NOT NULL,
	"bank_id" text NOT NULL,
	"provider_fingerprint" text NOT NULL,
	CONSTRAINT "work_product_memory_banks_company_id_bank_id_pk" PRIMARY KEY("company_id","bank_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."work_product_memory_cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"type_key" text NOT NULL,
	"bank_id" text NOT NULL,
	"title" text NOT NULL,
	"outcome" text,
	"summary" jsonb,
	"author_id" uuid,
	"nomination_reason" text,
	"approval_id" uuid,
	"source_revision_id" uuid,
	"source_date" timestamp with time zone,
	"source_fingerprint" text,
	"receipt_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"canonical_url" text,
	"desired_operation" text NOT NULL,
	"desired_revision" integer NOT NULL,
	"acknowledged_revision" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"delivered_at" timestamp with time zone,
	"next_delivery_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_delivery_error" text
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."deliverable_types" ADD COLUMN "work_memory_policy" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_commissions" ADD CONSTRAINT "work_product_commissions_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_commissions" ADD CONSTRAINT "work_product_commissions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_commissions" ADD CONSTRAINT "work_product_commissions_approval_id_task_interactions_id_fk" FOREIGN KEY ("approval_id") REFERENCES "hindsight_os"."task_interactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_memory_banks" ADD CONSTRAINT "work_product_memory_banks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_memory_cases" ADD CONSTRAINT "work_product_memory_cases_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "work_product_commissions_approval_uq" ON "hindsight_os"."work_product_commissions" USING btree ("approval_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_product_memory_destination_uq" ON "hindsight_os"."work_product_memory_cases" USING btree ("work_product_id","bank_id");--> statement-breakpoint
CREATE INDEX "work_product_memory_due_idx" ON "hindsight_os"."work_product_memory_cases" USING btree ("next_delivery_at") WHERE "hindsight_os"."work_product_memory_cases"."desired_revision" > "hindsight_os"."work_product_memory_cases"."acknowledged_revision";--> statement-breakpoint
CREATE INDEX "work_product_memory_audit_idx" ON "hindsight_os"."work_product_memory_cases" USING btree ("next_delivery_at","id");--> statement-breakpoint
CREATE INDEX "work_product_memory_scope_idx" ON "hindsight_os"."work_product_memory_cases" USING btree ("company_id","team_id","business_function_id");