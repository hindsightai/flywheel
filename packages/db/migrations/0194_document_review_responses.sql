ALTER TABLE "flywheel"."document_annotation_comments" ADD COLUMN "response_kind" text;
--> statement-breakpoint
ALTER TABLE "flywheel"."document_annotation_comments" ADD COLUMN "response_revision_id" uuid CONSTRAINT "document_annotation_comments_response_revision_id_document_revisions_id_fk" REFERENCES "flywheel"."document_revisions"("id") ON DELETE no action ON UPDATE no action;
