CREATE TABLE "hindsight_os"."work_evidence_claims" (
	"company_id" uuid NOT NULL,
	"namespace" text NOT NULL,
	"identity_hash" text NOT NULL,
	"identity" jsonb NOT NULL,
	"work_product_id" uuid NOT NULL,
	CONSTRAINT "work_evidence_claims_company_id_namespace_identity_hash_pk" PRIMARY KEY("company_id","namespace","identity_hash"),
	CONSTRAINT "work_evidence_claim_hash" CHECK ("hindsight_os"."work_evidence_claims"."identity_hash" = encode(sha256(convert_to("hindsight_os"."work_evidence_claims"."identity"::text,'UTF8')),'hex'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_evidence_claims" ADD CONSTRAINT "work_evidence_claims_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."work_evidence_claims" ADD CONSTRAINT "work_evidence_claims_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_evidence_claims_product_idx" ON "hindsight_os"."work_evidence_claims" USING btree ("work_product_id");
--> statement-breakpoint
-- Claim every observed external ID, including superseded and historically closed targets.
-- The source archive also covers observations imported under an older edited policy.
CREATE TEMP TABLE hos_migration_0180_claims ON COMMIT DROP AS
WITH historical AS (
  SELECT e.company_id, e.work_product_id, 'youtube-video'::text AS namespace,
    jsonb_build_object('videoId', e.source_record->'video_id') AS identity
  FROM hindsight_os.work_product_evidence e
  WHERE e.reporter = 'legacy_agent_observation'
    AND e.idempotency_key = 'legacy:youtube_publications:' || e.work_product_id::text
    AND e.source_record ? 'video_id'
  UNION
  SELECT e.company_id, e.work_product_id, v.definition->'exclusiveIdentity'->>'namespace',
    (SELECT jsonb_object_agg(field.name,e.target->field.name)
      FROM jsonb_array_elements_text(v.definition->'exclusiveIdentity'->'fields') field(name))
  FROM hindsight_os.work_product_evidence e
  JOIN hindsight_os.final_stage_policies policy ON policy.id = e.policy_id AND policy.company_id = e.company_id
  JOIN hindsight_os.evidence_type_versions v ON v.id = policy.evidence_version_id AND v.company_id = e.company_id
  WHERE v.definition ? 'exclusiveIdentity'
)
SELECT DISTINCT company_id, work_product_id, namespace, identity,
  encode(sha256(convert_to(identity::text,'UTF8')),'hex') AS identity_hash
FROM historical;
--> statement-breakpoint
DO $$
DECLARE duplicate record;
BEGIN
  SELECT company_id, namespace INTO duplicate FROM hos_migration_0180_claims
  GROUP BY company_id,namespace,identity_hash HAVING count(*) > 1
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('More than one historical work product or target claims the same external ID in organization %s, namespace %s.',
        duplicate.company_id, duplicate.namespace),
      HINT = 'Use the release A backup to reconcile the conflicting external identities before upgrading.';
  END IF;
END;
$$;
--> statement-breakpoint
INSERT INTO hindsight_os.work_evidence_claims (company_id,work_product_id,namespace,identity,identity_hash)
SELECT company_id,work_product_id,namespace,identity,identity_hash FROM hos_migration_0180_claims;
