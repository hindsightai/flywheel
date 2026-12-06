CREATE TABLE "hindsight_os"."result_check_measures" (
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"measure_id" uuid NOT NULL,
	"status" text,
	"reason" text,
	"fact_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_check_measures_task_id_measure_id_pk" PRIMARY KEY("task_id","measure_id"),
	CONSTRAINT "result_check_measures_outcome" CHECK (("hindsight_os"."result_check_measures"."status" is null and "hindsight_os"."result_check_measures"."fact_id" is null and "hindsight_os"."result_check_measures"."reason" is null) or ("hindsight_os"."result_check_measures"."status" = 'recorded' and "hindsight_os"."result_check_measures"."fact_id" is not null) or ("hindsight_os"."result_check_measures"."status" in ('source_unavailable','missed') and "hindsight_os"."result_check_measures"."reason" is not null and "hindsight_os"."result_check_measures"."fact_id" is null))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD COLUMN "source_subject_id" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD COLUMN "observation_key" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD COLUMN "effective_date" date;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD COLUMN "currency" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."kpis" ADD COLUMN "calculation" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."measures" ADD COLUMN "meaning" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."result_check_measures" ADD CONSTRAINT "result_check_measures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."result_check_measures" ADD CONSTRAINT "result_check_measures_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."result_check_measures" ADD CONSTRAINT "result_check_measures_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."result_check_measures" ADD CONSTRAINT "result_check_measures_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "hindsight_os"."measures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."result_check_measures" ADD CONSTRAINT "result_check_measures_fact_id_facts_id_fk" FOREIGN KEY ("fact_id") REFERENCES "hindsight_os"."facts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "result_check_measures_scope_idx" ON "hindsight_os"."result_check_measures" USING btree ("company_id","business_function_id","measure_id");--> statement-breakpoint
CREATE UNIQUE INDEX "facts_observation_revision_uq" ON "hindsight_os"."facts" USING btree ("company_id","measure_id","observation_key","revision");--> statement-breakpoint
CREATE INDEX "facts_measure_effective_date_idx" ON "hindsight_os"."facts" USING btree ("company_id","measure_id","effective_date");