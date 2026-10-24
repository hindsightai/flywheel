CREATE TYPE "hindsight_os"."access_request_status" AS ENUM('pending', 'connected', 'declined');--> statement-breakpoint
CREATE TYPE "hindsight_os"."assumption_status" AS ENUM('open', 'confirmed', 'refuted');--> statement-breakpoint
CREATE TYPE "hindsight_os"."basis_kind" AS ENUM('finding', 'assumption', 'boss');--> statement-breakpoint
CREATE TYPE "hindsight_os"."key_result_kind" AS ENUM('gate', 'leading', 'lagging', 'outcome');--> statement-breakpoint
CREATE TYPE "hindsight_os"."measurement_kind" AS ENUM('platform', 'agent_report', 'boss');--> statement-breakpoint
ALTER TYPE "hindsight_os"."orientation_stage" ADD VALUE 'research' BEFORE 'okr';--> statement-breakpoint
CREATE TABLE "hindsight_os"."access_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"account" text NOT NULL,
	"purpose" text NOT NULL,
	"origins" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"requested_by_kind" "hindsight_os"."actor_kind",
	"requested_by_id" uuid,
	"status" "hindsight_os"."access_request_status" DEFAULT 'pending' NOT NULL,
	"connection_id" uuid,
	"decided_by_kind" "hindsight_os"."actor_kind",
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_requests_requester_pair" CHECK (("hindsight_os"."access_requests"."requested_by_kind" IS NULL) = ("hindsight_os"."access_requests"."requested_by_id" IS NULL)),
	CONSTRAINT "access_requests_decider_pair" CHECK (("hindsight_os"."access_requests"."decided_by_kind" IS NULL) = ("hindsight_os"."access_requests"."decided_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."assumptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"statement" text NOT NULL,
	"test_task_id" uuid,
	"status" "hindsight_os"."assumption_status" DEFAULT 'open' NOT NULL,
	"resolved_by_finding_id" uuid,
	"raised_by_kind" "hindsight_os"."actor_kind",
	"raised_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "assumptions_raiser_pair" CHECK (("hindsight_os"."assumptions"."raised_by_kind" IS NULL) = ("hindsight_os"."assumptions"."raised_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."findings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"statement" text NOT NULL,
	"source_url" text DEFAULT '' NOT NULL,
	"source_document_id" uuid,
	"applies_to" text DEFAULT '' NOT NULL,
	"retrieved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confidence" smallint NOT NULL,
	"established_by_kind" "hindsight_os"."actor_kind",
	"established_by_id" uuid,
	"run_id" uuid,
	"superseded_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "findings_confidence_range" CHECK ("hindsight_os"."findings"."confidence" between 1 and 5),
	CONSTRAINT "findings_establisher_pair" CHECK (("hindsight_os"."findings"."established_by_kind" IS NULL) = ("hindsight_os"."findings"."established_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."key_result_progress" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key_result_id" uuid NOT NULL,
	"value" numeric(20, 4) NOT NULL,
	"source" "hindsight_os"."measurement_kind" NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"recorded_by_kind" "hindsight_os"."actor_kind",
	"recorded_by_id" uuid,
	"run_id" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "key_result_progress_recorder_pair" CHECK (("hindsight_os"."key_result_progress"."recorded_by_kind" IS NULL) = ("hindsight_os"."key_result_progress"."recorded_by_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD COLUMN "objective_project_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD COLUMN "research_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD COLUMN "kind" "hindsight_os"."key_result_kind" DEFAULT 'lagging' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD COLUMN "basis_kind" "hindsight_os"."basis_kind" DEFAULT 'boss' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD COLUMN "basis_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD COLUMN "basis_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD COLUMN "measurement_kind" "hindsight_os"."measurement_kind" DEFAULT 'boss' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD COLUMN "measurement_cadence" text DEFAULT 'weekly' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD COLUMN "connection_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD COLUMN "key_result_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."access_requests" ADD CONSTRAINT "access_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."access_requests" ADD CONSTRAINT "access_requests_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."assumptions" ADD CONSTRAINT "assumptions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."assumptions" ADD CONSTRAINT "assumptions_test_task_id_tasks_id_fk" FOREIGN KEY ("test_task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."assumptions" ADD CONSTRAINT "assumptions_resolved_by_finding_id_findings_id_fk" FOREIGN KEY ("resolved_by_finding_id") REFERENCES "hindsight_os"."findings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."findings" ADD CONSTRAINT "findings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."findings" ADD CONSTRAINT "findings_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "hindsight_os"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."findings" ADD CONSTRAINT "findings_superseded_by_id_findings_id_fk" FOREIGN KEY ("superseded_by_id") REFERENCES "hindsight_os"."findings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_result_progress" ADD CONSTRAINT "key_result_progress_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_result_progress" ADD CONSTRAINT "key_result_progress_key_result_id_key_results_id_fk" FOREIGN KEY ("key_result_id") REFERENCES "hindsight_os"."key_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_requests_open_uq" ON "hindsight_os"."access_requests" USING btree ("company_id","account") WHERE "hindsight_os"."access_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "findings_company_created_idx" ON "hindsight_os"."findings" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "key_result_progress_key_result_idx" ON "hindsight_os"."key_result_progress" USING btree ("key_result_id","recorded_at");--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD CONSTRAINT "chief_orientations_objective_project_id_projects_id_fk" FOREIGN KEY ("objective_project_id") REFERENCES "hindsight_os"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD CONSTRAINT "key_results_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD CONSTRAINT "projects_key_result_id_key_results_id_fk" FOREIGN KEY ("key_result_id") REFERENCES "hindsight_os"."key_results"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "key_results_company_id_idx" ON "hindsight_os"."key_results" USING btree ("company_id");