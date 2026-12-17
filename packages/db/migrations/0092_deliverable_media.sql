-- Each version of a deliverable names its one picture or video. The work product names the version the person approved.
ALTER TABLE "flywheel"."document_revisions" ADD COLUMN "media_artifact_id" uuid REFERENCES "flywheel"."artifacts"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."work_products" ADD COLUMN "approved_revision_id" uuid REFERENCES "flywheel"."document_revisions"("id") ON DELETE SET NULL;
