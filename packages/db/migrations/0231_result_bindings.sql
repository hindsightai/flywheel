-- contract: 0.1.1-next.312
CREATE TABLE "flywheel"."task_results" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"result_key" text NOT NULL,
	"work_product_id" uuid NOT NULL,
	"binding_kind" text NOT NULL,
	"referenced_revision_id" uuid,
	CONSTRAINT "task_results_company_id_task_id_result_key_pk" PRIMARY KEY("company_id","task_id","result_key"),
	CONSTRAINT "task_results_member" UNIQUE("task_id","work_product_id"),
	CONSTRAINT "task_results_kind" CHECK (("flywheel"."task_results"."binding_kind" = 'producer' and "flywheel"."task_results"."referenced_revision_id" is null) or
    ("flywheel"."task_results"."binding_kind" = 'reference' and "flywheel"."task_results"."referenced_revision_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."work_product_revision_sources" (
	"company_id" uuid NOT NULL,
	"output_revision_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"source_revision_id" uuid NOT NULL,
	CONSTRAINT "work_product_revision_sources_output_revision_id_ordinal_pk" PRIMARY KEY("output_revision_id","ordinal"),
	CONSTRAINT "revision_source_once" UNIQUE("output_revision_id","source_revision_id"),
	CONSTRAINT "revision_source_valid" CHECK ("flywheel"."work_product_revision_sources"."ordinal" >= 0 and "flywheel"."work_product_revision_sources"."output_revision_id" <> "flywheel"."work_product_revision_sources"."source_revision_id")
);
--> statement-breakpoint
ALTER TABLE "flywheel"."task_results" ADD CONSTRAINT "task_results_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_results" ADD CONSTRAINT "task_results_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_results" ADD CONSTRAINT "task_results_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "flywheel"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."task_results" ADD CONSTRAINT "task_results_referenced_revision_id_document_revisions_id_fk" FOREIGN KEY ("referenced_revision_id") REFERENCES "flywheel"."document_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_revision_sources" ADD CONSTRAINT "work_product_revision_sources_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_revision_sources" ADD CONSTRAINT "work_product_revision_sources_output_revision_id_document_revisions_id_fk" FOREIGN KEY ("output_revision_id") REFERENCES "flywheel"."document_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_revision_sources" ADD CONSTRAINT "work_product_revision_sources_source_revision_id_document_revisions_id_fk" FOREIGN KEY ("source_revision_id") REFERENCES "flywheel"."document_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_results_producer" ON "flywheel"."task_results" USING btree ("work_product_id") WHERE "flywheel"."task_results"."binding_kind" = 'producer';--> statement-breakpoint
CREATE INDEX "task_results_product" ON "flywheel"."task_results" USING btree ("work_product_id");
--> statement-breakpoint
-- Result backfill. Run with admissions paused. All staging is transaction-local.
-- Malformed historical JSON is evidence to inspect, never a partially usable inventory.
CREATE FUNCTION pg_temp.result_json(body text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN body::jsonb;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TEMP TABLE binding_reviews ON COMMIT DROP AS
SELECT d.company_id, d.owner_id task_id, v.id review_id, t.status, d.current_revision_id=v.id AS current_review,
       pg_temp.result_json(v.body) review, v.author_kind, v.author_id, v.task_id author_task, v.run_id, v.created_at
FROM flywheel.documents d JOIN flywheel.tasks t ON t.id=d.owner_id AND t.company_id=d.company_id
LEFT JOIN flywheel.document_revisions v ON v.document_id=d.id AND v.company_id=d.company_id
WHERE d.owner_kind='task' AND d.key='assignment-review-v1';
--> statement-breakpoint
DO $$
DECLARE ids text;
BEGIN
  SELECT string_agg(DISTINCT t.id::text, ', ') INTO ids
  FROM flywheel.documents d JOIN flywheel.tasks t ON t.company_id=d.company_id AND t.id=d.owner_id
  LEFT JOIN binding_reviews r ON r.task_id=t.id AND r.current_review
  WHERE d.owner_kind='task' AND d.key='assignment-review-v1' AND t.status NOT IN ('done','cancelled')
    AND coalesce(r.review->>'status','unknown') NOT IN ('changes','unresolved');
  IF ids IS NOT NULL THEN
    RAISE EXCEPTION 'Drain live accepted/reviewing or unreadable delivery snapshots on tasks: %', ids;
  END IF;
END $$;
--> statement-breakpoint
-- No prefix alone establishes identity. Verify the creating actor and activity,
-- type, task scope, document history and write receipts before parsing its key.
CREATE TEMP TABLE binding_candidates ON COMMIT DROP AS
WITH evidence AS (
 SELECT w.company_id, w.id work_product_id, w.created_by_task_id task_id,
   w.closed_at IS NULL AND w.stop_reason IS NULL AND w.sent_out_at IS NULL
      AND w.source='agent' AND w.created_by_kind='agent' AS active,
   CASE
     WHEN w.external_ref LIKE 'delivery-v1/%' AND t.work_product_id IS NULL
       AND t.conversation_agent_id IS NULL AND t.conversation_user_id IS NULL
       AND t.business_function_id=w.business_function_id AND dt.completed_by='internal_assignment'
       AND (EXISTS (SELECT FROM flywheel.task_activity a WHERE a.company_id=t.company_id AND a.kind='created'
         AND a.task_id IN (t.id,t.parent_task_id) AND a.data->>'assignmentMode'='delivery-v1')
         OR EXISTS (SELECT FROM flywheel.document_write_operations first_write
           WHERE first_write.document_id=d.id AND first_write.agent_id=w.created_by_id
             AND first_write.operation_id::text=substr(w.external_ref,13)))
       THEN substr(w.external_ref,13)
     WHEN w.external_ref LIKE 'assignment-result:%' AND t.business_function_id=w.business_function_id
       AND t.conversation_agent_id IS NULL AND t.work_product_id<>w.id
       AND EXISTS (SELECT FROM flywheel.document_write_operations first_write
         WHERE first_write.document_id=d.id AND first_write.agent_id=w.created_by_id
           AND first_write.operation_id::text=substr(w.external_ref,19))
       AND EXISTS (SELECT FROM flywheel.work_products p WHERE p.id=t.work_product_id
         AND p.company_id=w.company_id AND p.type_id=w.type_id AND p.business_function_id=w.business_function_id)
       THEN substr(w.external_ref,19)
     WHEN w.external_ref LIKE 'inbox-result:%' AND t.conversation_agent_id=w.created_by_id
       AND dt.completed_by='internal_assignment' AND t.work_product_id IS NULL
       AND (t.business_function_id IS NULL OR t.business_function_id=w.business_function_id)
       THEN substr(w.external_ref,14)
   END AS result_key,
   CASE
     WHEN t.id IS NULL OR dt.id IS NULL OR f.id IS NULL OR a.id IS NULL OR
       (t.team_id IS NOT NULL AND t.team_id<>f.team_id) THEN 'scope or type'
     WHEN w.source<>'agent' OR w.created_by_kind IS DISTINCT FROM 'agent' OR NOT EXISTS (
       SELECT FROM flywheel.work_product_activity h WHERE h.company_id=w.company_id AND h.work_product_id=w.id
       AND h.kind='created' AND h.task_id=t.id AND h.actor_kind='agent' AND h.actor_id=w.created_by_id)
       THEN 'unverified creation'
     WHEN w.stop_reason IS NOT NULL OR w.sent_out_at IS NOT NULL OR w.final_policy_id IS NOT NULL
       OR w.delivery_authorization IS NOT NULL OR t.status='cancelled' THEN 'stopped or separately governed'
     WHEN d.source_trust->>'state'='quarantined' THEN 'private or quarantined document'
     WHEN d.current_revision_id IS NULL OR NOT EXISTS (
       SELECT FROM flywheel.document_revisions r WHERE r.id=d.current_revision_id AND r.document_id=d.id AND r.company_id=w.company_id)
       OR (w.approved_revision_id IS NOT NULL AND NOT EXISTS (
       SELECT FROM flywheel.document_revisions r WHERE r.id=w.approved_revision_id AND r.document_id=d.id AND r.company_id=w.company_id))
       OR (w.closed_at IS NOT NULL AND w.approved_revision_id IS NULL) THEN 'missing document or invalid pin'
     WHEN EXISTS (
       SELECT FROM flywheel.document_revisions r
       LEFT JOIN flywheel.runs run ON run.id=r.run_id AND run.company_id=w.company_id AND run.task_id=t.id AND run.agent_id=r.author_id
       LEFT JOIN flywheel.document_write_operations op ON op.revision_id=r.id AND op.document_id=d.id AND op.agent_id=r.author_id
       LEFT JOIN flywheel.artifacts media ON media.id=r.media_artifact_id AND media.company_id=w.company_id
         AND media.work_product_id=w.id AND media.task_id=t.id
       LEFT JOIN flywheel.assets asset ON asset.id=media.asset_id AND asset.company_id=w.company_id
       WHERE r.document_id=d.id AND (r.company_id<>w.company_id OR r.task_id IS DISTINCT FROM t.id
         OR r.author_kind IS DISTINCT FROM 'agent' OR run.id IS NULL OR op.revision_id IS NULL
         OR (r.media_artifact_id IS NOT NULL AND (media.id IS NULL OR asset.sha256 IS NULL
           OR asset.sha256 !~ '^[0-9a-f]{64}$' OR asset.byte_size<=0
           OR (NOT r.same_file AND op.artifact_id IS DISTINCT FROM media.id)
           OR (dt.deliverable_media IS NOT NULL AND dt.deliverable_media<>'file'
               AND split_part(asset.content_type,'/',1)<>dt.deliverable_media)))
         OR (dt.deliverable_media IS NOT NULL AND r.media_artifact_id IS NULL)))
       THEN 'unproven revision history or media'
   END AS problem
 FROM flywheel.work_products w
 LEFT JOIN flywheel.tasks t ON t.company_id=w.company_id AND t.id=w.created_by_task_id
 LEFT JOIN flywheel.deliverable_types dt ON dt.id=w.type_id AND dt.company_id=w.company_id AND dt.business_function_id=w.business_function_id
 LEFT JOIN flywheel.business_functions f ON f.id=w.business_function_id AND f.company_id=w.company_id
 LEFT JOIN flywheel.agents a ON a.id=w.created_by_id AND a.company_id=w.company_id AND a.team_id=f.team_id
 LEFT JOIN flywheel.documents d ON d.company_id=w.company_id AND d.owner_kind='work_product' AND d.owner_id=w.id AND d.key='deliverable'
 WHERE w.external_ref LIKE 'delivery-v1/%' OR w.external_ref LIKE 'assignment-result:%' OR w.external_ref LIKE 'inbox-result:%'
)
SELECT company_id,task_id,work_product_id,active,result_key,
 coalesce(problem, CASE WHEN result_key IS NULL OR result_key !~ '^[a-z0-9][a-z0-9_-]{0,63}$' THEN 'unproven key or workflow'
   WHEN count(*) OVER (PARTITION BY company_id,task_id,result_key)>1 THEN 'ambiguous key' END) AS problem
FROM evidence;
--> statement-breakpoint
DO $$
DECLARE ids text;
BEGIN
 SELECT string_agg(work_product_id::text||' ('||problem||')', ', ') INTO ids FROM binding_candidates WHERE active AND problem IS NOT NULL;
 IF ids IS NOT NULL THEN RAISE EXCEPTION 'Resolve active result candidates: %', ids; END IF;
 SELECT string_agg(work_product_id::text||' ('||problem||')', ', ') INTO ids FROM binding_candidates WHERE problem IS NOT NULL;
 IF ids IS NOT NULL THEN RAISE WARNING 'Quarantined result candidates: %', ids; END IF;
END $$;
--> statement-breakpoint
INSERT INTO flywheel.task_results (company_id,task_id,result_key,work_product_id,binding_kind)
SELECT company_id,task_id,result_key,work_product_id,'producer' FROM binding_candidates WHERE problem IS NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- A recipient needs a server-authored delivery receipt on the assignment's
-- own conversation, with the precise released document and media pin.
CREATE TEMP TABLE binding_receipts ON COMMIT DROP AS
SELECT DISTINCT b.company_id,p.id task_id,'ref-'||left(encode(sha256(convert_to(
  '["'||t.id::text||'","'||b.result_key||'"]','UTF8')),'hex'),48) result_key,
  w.id work_product_id,w.approved_revision_id revision_id
FROM flywheel.task_results b
JOIN flywheel.work_products w ON w.company_id=b.company_id AND w.id=b.work_product_id
JOIN flywheel.tasks t ON t.company_id=b.company_id AND t.id=b.task_id AND t.business_function_id=w.business_function_id
JOIN flywheel.tasks p ON p.id=t.parent_task_id AND p.company_id=t.company_id AND p.business_function_id=t.business_function_id
JOIN flywheel.inbox_subjects s ON s.company_id=p.company_id AND s.assignment_id=p.id AND s.origin=p.id
JOIN flywheel.tasks mail ON mail.id=s.task_id AND mail.company_id=s.company_id AND mail.conversation_agent_id=p.assignee_id
JOIN flywheel.task_comments c ON c.company_id=s.company_id AND c.task_id=s.task_id
  AND c.author_kind='agent' AND c.author_id=mail.conversation_agent_id AND c.source_trust IS NULL
JOIN flywheel.document_revisions pin ON pin.id=w.approved_revision_id AND pin.company_id=w.company_id
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.delivered_work)='array' THEN c.delivered_work END) item
WHERE b.binding_kind='producer' AND t.conversation_agent_id IS NULL AND t.conversation_user_id IS NULL
 AND p.assignee_kind='agent' AND p.team_id IS NOT DISTINCT FROM t.team_id AND t.status='done'
 AND NOT EXISTS (SELECT FROM flywheel.inbox_subjects m WHERE m.task_id=t.id)
 AND w.stop_reason IS NULL AND w.sent_out_at IS NULL AND w.closed_at IS NOT NULL
 AND w.final_policy_id IS NULL AND w.delivery_authorization IS NULL
 AND item->>'workProductId'=w.id::text AND item->>'revisionId'=w.approved_revision_id::text
 AND item->>'mediaArtifactId' IS NOT DISTINCT FROM pin.media_artifact_id::text;
