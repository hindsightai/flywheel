CREATE TABLE "hindsight_os"."package_run_revisions" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"revision_id" uuid NOT NULL,
	"stage_key" text
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."package_submissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"target_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"input_digest" text NOT NULL,
	"job_id" text,
	"state" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."package_target_artifacts" (
	"target_id" text NOT NULL,
	"lock_digest" text NOT NULL,
	"state" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	"failure" text,
	"probe" text,
	CONSTRAINT "package_target_artifacts_target_id_lock_digest_pk" PRIMARY KEY("target_id","lock_digest")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_run_revisions" ADD CONSTRAINT "package_run_revisions_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_run_revisions" ADD CONSTRAINT "package_run_revisions_revision_id_package_installation_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "hindsight_os"."package_installation_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_submissions" ADD CONSTRAINT "package_submissions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "package_submission_operation_uq" ON "hindsight_os"."package_submissions" USING btree ("company_id","target_id","operation_id");