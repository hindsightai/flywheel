-- How memory drives improvement, Task E1: the team's library. Research and look-back reports, searched with
-- Postgres full-text search until Hindsight knowledge banks ship. A new table only. Nothing fills it from old tasks.
CREATE TABLE "hindsight_os"."library_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"task_id" uuid,
	"work_product_id" uuid,
	"source_ref" text NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english'::regconfig, coalesce("title", '')), 'A') || setweight(to_tsvector('english'::regconfig, coalesce("body", '')), 'B')) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "library_documents_kind_check" CHECK ("hindsight_os"."library_documents"."kind" in ('research', 'lookback', 'source'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."library_documents" ADD CONSTRAINT "library_documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."library_documents" ADD CONSTRAINT "library_documents_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."library_documents" ADD CONSTRAINT "library_documents_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."library_documents" ADD CONSTRAINT "library_documents_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "library_documents_team_idx" ON "hindsight_os"."library_documents" USING btree ("company_id","team_id","created_at");--> statement-breakpoint
CREATE INDEX "library_documents_search_idx" ON "hindsight_os"."library_documents" USING gin ("search");--> statement-breakpoint
CREATE UNIQUE INDEX "library_documents_source_uq" ON "hindsight_os"."library_documents" USING btree ("company_id","source_ref");