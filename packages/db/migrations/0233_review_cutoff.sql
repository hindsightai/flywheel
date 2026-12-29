-- One-time conversion. Do not rewrite any delivery document or historical pin.
-- Reproduce the old JSON.stringify tuple exactly, without normalizing whitespace in user text.
WITH live AS (
  SELECT t.id, t.company_id, t.assignee_id,
    '[' || to_json(t.title)::text || ',' || coalesce(to_json(t.description)::text,'null') || ',' AS prefix,
    coalesce(',{"id":"' || attempt.id || '"}', '') || ']' AS suffix,
    r.body::jsonb->>'direction' AS bound
  FROM flywheel.tasks t
  JOIN flywheel.documents d ON d.owner_id=t.id AND d.company_id=t.company_id
    AND d.owner_kind='task' AND d.key='assignment-review-v1'
  JOIN flywheel.document_revisions r ON r.id=d.current_revision_id
  LEFT JOIN LATERAL (
    SELECT a.id FROM flywheel.task_activity a WHERE a.task_id=t.id AND a.company_id=t.company_id
      AND a.kind='status_changed' AND a.data->>'before'='done' ORDER BY a.id DESC LIMIT 1
  ) attempt ON true
  WHERE t.status NOT IN ('done','cancelled')
    AND NOT EXISTS (SELECT FROM flywheel.task_activity a WHERE a.task_id=t.id AND a.kind='assignment_direction')
), turns AS (
  SELECT l.id, c.id AS turn_id, c.task_id, c.created_at, c.task_id=l.id AS direct,
    '{"id":"' || c.id || '","body":' || to_json(c.body)::text || '}' AS part,
    EXISTS (SELECT 1 FROM flywheel.task_comments a WHERE a.task_id=c.task_id AND a.reply_to=c.id
      AND a.author_kind='agent' AND a.author_id=l.assignee_id AND a.mail_kind='final' AND a.source_trust IS NULL) AS answered
  FROM live l JOIN flywheel.task_comments c ON c.company_id=l.company_id AND c.author_kind='user'
  WHERE c.task_id=l.id OR (c.source_trust IS NULL AND EXISTS (
    SELECT 1 FROM flywheel.inbox_subjects s JOIN flywheel.tasks t ON t.id=s.task_id
    WHERE s.company_id=l.company_id AND s.assignment_id=l.id AND s.task_id=c.task_id
      AND s.user_id=c.author_id AND t.conversation_agent_id=l.assignee_id))
), inputs AS (
  SELECT id, '[' || coalesce(string_agg(part,',' ORDER BY turn_id) FILTER (WHERE direct),'') || ']' ||
    coalesce(',[' || string_agg(part,',' ORDER BY created_at,turn_id) FILTER (WHERE NOT direct) || ']','') AS transcript
  FROM turns GROUP BY id
), checked AS (
  SELECT l.*, encode(sha256(convert_to(prefix || '[]' || suffix,'UTF8')),'hex') AS cutoff,
    bound = encode(sha256(convert_to(prefix || transcript || suffix,'UTF8')),'hex') AS matched
  FROM live l JOIN inputs USING (id)
)
INSERT INTO flywheel.task_activity(id, company_id, task_id, kind, data)
SELECT gen_random_uuid(),company_id,id,'assignment_direction'::flywheel.task_activity_kind,
  CASE WHEN matched THEN jsonb_build_object('cutoff',cutoff,'bound',bound)
    ELSE jsonb_build_object('assignmentEffect','amend','reconcile',true) END
FROM checked
UNION ALL
SELECT gen_random_uuid(),c.company_id,c.id,'assignment_direction'::flywheel.task_activity_kind,
  CASE WHEN t.answered THEN jsonb_build_object('assignmentEffect','addressed','turnId',t.turn_id,'thread',t.task_id)
    ELSE jsonb_build_object('pendingTurnId',t.turn_id) END
