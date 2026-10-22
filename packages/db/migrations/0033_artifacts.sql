CREATE TYPE "hindsight_os"."artifact_kind" AS ENUM('image', 'video', 'document', 'text', 'file');--> statement-breakpoint
CREATE TABLE "hindsight_os"."artifacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "hindsight_os"."artifact_kind" NOT NULL,
	"title" text NOT NULL,
	"asset_id" uuid,
	"document_id" uuid,
	"body" text,
	"task_id" uuid,
	"produced_by_run_id" uuid,
	"produced_by_agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifacts_one_source" CHECK ((case when "hindsight_os"."artifacts"."asset_id" is not null then 1 else 0 end + case when "hindsight_os"."artifacts"."document_id" is not null then 1 else 0 end + case when "hindsight_os"."artifacts"."body" is not null then 1 else 0 end) = 1),
	CONSTRAINT "artifacts_kind_source" CHECK (("hindsight_os"."artifacts"."kind" = 'document') = ("hindsight_os"."artifacts"."document_id" is not null) and ("hindsight_os"."artifacts"."kind" = 'text') = ("hindsight_os"."artifacts"."body" is not null))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."artifacts" ADD CONSTRAINT "artifacts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."artifacts" ADD CONSTRAINT "artifacts_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "hindsight_os"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."artifacts" ADD CONSTRAINT "artifacts_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "hindsight_os"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."artifacts" ADD CONSTRAINT "artifacts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."artifacts" ADD CONSTRAINT "artifacts_produced_by_run_id_runs_id_fk" FOREIGN KEY ("produced_by_run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."artifacts" ADD CONSTRAINT "artifacts_produced_by_agent_id_agents_id_fk" FOREIGN KEY ("produced_by_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artifacts_company_created_idx" ON "hindsight_os"."artifacts" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "artifacts_task_idx" ON "hindsight_os"."artifacts" USING btree ("company_id","task_id");