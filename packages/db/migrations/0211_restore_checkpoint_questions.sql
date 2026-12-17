-- The checkpoint writer used the task effect as the thread title. Restore the submitted
-- question when its run and delivery key identify it. Preserve every message and decision.
WITH checkpoints AS (
  SELECT DISTINCT ON (t.id) t.id, t.company_id, a.review->>'title' AS title,
    m.delivery_key, i.source_run_id
  FROM flywheel.request_threads t
  JOIN flywheel.request_thread_attempts a ON a.thread_id = t.id
  JOIN flywheel.request_thread_messages m ON m.id = a.message_id
  JOIN flywheel.task_interactions i ON a.source_kind = 'interaction' AND a.source_id = i.id::text
    AND i.company_id = t.company_id
  WHERE i.payload #>> '{reviewScope,kind}' = 'product_checkpoint'
    AND a.review->>'effectKind' = 'complete_task'
    AND t.subject = left('Approve task completion · ' || (a.review->>'title'), 200)
  ORDER BY t.id, m.sequence DESC
)
UPDATE flywheel.request_threads t
SET subject = left(coalesce((
    SELECT trim(e.data #>> '{input,draft,subject}')
    FROM flywheel.run_events e
    WHERE e.company_id = c.company_id AND e.run_id = c.source_run_id AND e.kind = 'tool_use'
      AND e.data #>> '{input,draft,deliveryKey}' = c.delivery_key::text
      AND nullif(trim(e.data #>> '{input,draft,subject}'), '') IS NOT NULL
    ORDER BY e.seq DESC LIMIT 1
  ), 'Review ' || c.title), 200)
FROM checkpoints c WHERE c.id = t.id;
