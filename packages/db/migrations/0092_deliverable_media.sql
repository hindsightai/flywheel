-- Each version of a deliverable names its one picture or video. The work product names the version the person approved.
ALTER TABLE "hindsight_os"."document_revisions" ADD COLUMN "media_artifact_id" uuid REFERENCES "hindsight_os"."artifacts"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_products" ADD COLUMN "approved_revision_id" uuid REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE SET NULL;
