CREATE TABLE "hindsight_os"."evidence_type_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"evidence_type_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"reason" text NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."evidence_types" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"key" text NOT NULL,
	"active_version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."final_stage_policies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"evidence_version_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."work_evidence_targets" (
	"company_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"observation_id" uuid NOT NULL,
	CONSTRAINT "work_evidence_targets_work_product_id_policy_id_pk" PRIMARY KEY("work_product_id","policy_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."work_product_evidence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"revision_id" uuid,
	"target" jsonb NOT NULL,
	"reporter" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"run_id" uuid,
	"task_id" uuid,
	"observed_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"values" jsonb NOT NULL,
	"note" text,
	"replaces_observation_id" uuid,
	"idempotency_key" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."work_type_versions" (
	"company_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"fields" jsonb NOT NULL,
	"reason" text NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_type_versions_type_id_version_pk" PRIMARY KEY("type_id","version")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."deliverable_types" ADD COLUMN "active_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."measures" ADD COLUMN "source_binding" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."measures" ADD COLUMN "predecessor_measure_id" uuid CONSTRAINT "measures_predecessor_measure_id_measures_id_fk" REFERENCES "hindsight_os"."measures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."measures" ADD COLUMN "definition_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_memory_cases" ADD COLUMN "lookback_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_products" ADD COLUMN "definition_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_products" ADD COLUMN "final_policy_id" uuid CONSTRAINT "work_products_final_policy_id_final_stage_policies_id_fk" REFERENCES "hindsight_os"."final_stage_policies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."evidence_type_versions" ADD CONSTRAINT "evidence_type_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."evidence_type_versions" ADD CONSTRAINT "evidence_type_versions_evidence_type_id_evidence_types_id_fk" FOREIGN KEY ("evidence_type_id") REFERENCES "hindsight_os"."evidence_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."evidence_types" ADD CONSTRAINT "evidence_types_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."evidence_types" ADD CONSTRAINT "evidence_types_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."final_stage_policies" ADD CONSTRAINT "final_stage_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."final_stage_policies" ADD CONSTRAINT "final_stage_policies_type_id_deliverable_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "hindsight_os"."deliverable_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."final_stage_policies" ADD CONSTRAINT "final_stage_policies_evidence_version_id_evidence_type_versions_id_fk" FOREIGN KEY ("evidence_version_id") REFERENCES "hindsight_os"."evidence_type_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_evidence_targets" ADD CONSTRAINT "work_evidence_targets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_evidence_targets" ADD CONSTRAINT "work_evidence_targets_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_evidence_targets" ADD CONSTRAINT "work_evidence_targets_policy_id_final_stage_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "hindsight_os"."final_stage_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_evidence_targets" ADD CONSTRAINT "work_evidence_targets_observation_id_work_product_evidence_id_fk" FOREIGN KEY ("observation_id") REFERENCES "hindsight_os"."work_product_evidence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_evidence" ADD CONSTRAINT "work_product_evidence_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_evidence" ADD CONSTRAINT "work_product_evidence_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_evidence" ADD CONSTRAINT "work_product_evidence_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_evidence" ADD CONSTRAINT "work_product_evidence_policy_id_final_stage_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "hindsight_os"."final_stage_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_evidence" ADD CONSTRAINT "work_product_evidence_revision_id_document_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_evidence" ADD CONSTRAINT "work_product_evidence_replaces_observation_id_work_product_evidence_id_fk" FOREIGN KEY ("replaces_observation_id") REFERENCES "hindsight_os"."work_product_evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_type_versions" ADD CONSTRAINT "work_type_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_type_versions" ADD CONSTRAINT "work_type_versions_type_id_deliverable_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "hindsight_os"."deliverable_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "evidence_type_version_uq" ON "hindsight_os"."evidence_type_versions" USING btree ("evidence_type_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "evidence_type_key_uq" ON "hindsight_os"."evidence_types" USING btree ("business_function_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "final_stage_policy_version_uq" ON "hindsight_os"."final_stage_policies" USING btree ("type_id","stage_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "work_evidence_replay_uq" ON "hindsight_os"."work_product_evidence" USING btree ("work_product_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "work_evidence_history_idx" ON "hindsight_os"."work_product_evidence" USING btree ("work_product_id","observed_at","recorded_at","id");--> statement-breakpoint

--> statement-breakpoint
INSERT INTO hindsight_os.work_type_versions(company_id,type_id,version,fields,reason,actor_id,created_at)
SELECT company_id,id,1,fields,coalesce(reason,'Installed definition'),created_by_id,created_at FROM hindsight_os.deliverable_types;
--> statement-breakpoint
CREATE FUNCTION hindsight_os.seed_work_type_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO hindsight_os.work_type_versions(company_id,type_id,version,fields,reason,actor_id,created_at)
    VALUES (NEW.company_id,NEW.id,NEW.active_version,NEW.fields,coalesce(NEW.reason,'Installed definition'),NEW.created_by_id,NEW.created_at);
  RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER seed_work_type_version AFTER INSERT ON hindsight_os.deliverable_types
FOR EACH ROW EXECUTE FUNCTION hindsight_os.seed_work_type_version();
--> statement-breakpoint
CREATE FUNCTION hindsight_os.reject_work_history_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Work definition and evidence history is immutable';
END; $$;
--> statement-breakpoint
CREATE TRIGGER immutable_work_type_version BEFORE UPDATE ON hindsight_os.work_type_versions
FOR EACH ROW EXECUTE FUNCTION hindsight_os.reject_work_history_update();
--> statement-breakpoint
CREATE TRIGGER immutable_evidence_version BEFORE UPDATE ON hindsight_os.evidence_type_versions
FOR EACH ROW EXECUTE FUNCTION hindsight_os.reject_work_history_update();
--> statement-breakpoint
CREATE TRIGGER immutable_final_policy BEFORE UPDATE ON hindsight_os.final_stage_policies
FOR EACH ROW EXECUTE FUNCTION hindsight_os.reject_work_history_update();
--> statement-breakpoint
CREATE TRIGGER immutable_work_evidence BEFORE UPDATE ON hindsight_os.work_product_evidence
FOR EACH ROW EXECUTE FUNCTION hindsight_os.reject_work_history_update();

--> statement-breakpoint
-- Preserve exactly the operations recognized by the previous release. Future measures declare their source.
UPDATE hindsight_os.measures SET source_binding = '{"capability":"deliverables_sent"}'::jsonb
WHERE source_binding IS NULL AND source = 'count' AND key IN ('work-items-resolved', 'articles-published', 'tests-decided', 'posts-published', 'issues-sent', 'tickets-resolved', 'pages-published', 'applicants-screened', 'new-hires-ready-on-day-one', 'battlecards-published', 'opportunities-screened', 'source-pages-published', 'long-form-pieces-published', 'social-posts-published');
--> statement-breakpoint
UPDATE hindsight_os.measures SET source_binding = '{"capability":"approved_without_change"}'::jsonb
WHERE source_binding IS NULL AND source = 'count' AND key IN ('leads-approved-with-no-change', 'posts-approved-with-no-change', 'issues-approved-with-no-change', 'tickets-approved-with-no-change', 'invoices-approved-with-no-change', 'steps-approved-with-no-change', 'battlecards-approved-with-no-change', 'invoices-paid-with-no-human-touch', 'leads-worked-with-no-human-touch', 'posts-published-with-no-human-touch', 'issues-sent-with-no-human-touch', 'tickets-resolved-with-no-human-touch', 'invoices-approved-with-no-human-touch', 'steps-done-with-no-human-touch', 'battlecards-published-with-no-human-touch');
--> statement-breakpoint
UPDATE hindsight_os.measures SET source_binding = '{"capability":"median_days_to_delivery"}'::jsonb
WHERE source_binding IS NULL AND source = 'count' AND key IN ('days-from-close-to-cash', 'days-from-first-contact-to-a-meeting', 'days-from-idea-to-published-post', 'days-from-plan-to-sent', 'days-to-resolve-a-ticket', 'days-from-flag-to-published-page', 'days-from-receipt-to-approval', 'days-from-application-to-a-scheduled-interview', 'days-from-accepted-offer-to-ready', 'days-from-a-change-to-a-published-card', 'days-from-found-to-decided');
--> statement-breakpoint
UPDATE hindsight_os.measures SET source_binding = '{"capability":"median_days_to_closure","typeKey":"deal"}'::jsonb
WHERE source_binding IS NULL AND source = 'count' AND key = 'days-from-deal-creation-to-closure';
--> statement-breakpoint
UPDATE hindsight_os.measures AS m
SET source_binding = jsonb_build_object('capability', legacy.capability)
FROM hindsight_os.business_functions AS f, (VALUES
  ('order-to-cash', 'amount-outstanding', 'reconciled_balance'),
  ('order-to-cash', 'reconciled-amount-outstanding', 'reconciled_balance'),
  ('order-to-cash', 'cash-received', 'payment'),
  ('book-qualified-meetings', 'qualified-pipeline', 'qualified_opportunity')
) AS legacy(solution, key, capability)
WHERE m.company_id = f.company_id AND m.business_function_id = f.id AND m.source_binding IS NULL
  AND m.source = 'connector' AND m.unit = 'money_cents' AND m.meaning IS NOT NULL
  AND f.solution_key = legacy.solution AND m.key = legacy.key;

--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_evidence" ADD CONSTRAINT work_evidence_target_scope_uq UNIQUE(company_id,work_product_id,policy_id,id);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_evidence_targets" ADD CONSTRAINT work_evidence_target_scope_fk
FOREIGN KEY(company_id,work_product_id,policy_id,observation_id)
REFERENCES hindsight_os.work_product_evidence(company_id,work_product_id,policy_id,id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_product_evidence" ADD CONSTRAINT work_evidence_replacement_scope_fk
FOREIGN KEY(company_id,work_product_id,policy_id,replaces_observation_id)
REFERENCES hindsight_os.work_product_evidence(company_id,work_product_id,policy_id,id);
