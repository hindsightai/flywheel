CREATE TYPE "flywheel"."stop_setting" AS ENUM('every_one', 'a_sample', 'never');--> statement-breakpoint
CREATE TABLE "flywheel"."stops" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"act_key" text NOT NULL,
	"act" text NOT NULL,
	"setting" "flywheel"."stop_setting" DEFAULT 'every_one' NOT NULL,
	"sample_one_in" integer DEFAULT 5 NOT NULL,
	"can_loosen_to" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"clean_in_a_row" integer DEFAULT 0 NOT NULL,
	"changes_asked" integer DEFAULT 0 NOT NULL,
	"last_offered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stops_sample_one_in_positive" CHECK ("flywheel"."stops"."sample_one_in" > 1)
);
--> statement-breakpoint
ALTER TABLE "flywheel"."stops" ADD CONSTRAINT "stops_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."stops" ADD CONSTRAINT "stops_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stops_function_act_uq" ON "flywheel"."stops" USING btree ("business_function_id","act_key");--> statement-breakpoint
CREATE INDEX "stops_company_idx" ON "flywheel"."stops" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_transitions" DROP COLUMN "requires_approval";