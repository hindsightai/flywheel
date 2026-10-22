CREATE TYPE "hindsight_os"."import_job_status" AS ENUM('previewed', 'applied', 'failed');--> statement-breakpoint
CREATE TABLE "hindsight_os"."company_exports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"bundle" jsonb NOT NULL,
	"counts" jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fidelity" jsonb NOT NULL,
	"bundle_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."company_import_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"target_company_id" uuid,
	"status" "hindsight_os"."import_job_status" DEFAULT 'previewed' NOT NULL,
	"request" jsonb NOT NULL,
	"preview" jsonb,
	"result" jsonb,
	"error" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_exports" ADD CONSTRAINT "company_exports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_exports" ADD CONSTRAINT "company_exports_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_import_jobs" ADD CONSTRAINT "company_import_jobs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_import_jobs" ADD CONSTRAINT "company_import_jobs_target_company_id_companies_id_fk" FOREIGN KEY ("target_company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_import_jobs" ADD CONSTRAINT "company_import_jobs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "company_exports_company_idx" ON "hindsight_os"."company_exports" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "company_import_jobs_company_idx" ON "hindsight_os"."company_import_jobs" USING btree ("company_id","created_at");