--> statement-breakpoint
INSERT INTO flywheel.task_results (company_id,task_id,result_key,work_product_id,binding_kind,referenced_revision_id)
SELECT company_id,task_id,result_key,work_product_id,'reference',revision_id FROM binding_receipts
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Check the entire ordered source list from the exact reviewed spec. Never
-- take individual ordinals from competing inventories or a later draft.
CREATE TEMP TABLE binding_claims ON COMMIT DROP AS
WITH reviews AS (
 SELECT b.company_id,b.task_id,b.work_product_id,b.result_key,v.review_id,
        r.id output_id, v.current_review AND r.id=w.approved_revision_id AS final_pin,
        v.created_at, spec.id spec_id, pg_temp.result_json(spec.body) spec
 FROM binding_reviews v
 JOIN flywheel.task_results b ON b.company_id=v.company_id AND b.task_id=v.task_id AND b.binding_kind='producer'
 JOIN flywheel.work_products w ON w.id=b.work_product_id
 JOIN flywheel.runs reviewer ON reviewer.id=v.run_id AND reviewer.task_id=b.task_id AND reviewer.company_id=b.company_id
   AND reviewer.agent_id=v.author_id AND reviewer.id::text=v.review->>'reviewerRun'
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(v.review->'inventory')='array' THEN v.review->'inventory' END) item
 JOIN flywheel.documents wd ON wd.owner_id=b.work_product_id AND wd.owner_kind='work_product' AND wd.company_id=b.company_id AND wd.key='deliverable'
 JOIN flywheel.document_revisions r ON r.document_id=wd.id AND r.company_id=b.company_id AND r.id::text=item->>'revisionId'
 LEFT JOIN flywheel.artifacts m ON m.id=r.media_artifact_id AND m.company_id=b.company_id
 LEFT JOIN flywheel.assets asset ON asset.id=m.asset_id AND asset.company_id=b.company_id
 JOIN flywheel.documents sd ON sd.company_id=b.company_id AND sd.owner_kind='task' AND sd.owner_id=b.task_id AND sd.key='assignment-delivery-v1'
 JOIN flywheel.document_revisions spec ON spec.document_id=sd.id AND spec.company_id=b.company_id
   AND spec.id::text=v.review->>'specRevisionId' AND spec.task_id=b.task_id AND spec.created_at<=v.created_at
 JOIN flywheel.runs owner ON owner.id=spec.run_id AND owner.company_id=b.company_id AND owner.task_id=b.task_id AND owner.agent_id=spec.author_id
 WHERE v.review->>'status'='accepted' AND v.author_kind='agent' AND v.author_task=b.task_id
 AND item->>'workProductId'=b.work_product_id::text AND item->>'key'=b.result_key
 AND item->>'sha256' IS NOT DISTINCT FROM asset.sha256 AND r.created_at<=v.created_at
)
SELECT x.company_id,x.task_id,x.output_id,x.review_id,x.final_pin,x.spec_id,o.ids,
  o.matches=1 AND jsonb_typeof(o.ids)='array' AND verified.n=jsonb_array_length(
     CASE WHEN jsonb_typeof(o.ids)='array' THEN o.ids END) AS valid
