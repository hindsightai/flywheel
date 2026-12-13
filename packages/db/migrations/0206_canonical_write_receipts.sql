CREATE TABLE "hindsight_os"."document_write_operations" (
	"document_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"revision_id" uuid NOT NULL,
	"artifact_id" uuid,
	CONSTRAINT "document_write_operations_document_id_agent_id_operation_id_pk" PRIMARY KEY("document_id","agent_id","operation_id")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_write_operations" ADD CONSTRAINT "document_write_operations_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "hindsight_os"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_write_operations" ADD CONSTRAINT "document_write_operations_revision_id_document_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_write_operations" ADD CONSTRAINT "document_write_operations_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "hindsight_os"."artifacts"("id") ON DELETE set null ON UPDATE no action;