CREATE TABLE "hindsight_os"."document_review_submissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"interaction_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"thread_id" uuid,
	"document_id" uuid NOT NULL,
	"original_revision_id" uuid NOT NULL,
	"reviewer_revision_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"note" text,
	"fingerprint" text NOT NULL,
	"decision" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_annotations" ADD COLUMN "review_submission_id" uuid CONSTRAINT "document_annotations_review_submission_id_document_review_submissions_id_fk" REFERENCES "hindsight_os"."document_review_submissions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_annotations" ADD COLUMN "anchor" jsonb;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_review_submissions" ADD CONSTRAINT "document_review_submissions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_review_submissions" ADD CONSTRAINT "document_review_submissions_interaction_id_task_interactions_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "hindsight_os"."task_interactions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_review_submissions" ADD CONSTRAINT "document_review_submissions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_review_submissions" ADD CONSTRAINT "document_review_submissions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "hindsight_os"."documents"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_review_submissions" ADD CONSTRAINT "document_review_submissions_original_revision_id_document_revisions_id_fk" FOREIGN KEY ("original_revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_review_submissions" ADD CONSTRAINT "document_review_submissions_reviewer_revision_id_document_revisions_id_fk" FOREIGN KEY ("reviewer_revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "document_review_history_idx" ON "hindsight_os"."document_review_submissions" USING btree ("document_id","created_at");