FROM reviews x
LEFT JOIN LATERAL (
 SELECT output->'sourceRevisionIds' ids,count(*) over () matches
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(x.spec->'spec'->'outputs')='array' THEN x.spec->'spec'->'outputs' END) output
 WHERE output->>'key'=x.result_key
) o ON true
CROSS JOIN LATERAL (
 SELECT count(DISTINCT sr.id) n
 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(o.ids)='array' THEN o.ids END) src(id)
 JOIN flywheel.document_revisions sr ON sr.id::text=src.id AND sr.company_id=x.company_id AND sr.created_at<=x.created_at
 JOIN flywheel.documents source ON source.id=sr.document_id AND source.owner_kind='task'
   AND source.company_id=x.company_id AND source.owner_id=x.task_id
   AND source.key NOT IN ('assignment-review-v1','assignment-delivery-v1')
) verified;
--> statement-breakpoint
CREATE TEMP TABLE binding_sources ON COMMIT DROP AS
WITH ranked AS (
 SELECT *,bool_or(final_pin) OVER (PARTITION BY output_id) has_final FROM binding_claims
), resolved AS (
 SELECT company_id,output_id,(array_agg(ids))[1] ids
 FROM ranked WHERE final_pin OR NOT has_final
 GROUP BY company_id,output_id HAVING bool_and(valid IS TRUE) AND count(DISTINCT ids)=1
)
SELECT company_id,output_id,src.n-1 ordinal,src.id::uuid source_id
FROM resolved CROSS JOIN LATERAL jsonb_array_elements_text(ids) WITH ORDINALITY src(id,n);
--> statement-breakpoint
DO $$
DECLARE ids text;
BEGIN
 SELECT string_agg(DISTINCT task_id::text, ', ') INTO ids FROM binding_reviews
 WHERE review IS NULL OR review->>'status'='accepted' AND jsonb_typeof(review->'inventory') IS DISTINCT FROM 'array';
 IF ids IS NOT NULL THEN RAISE WARNING 'Quarantined unreadable historical reviews on tasks: %',ids; END IF;
 SELECT string_agg(DISTINCT v.review_id::text, ', ') INTO ids
 FROM binding_reviews v CROSS JOIN LATERAL jsonb_array_elements(
   CASE WHEN jsonb_typeof(v.review->'inventory')='array' THEN v.review->'inventory' END) item
 WHERE v.review->>'status'='accepted' AND NOT EXISTS (
   SELECT FROM binding_claims c WHERE c.review_id=v.review_id AND c.output_id::text=item->>'revisionId');
 IF ids IS NOT NULL THEN RAISE WARNING 'Unverified accepted inventory, review IDs: %',ids; END IF;
 SELECT string_agg(output_id::text||' review '||review_id::text, ', ') INTO ids
 FROM binding_claims c WHERE valid IS NOT TRUE OR EXISTS (
   SELECT FROM binding_claims other WHERE other.output_id=c.output_id AND other.ids IS DISTINCT FROM c.ids);
 IF ids IS NOT NULL THEN RAISE WARNING 'Conflicting or invalid historical sources, only an unambiguous current accepted pin can supersede: %',ids; END IF;
