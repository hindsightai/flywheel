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
-- Bind historical outputs only when the creation task, workflow and any
-- existing pins agree. External references remain untouched for rollback.
WITH candidates AS (
 SELECT w.company_id, t.id AS task_id, w.id AS work_product_id,
 CASE
   WHEN w.external_ref LIKE 'delivery-v1/%' AND t.work_product_id IS NULL
     AND t.conversation_agent_id IS NULL AND t.business_function_id=w.business_function_id
     THEN substr(w.external_ref,13)
   WHEN w.external_ref LIKE 'assignment-result:%' AND t.work_product_id IS NOT NULL
     AND EXISTS (SELECT FROM flywheel.work_products p WHERE p.id=t.work_product_id
       AND p.company_id=w.company_id AND p.type_id=w.type_id AND p.business_function_id=w.business_function_id)
     THEN substr(w.external_ref,19)
   WHEN w.external_ref LIKE 'inbox-result:%' AND t.conversation_agent_id=w.created_by_id
     AND t.work_product_id IS NULL THEN substr(w.external_ref,14)
 END AS result_key
 FROM flywheel.work_products w
 JOIN flywheel.tasks t ON t.company_id=w.company_id AND t.id=w.created_by_task_id
 JOIN flywheel.deliverable_types dt ON dt.id=w.type_id AND dt.completed_by='internal_assignment'
 LEFT JOIN flywheel.documents d ON d.company_id=w.company_id AND d.owner_kind='work_product'
    AND d.owner_id=w.id AND d.key='deliverable'
 WHERE w.source='agent' AND w.created_by_kind='agent'
   AND (d.current_revision_id IS NULL OR EXISTS (SELECT FROM flywheel.document_revisions r
     WHERE r.company_id=w.company_id AND r.document_id=d.id AND r.id=d.current_revision_id))
   AND (w.approved_revision_id IS NULL OR EXISTS (SELECT FROM flywheel.document_revisions r
     WHERE r.company_id=w.company_id AND r.document_id=d.id AND r.id=w.approved_revision_id))
), classified AS (
 SELECT *, count(*) OVER (PARTITION BY company_id, task_id, result_key) AS matches FROM candidates
)
INSERT INTO flywheel.task_results (company_id, task_id, result_key, work_product_id, binding_kind)
SELECT company_id, task_id, result_key, work_product_id, 'producer' FROM classified
WHERE matches=1 AND result_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$' ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- A parent link needs proof from an actual receipt for this exact child pin.
INSERT INTO flywheel.task_results (company_id,task_id,result_key,work_product_id,binding_kind,referenced_revision_id)
SELECT DISTINCT b.company_id,p.id,'ref-'||left(encode(sha256(convert_to(
  '["'||t.id::text||'","'||b.result_key||'"]','UTF8')),'hex'),48),w.id,'reference',w.approved_revision_id
FROM flywheel.task_results b
JOIN flywheel.work_products w ON w.company_id=b.company_id AND w.id=b.work_product_id
JOIN flywheel.tasks t ON t.company_id=b.company_id AND t.id=b.task_id AND t.business_function_id=w.business_function_id
JOIN flywheel.tasks p ON p.id=t.parent_task_id AND p.company_id=t.company_id AND p.business_function_id=t.business_function_id
JOIN flywheel.inbox_subjects s ON s.company_id=p.company_id AND s.assignment_id=p.id
JOIN flywheel.task_comments c ON c.company_id=s.company_id AND c.task_id=s.task_id
CROSS JOIN LATERAL jsonb_array_elements(c.delivered_work) item
WHERE b.binding_kind='producer' AND t.conversation_agent_id IS NULL AND t.conversation_user_id IS NULL
 AND NOT EXISTS (SELECT FROM flywheel.inbox_subjects m WHERE m.task_id=t.id)
 AND w.stop_reason IS NULL AND w.sent_out_at IS NULL AND w.closed_at IS NOT NULL
 AND item->>'workProductId'=w.id::text AND item->>'revisionId'=w.approved_revision_id::text
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Only the spec revision named by an accepted review can attest to that output revision.
INSERT INTO flywheel.work_product_revision_sources (company_id,output_revision_id,ordinal,source_revision_id)
SELECT DISTINCT b.company_id,r.id,src.n-1,sr.id
FROM flywheel.task_results b
JOIN flywheel.documents d ON d.company_id=b.company_id AND d.owner_kind='task' AND d.owner_id=b.task_id AND d.key='assignment-review-v1'
JOIN flywheel.document_revisions v ON v.document_id=d.id AND v.company_id=d.company_id
JOIN flywheel.documents sd ON sd.company_id=d.company_id AND sd.owner_kind='task' AND sd.owner_id=d.owner_id AND sd.key='assignment-delivery-v1'
JOIN flywheel.document_revisions spec ON spec.document_id=sd.id AND spec.company_id=d.company_id
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN v.body LIKE '{%' AND d.key='assignment-review-v1' THEN v.body::jsonb->'inventory' END) item
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN spec.body LIKE '{%' AND sd.key='assignment-delivery-v1' THEN spec.body::jsonb->'spec'->'outputs' END) output
CROSS JOIN LATERAL jsonb_array_elements_text(output->'sourceRevisionIds') WITH ORDINALITY src(id,n)
JOIN flywheel.documents wd ON wd.owner_id=b.work_product_id AND wd.owner_kind='work_product' AND wd.company_id=b.company_id AND wd.key='deliverable'
JOIN flywheel.document_revisions r ON r.document_id=wd.id AND r.company_id=b.company_id AND r.id::text=item->>'revisionId'
JOIN flywheel.documents source ON source.owner_id=b.task_id AND source.owner_kind='task' AND source.company_id=b.company_id
JOIN flywheel.document_revisions sr ON sr.document_id=source.id AND sr.company_id=b.company_id AND sr.id::text=src.id
WHERE b.binding_kind='producer' AND v.body::jsonb->>'status'='accepted' AND spec.id::text=v.body::jsonb->>'specRevisionId'
 AND item->>'workProductId'=b.work_product_id::text AND item->>'key'=b.result_key AND output->>'key'=b.result_key
ON CONFLICT DO NOTHING;
