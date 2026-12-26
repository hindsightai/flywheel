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
