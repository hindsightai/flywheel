-- These installed publication counters previously shared the send-out binding with handoff counters.
-- Keep custom definitions and delivery measures intact. Past recorded readings remain in the audit trail.
UPDATE hindsight_os.measures m
SET source_binding = jsonb_set(m.source_binding, '{capability}', '"publications_confirmed"')
WHERE m.source = 'count' AND m.created_by_kind IS NULL AND m.definition_version = 1
  AND m.source_binding = '{"capability":"deliverables_sent"}'::jsonb
  AND m.key IN ('articles-published', 'battlecards-published', 'long-form-pieces-published',
                'pages-published', 'posts-published', 'social-posts-published', 'source-pages-published')
  AND EXISTS (SELECT 1 FROM hindsight_os.deliverable_types t
              WHERE t.business_function_id = m.business_function_id AND t.company_id = m.company_id
                AND t.is_deliverable AND t.completed_by = 'publish');