FROM checked c JOIN turns t ON t.id=c.id;
--> statement-breakpoint
-- Before the first review there is no digest to convert. Only the original
-- recipient's single trusted final can prove settlement on a private subject.
WITH eligible AS (
  SELECT t.company_id, t.id, t.assignee_id, s.task_id AS thread, c.id AS turn_id
  FROM flywheel.tasks t
  JOIN flywheel.inbox_subjects s ON s.company_id=t.company_id AND s.assignment_id=t.id
  JOIN flywheel.tasks m ON m.company_id=s.company_id AND m.id=s.task_id
    AND m.conversation_agent_id=t.assignee_id
    AND (m.conversation_user_id IS NULL OR m.conversation_user_id=s.user_id)
  JOIN flywheel.task_comments c ON c.company_id=s.company_id AND c.task_id=s.task_id
    AND c.author_kind='user' AND c.author_id=s.user_id AND c.source_trust IS NULL
    AND c.reply_to IS NULL AND c.mail_kind IS DISTINCT FROM 'reviewed_question'
  JOIN flywheel.task_activity origin ON origin.company_id=t.company_id AND origin.task_id=t.id AND origin.kind='created'
  LEFT JOIN LATERAL (
    SELECT a.created_at, a.data->>'commentId' AS comment_id
    FROM flywheel.task_activity a WHERE a.company_id=t.company_id AND a.task_id=t.id
      AND a.kind='status_changed' AND a.data->>'before' IN ('done','cancelled')
      AND a.data->>'after' NOT IN ('done','cancelled')
    ORDER BY a.created_at DESC, a.id DESC LIMIT 1
  ) attempt ON true
  WHERE t.assignee_kind='agent' AND t.status NOT IN ('done','cancelled')
    AND (origin.data @> '{"directAssignment":true,"assignmentMode":"delivery-v1"}'
      OR (NOT (origin.data ? 'assignmentMode') AND EXISTS (
        SELECT FROM flywheel.task_results p
        JOIN flywheel.task_results r ON r.company_id=p.company_id AND r.work_product_id=p.work_product_id
        JOIN flywheel.tasks coordinator ON coordinator.company_id=r.company_id AND coordinator.id=r.task_id
        WHERE p.company_id=t.company_id AND p.task_id=t.id AND p.binding_kind='producer'
          AND r.binding_kind='reference' AND coordinator.status='done')))
    AND NOT EXISTS (SELECT FROM flywheel.documents d WHERE d.company_id=t.company_id
      AND d.owner_kind='task' AND d.owner_id=t.id AND d.key='assignment-review-v1')
    AND NOT EXISTS (SELECT FROM flywheel.task_activity a WHERE a.company_id=t.company_id
      AND a.task_id=s.task_id AND a.kind='created' AND a.actor_kind='user'
      AND a.data @> '{"requireAcceptance":true}' AND s.origin=c.id)
    AND (attempt.created_at IS NULL OR c.created_at >= attempt.created_at OR c.id::text=attempt.comment_id
      OR EXISTS (SELECT FROM flywheel.task_activity a WHERE a.company_id=t.company_id AND a.task_id=t.id
        AND a.kind='assignment_direction' AND a.data->>'pendingTurnId'=c.id::text))
    AND NOT EXISTS (SELECT FROM flywheel.task_activity a WHERE a.company_id=t.company_id AND a.task_id=t.id
      AND a.kind='assignment_direction' AND a.data->>'turnId'=c.id::text AND a.data ? 'assignmentEffect')
)
INSERT INTO flywheel.task_activity(id, company_id, task_id, kind, data)
SELECT gen_random_uuid(), e.company_id, e.id, 'assignment_direction',
  jsonb_build_object('assignmentEffect','addressed','thread',e.thread,'turnId',e.turn_id,'replyId',min(r.id::text))
FROM eligible e
JOIN flywheel.task_comments r ON r.company_id=e.company_id AND r.task_id=e.thread
  AND r.reply_to=e.turn_id AND r.mail_kind='final' AND r.author_kind='agent'
GROUP BY e.company_id, e.id, e.thread, e.turn_id, e.assignee_id
HAVING count(*)=1 AND bool_and(r.author_id=e.assignee_id AND r.source_trust IS NULL);
