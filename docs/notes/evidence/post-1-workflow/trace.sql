-- Read-only decision trace for the five Post 1 inbox threads. Times in UTC.
BEGIN TRANSACTION READ ONLY;
SET LOCAL TIME ZONE 'UTC';

SELECT t.identifier, t.created_by_run_id AS creating_run,
       i.source_run_id AS requesting_run, i.created_at AS asked,
       i.status, i.resolved_at, i.idempotency_key,
       i.payload->'effect' AS effect, i.payload->>'revisionId' AS pinned,
       a.thread_id, a.review->>'revisionNumber' AS version,
       a.reviewed_document->>'revisionId' AS attached_pin,
       o.gate_key, o.status AS obligation_status, t.work_product_id
FROM hindsight_os.request_thread_attempts a
JOIN hindsight_os.task_interactions i ON a.source_id = i.id::text
JOIN hindsight_os.tasks t ON t.id = i.task_id
LEFT JOIN hindsight_os.request_review_obligations o ON o.interaction_id = i.id
WHERE a.thread_id::text IN (
  '01a26262-95df-744d-b078-bb82963ba942',
  '01a26269-7b8e-77e8-9506-956ddff3ced1',
  '01a2626a-0f6b-7612-93fb-415b584ffc37',
  '01a26897-b974-7448-84d5-3886d93babca',
  '01a268d0-4fcd-77c8-b0c8-c70aead03d9f'
)
ORDER BY asked;

SELECT identifier, title, parent_task_id, work_product_id, created_at, status
FROM hindsight_os.tasks
WHERE identifier IN ('MYORGA-887', 'MYORGA-888', 'MYORGA-892', 'MYORGA-893',
                     'MYORGA-906', 'MYORGA-939')
ORDER BY created_at;
-- Match the result inside the run. Tool-call identifiers alone are insufficient.
SELECT u.run_id, u.created_at, u.data->>'tool' AS tool,
       u.data->'input'->>'taskId' AS target_task,
       u.data->'input'->>'status' AS requested_status,
       r.data->>'isError' AS failed,
       r.data->>'content' LIKE '%The reviewed work was closed%' AS refused_closed_review
FROM hindsight_os.run_events u
JOIN hindsight_os.run_events r ON r.run_id = u.run_id
 AND r.kind = 'tool_result' AND r.data->>'id' = u.data->>'id'
WHERE u.kind = 'tool_use' AND u.run_id IN (
  '01a26260-83d3-7014-b5f9-eaa03d357f35',
  '01a26261-8be4-774f-87c1-8024d1481c77',
  '01a26267-bd74-73e9-8a50-9d538a926d85',
  '01a26268-3e7b-756f-888a-e8324838b54d'
)
ORDER BY u.created_at;

-- Compare decision payloads to historical bodies without exporting the article.
SELECT a.thread_id, r.revision_number AS matching_body_revision,
       i.payload->'subject'->>'documentId' AS claimed_document
FROM hindsight_os.request_thread_attempts a
JOIN hindsight_os.task_interactions i ON a.source_id = i.id::text
JOIN hindsight_os.document_revisions r ON i.payload->'subject'->>'body' = r.body
WHERE r.document_id = '01a2612f-02a4-7365-a159-35ebf74b4dbb'
  AND a.thread_id IN ('01a26262-95df-744d-b078-bb82963ba942',
                      '01a26897-b974-7448-84d5-3886d93babca')
ORDER BY a.thread_id, r.revision_number;
ROLLBACK;