END $$;
--> statement-breakpoint
INSERT INTO flywheel.work_product_revision_sources (company_id,output_revision_id,ordinal,source_revision_id)
SELECT company_id,output_id,ordinal,source_id FROM binding_sources ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- A uniqueness conflict is idempotent only when the complete row agrees.
DO $$
DECLARE ids text;
BEGIN
 WITH expected AS (
   SELECT company_id,task_id,result_key,work_product_id,'producer' kind,NULL::uuid pin FROM binding_candidates WHERE problem IS NULL
   UNION ALL SELECT company_id,task_id,result_key,work_product_id,'reference',revision_id FROM binding_receipts
 )
 SELECT string_agg(e.work_product_id::text,', ') INTO ids FROM expected e WHERE NOT EXISTS (
   SELECT FROM flywheel.task_results b WHERE b.company_id=e.company_id AND b.task_id=e.task_id AND b.result_key=e.result_key
     AND b.work_product_id=e.work_product_id AND b.binding_kind=e.kind AND b.referenced_revision_id IS NOT DISTINCT FROM e.pin);
 IF ids IS NOT NULL THEN RAISE EXCEPTION 'Conflicting task result bindings: %',ids; END IF;
 SELECT string_agg(s.output_id::text,', ') INTO ids FROM binding_sources s WHERE NOT EXISTS (
   SELECT FROM flywheel.work_product_revision_sources e WHERE e.output_revision_id=s.output_id
     AND e.company_id=s.company_id AND e.ordinal=s.ordinal AND e.source_revision_id=s.source_id);
 IF ids IS NOT NULL THEN RAISE EXCEPTION 'Conflicting provenance on output revisions: %',ids; END IF;
END $$;
--> statement-breakpoint
DROP FUNCTION pg_temp.result_json(text);
