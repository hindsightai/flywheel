-- Run with psql -X -v ON_ERROR_STOP=1 while workers are drained, after 0235.
-- Default is inspection only. Set -v apply=1 to commit after reviewing unresolved IDs.
BEGIN;
SET LOCAL search_path = flywheel, public;
LOCK TABLE work_products IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM runs WHERE status IN ('running','queued','scheduled_retry')) THEN
    RAISE EXCEPTION 'Drain active writers before reconciling deliveries';
  END IF;
  IF EXISTS (SELECT FROM work_products WHERE (first_delivered_at IS NULL) <> (first_delivered_revision_id IS NULL)) THEN
    RAISE EXCEPTION 'Partial first delivery pin';
  END IF;
END $$;

-- Rank before validating. A later correction must never substitute for an invalid first receipt.
CREATE TEMP TABLE release_audit ON COMMIT DROP AS
WITH links AS (
  SELECT c.company_id, c.task_id, c.created_at, link->>'workProductId' AS product,
         link->>'revisionId' AS revision,
         dense_rank() OVER (PARTITION BY c.company_id, link->>'workProductId' ORDER BY c.created_at) AS sequence
  FROM task_comments c CROSS JOIN LATERAL jsonb_array_elements(c.delivered_work) link
  WHERE c.delivered_work IS NOT NULL
), first_links AS (
  SELECT *, count(*) OVER (PARTITION BY company_id, product) AS candidates FROM links WHERE sequence = 1
)
SELECT w.company_id, w.id, l.created_at, v.id AS revision_id
FROM work_products w
JOIN deliverable_types t ON t.id=w.type_id AND t.company_id=w.company_id
JOIN tasks p ON p.id=w.created_by_task_id AND p.company_id=w.company_id
JOIN task_results b ON b.company_id=w.company_id AND b.task_id=p.id AND b.work_product_id=w.id AND b.binding_kind='producer'
LEFT JOIN first_links l ON l.company_id=w.company_id AND l.product=w.id::text AND l.candidates=1
LEFT JOIN inbox_subjects s ON s.company_id=w.company_id AND s.task_id=l.task_id
LEFT JOIN task_results delivered ON delivered.company_id=w.company_id AND delivered.task_id=s.assignment_id AND delivered.work_product_id=w.id
LEFT JOIN documents d ON d.company_id=w.company_id AND d.owner_kind='work_product' AND d.owner_id=w.id AND d.key='deliverable'
LEFT JOIN document_revisions v ON v.company_id=w.company_id AND v.document_id=d.id AND v.id::text=l.revision
  AND v.created_at<=l.created_at AND delivered.task_id IS NOT NULL
WHERE t.completed_by='internal_assignment' AND w.final_policy_id IS NULL AND w.stop_reason IS NULL
  AND p.work_product_id IS NULL AND p.conversation_agent_id IS NULL AND w.closed_at IS NOT NULL
  AND w.first_delivered_at IS NULL;
SELECT company_id, id AS unresolved_product FROM release_audit WHERE revision_id IS NULL ORDER BY company_id,id;
-- One ambiguous item holds its whole organization.
UPDATE work_products w SET first_delivered_at=a.created_at, first_delivered_revision_id=a.revision_id
FROM release_audit a WHERE w.id=a.id AND w.company_id=a.company_id AND w.first_delivered_at IS NULL
  AND NOT EXISTS (SELECT FROM release_audit missing WHERE missing.company_id=a.company_id AND missing.revision_id IS NULL);
\if :{?apply}
\if :apply
COMMIT;
\else
ROLLBACK;
\endif
\else
ROLLBACK;
\endif
