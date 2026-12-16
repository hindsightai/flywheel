ALTER TABLE "flywheel"."work_product_activity" ADD COLUMN "observation_id" uuid CONSTRAINT "work_product_activity_observation_id_work_product_evidence_id_fk" REFERENCES "flywheel"."work_product_evidence"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_evidence" ADD COLUMN "observed_url" text;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_evidence" ADD COLUMN "source_document_revision_id" uuid CONSTRAINT "work_product_evidence_source_document_revision_id_document_revisions_id_fk" REFERENCES "flywheel"."document_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_memory_cases" ADD COLUMN "candidate_account" jsonb;--> statement-breakpoint
