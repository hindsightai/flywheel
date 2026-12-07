CREATE TABLE "hindsight_os"."legacy_lookback_documents" (
	"company_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"report_revision_id" uuid NOT NULL,
	"local_report_url" text NOT NULL,
	"source_bank_id" text,
	"source_provider_fingerprint" text,
	"status" text DEFAULT 'verify_original' NOT NULL,
	"replacement_revision" integer,
	"detail" text,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legacy_lookback_documents_company_id_work_product_id_pk" PRIMARY KEY("company_id","work_product_id"),
	CONSTRAINT "legacy_lookback_doc_status" CHECK ("hindsight_os"."legacy_lookback_documents"."status" in ('verify_original','verified','retiring','retired','review'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."legacy_lookback_documents" ADD CONSTRAINT "legacy_lookback_documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "legacy_lookback_due_idx" ON "hindsight_os"."legacy_lookback_documents" USING btree ("next_attempt_at") WHERE "hindsight_os"."legacy_lookback_documents"."status" not in ('retired', 'review');
--> statement-breakpoint
-- Snapshot every pre-cutover finding. A timed-out write may already exist remotely, even without an acknowledgment.
INSERT INTO hindsight_os.legacy_lookback_documents (
  company_id, work_product_id, team_id, business_function_id, report_revision_id, local_report_url,
  source_bank_id, source_provider_fingerprint
)
SELECT r.company_id, r.work_product_id, r.team_id, r.business_function_id, d.id,
       '/api/v1/companies/' || r.company_id || '/documents/' || d.document_id || '/revisions/' || d.revision_number,
       t.hindsight_bank_id, b.provider_fingerprint
FROM hindsight_os.work_product_lookbacks r
JOIN hindsight_os.document_revisions d ON d.id = r.report_revision_id AND d.company_id = r.company_id
JOIN hindsight_os.teams t ON t.id = r.team_id AND t.company_id = r.company_id
LEFT JOIN hindsight_os.work_product_memory_banks b ON b.company_id = r.company_id AND b.bank_id = t.hindsight_bank_id
WHERE r.disposition = 'finding' AND r.retention_status IN ('pending', 'delivered')
ON CONFLICT DO NOTHING;
