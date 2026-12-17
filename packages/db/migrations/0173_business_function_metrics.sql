-- Existing agents omit observation_key and revision. Their rows stay outside the
-- identity index and keep the exact work-product/task uniqueness rules from 0045.
-- Revision rows may share the observed instant. The transaction reinstates both
-- original indexes for revision 1 before it releases the table lock.
CREATE TABLE "flywheel"."result_check_measures" (
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"measure_id" uuid NOT NULL,
	"status" text,
	"reason" text,
	"fact_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_check_measures_task_id_measure_id_pk" PRIMARY KEY("task_id","measure_id"),
	CONSTRAINT "result_check_measures_outcome" CHECK (coalesce(("flywheel"."result_check_measures"."status" is null and "flywheel"."result_check_measures"."fact_id" is null and "flywheel"."result_check_measures"."reason" is null) or ("flywheel"."result_check_measures"."status" = 'recorded' and "flywheel"."result_check_measures"."fact_id" is not null) or ("flywheel"."result_check_measures"."status" in ('source_unavailable','missed') and "flywheel"."result_check_measures"."reason" is not null and "flywheel"."result_check_measures"."fact_id" is null), false))
);
--> statement-breakpoint
DROP INDEX "flywheel"."facts_work_product_measure_read_at_unique";--> statement-breakpoint
DROP INDEX "flywheel"."facts_task_measure_read_at_unique";--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD COLUMN "source_subject_id" text;--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD COLUMN "observation_key" text;--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD COLUMN "effective_date" date;--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD COLUMN "currency" text;--> statement-breakpoint
ALTER TABLE "flywheel"."goals" ADD COLUMN "metric_kpi_id" uuid CONSTRAINT "goals_metric_kpi_id_kpis_id_fk" REFERENCES "flywheel"."kpis"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."kpis" ADD COLUMN "calculation" jsonb;--> statement-breakpoint
ALTER TABLE "flywheel"."measures" ADD COLUMN "meaning" jsonb;--> statement-breakpoint
ALTER TABLE "flywheel"."result_check_measures" ADD CONSTRAINT "result_check_measures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."result_check_measures" ADD CONSTRAINT "result_check_measures_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."result_check_measures" ADD CONSTRAINT "result_check_measures_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."result_check_measures" ADD CONSTRAINT "result_check_measures_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "flywheel"."measures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."result_check_measures" ADD CONSTRAINT "result_check_measures_fact_id_facts_id_fk" FOREIGN KEY ("fact_id") REFERENCES "flywheel"."facts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "result_check_measures_scope_idx" ON "flywheel"."result_check_measures" USING btree ("company_id","business_function_id","measure_id");--> statement-breakpoint
CREATE UNIQUE INDEX "facts_observation_revision_uq" ON "flywheel"."facts" USING btree ("company_id","measure_id","observation_key","revision") WHERE "flywheel"."facts"."observation_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "facts_measure_effective_date_idx" ON "flywheel"."facts" USING btree ("company_id","measure_id","effective_date");--> statement-breakpoint
CREATE UNIQUE INDEX "facts_work_product_measure_read_at_unique" ON "flywheel"."facts" USING btree ("work_product_id","measure_id","read_at") WHERE "flywheel"."facts"."work_product_id" IS NOT NULL AND "flywheel"."facts"."revision" = 1;--> statement-breakpoint
CREATE UNIQUE INDEX "facts_task_measure_read_at_unique" ON "flywheel"."facts" USING btree ("task_id","measure_id","read_at") WHERE "flywheel"."facts"."task_id" IS NOT NULL AND "flywheel"."facts"."work_product_id" IS NULL AND "flywheel"."facts"."revision" = 1;