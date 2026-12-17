CREATE TYPE "flywheel"."kpi_combine" AS ENUM('latest', 'sum', 'average', 'ratio');--> statement-breakpoint
CREATE TYPE "flywheel"."measure_unit" AS ENUM('count', 'percent', 'money_cents', 'seconds');--> statement-breakpoint
CREATE TYPE "flywheel"."report_source" AS ENUM('connector', 'count', 'agent', 'browser');--> statement-breakpoint
CREATE TABLE "flywheel"."facts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"measure_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"case_id" uuid,
	"value" numeric(30, 6) NOT NULL,
	"dimensions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sample_size" integer,
	"source" "flywheel"."report_source" NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	"recorded_by_kind" "flywheel"."actor_kind",
	"recorded_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "facts_recorded_by_pair" CHECK (("flywheel"."facts"."recorded_by_kind" IS NULL) = ("flywheel"."facts"."recorded_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."kpis" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"measure_id" uuid NOT NULL,
	"window_days" integer DEFAULT 7 NOT NULL,
	"combine" "flywheel"."kpi_combine" DEFAULT 'latest' NOT NULL,
	"ratio_denominator_measure_id" uuid,
	"depends_on" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"target" numeric(30, 6),
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kpis_ratio_needs_denominator" CHECK ("flywheel"."kpis"."combine" <> 'ratio' or "flywheel"."kpis"."ratio_denominator_measure_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "flywheel"."measures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"unit" "flywheel"."measure_unit" DEFAULT 'count' NOT NULL,
	"source" "flywheel"."report_source" NOT NULL,
	"from_name" text DEFAULT '' NOT NULL,
	"read_at_clock" text,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD CONSTRAINT "facts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD CONSTRAINT "facts_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "flywheel"."measures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD CONSTRAINT "facts_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."facts" ADD CONSTRAINT "facts_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "flywheel"."cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."kpis" ADD CONSTRAINT "kpis_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."kpis" ADD CONSTRAINT "kpis_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."kpis" ADD CONSTRAINT "kpis_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "flywheel"."measures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."kpis" ADD CONSTRAINT "kpis_ratio_denominator_measure_id_measures_id_fk" FOREIGN KEY ("ratio_denominator_measure_id") REFERENCES "flywheel"."measures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."measures" ADD CONSTRAINT "measures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."measures" ADD CONSTRAINT "measures_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "facts_measure_read_at_idx" ON "flywheel"."facts" USING btree ("measure_id","read_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "facts_function_read_at_idx" ON "flywheel"."facts" USING btree ("business_function_id","read_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "kpis_function_key_uq" ON "flywheel"."kpis" USING btree ("business_function_id","key");--> statement-breakpoint
CREATE INDEX "kpis_company_idx" ON "flywheel"."kpis" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "measures_function_key_uq" ON "flywheel"."measures" USING btree ("business_function_id","key");--> statement-breakpoint
CREATE INDEX "measures_company_idx" ON "flywheel"."measures" USING btree ("company_id");