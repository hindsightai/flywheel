-- Work products: the thing a function makes or tracks carries the stage. A task points at 0 or 1 of them.
CREATE TABLE "hindsight_os"."work_product_activity" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"from_stage_id" uuid,
	"to_stage_id" uuid,
	"actor_kind" "hindsight_os"."actor_kind",
	"actor_id" uuid,
	"task_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_product_activity_kind" CHECK ("hindsight_os"."work_product_activity"."kind" in ('created', 'moved', 'sent_back', 'sent_out', 'closed', 'fields_changed')),
	CONSTRAINT "work_product_activity_actor_pair" CHECK (("hindsight_os"."work_product_activity"."actor_kind" IS NULL) = ("hindsight_os"."work_product_activity"."actor_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."work_products" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"title" text NOT NULL,
	"fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stage_id" uuid,
	"entered_stage_at" timestamp with time zone,
	"sent_out_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"source" text NOT NULL,
	"external_ref" text,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_by_id" uuid,
	"created_by_task_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_products_source" CHECK ("hindsight_os"."work_products"."source" in ('agent', 'person', 'routine', 'external')),
	CONSTRAINT "work_products_created_by_pair" CHECK (("hindsight_os"."work_products"."created_by_kind" IS NULL) = ("hindsight_os"."work_products"."created_by_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."artifacts" ADD COLUMN "work_product_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."deliverable_types" ADD COLUMN "pipeline_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD COLUMN "work_product_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "work_product_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_activity" ADD CONSTRAINT "work_product_activity_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_activity" ADD CONSTRAINT "work_product_activity_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_activity" ADD CONSTRAINT "work_product_activity_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_products" ADD CONSTRAINT "work_products_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_products" ADD CONSTRAINT "work_products_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_products" ADD CONSTRAINT "work_products_type_id_deliverable_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "hindsight_os"."deliverable_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_products" ADD CONSTRAINT "work_products_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "hindsight_os"."pipeline_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_products" ADD CONSTRAINT "work_products_created_by_task_id_tasks_id_fk" FOREIGN KEY ("created_by_task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_product_activity_product_created_idx" ON "hindsight_os"."work_product_activity" USING btree ("work_product_id","created_at");--> statement-breakpoint
CREATE INDEX "work_products_company_function_stage_idx" ON "hindsight_os"."work_products" USING btree ("company_id","business_function_id","stage_id");--> statement-breakpoint
CREATE INDEX "work_products_company_type_sent_out_idx" ON "hindsight_os"."work_products" USING btree ("company_id","type_id","sent_out_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "hindsight_os"."artifacts" ADD CONSTRAINT "artifacts_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."deliverable_types" ADD CONSTRAINT "deliverable_types_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "hindsight_os"."pipelines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD CONSTRAINT "facts_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_company_work_product_idx" ON "hindsight_os"."tasks" USING btree ("company_id","work_product_id");