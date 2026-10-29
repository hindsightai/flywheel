CREATE TYPE "hindsight_os"."kpi_combine" AS ENUM('latest', 'sum', 'average', 'ratio');--> statement-breakpoint
CREATE TYPE "hindsight_os"."measure_unit" AS ENUM('count', 'percent', 'money_cents', 'seconds');--> statement-breakpoint
CREATE TYPE "hindsight_os"."report_source" AS ENUM('connector', 'count', 'agent', 'browser');--> statement-breakpoint
CREATE TABLE "hindsight_os"."facts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"measure_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"case_id" uuid,
	"value" numeric(30, 6) NOT NULL,
	"dimensions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sample_size" integer,
	"source" "hindsight_os"."report_source" NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	"recorded_by_kind" "hindsight_os"."actor_kind",
	"recorded_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "facts_recorded_by_pair" CHECK (("hindsight_os"."facts"."recorded_by_kind" IS NULL) = ("hindsight_os"."facts"."recorded_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."kpis" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"measure_id" uuid NOT NULL,
	"window_days" integer DEFAULT 7 NOT NULL,
	"combine" "hindsight_os"."kpi_combine" DEFAULT 'latest' NOT NULL,
	"ratio_denominator_measure_id" uuid,
	"depends_on" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"target" numeric(30, 6),
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kpis_ratio_needs_denominator" CHECK ("hindsight_os"."kpis"."combine" <> 'ratio' or "hindsight_os"."kpis"."ratio_denominator_measure_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."measures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"unit" "hindsight_os"."measure_unit" DEFAULT 'count' NOT NULL,
	"source" "hindsight_os"."report_source" NOT NULL,
	"from_name" text DEFAULT '' NOT NULL,
	"read_at_clock" text,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD CONSTRAINT "facts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD CONSTRAINT "facts_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "hindsight_os"."measures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD CONSTRAINT "facts_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."facts" ADD CONSTRAINT "facts_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "hindsight_os"."cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."kpis" ADD CONSTRAINT "kpis_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."kpis" ADD CONSTRAINT "kpis_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."kpis" ADD CONSTRAINT "kpis_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "hindsight_os"."measures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."kpis" ADD CONSTRAINT "kpis_ratio_denominator_measure_id_measures_id_fk" FOREIGN KEY ("ratio_denominator_measure_id") REFERENCES "hindsight_os"."measures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."measures" ADD CONSTRAINT "measures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."measures" ADD CONSTRAINT "measures_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "facts_measure_read_at_idx" ON "hindsight_os"."facts" USING btree ("measure_id","read_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "facts_function_read_at_idx" ON "hindsight_os"."facts" USING btree ("business_function_id","read_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "kpis_function_key_uq" ON "hindsight_os"."kpis" USING btree ("business_function_id","key");--> statement-breakpoint
CREATE INDEX "kpis_company_idx" ON "hindsight_os"."kpis" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "measures_function_key_uq" ON "hindsight_os"."measures" USING btree ("business_function_id","key");--> statement-breakpoint
CREATE INDEX "measures_company_idx" ON "hindsight_os"."measures" USING btree ("company_id");