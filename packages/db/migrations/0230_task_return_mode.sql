-- contract: 0.1.1-next.313
-- Stop admissions and drain old workers first. An operator can pre-stage the nullable
-- column and record verified exceptions before retrying. See engineering/delegation-upgrade.md.
ALTER TABLE flywheel.tasks ADD COLUMN IF NOT EXISTS return_mode text;
--> statement-breakpoint
LOCK TABLE flywheel.agent_wakeup_requests IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
DECLARE unresolved text;
BEGIN
  SELECT string_agg(id::text, ', ' ORDER BY id) INTO unresolved
  FROM flywheel.agent_wakeup_requests w
  WHERE (w.status IN ('pending','deferred') OR (w.status = 'claimed' AND NOT EXISTS (
    SELECT 1 FROM flywheel.runs r WHERE r.id = w.run_id AND r.company_id = w.company_id
      AND r.wake_id = w.id AND r.status IN ('completed','failed','cancelled'))))
    AND (payload ?| ARRAY['filedTask','filedTasks'] OR idempotency_key LIKE '%:filed:%');
  IF unresolved IS NOT NULL THEN
    RAISE EXCEPTION 'Drain legacy delegation wakes before cutover: %', unresolved;
  END IF;

  -- A pre-staged successor must not turn the structural tree into a cycle.
  WITH RECURSIVE ancestry(id, next_id, path, cycle) AS (
    SELECT id, parent_task_id, ARRAY[id], false FROM flywheel.tasks
    WHERE parent_task_id IS NOT NULL AND status NOT IN ('done','cancelled')
    UNION ALL
    SELECT a.id, p.parent_task_id, a.path || p.id, p.id = ANY(a.path)
    FROM ancestry a JOIN flywheel.tasks p ON p.id = a.next_id WHERE NOT a.cycle
  )
  SELECT string_agg(id::text, ', ' ORDER BY id) INTO unresolved FROM ancestry WHERE cycle;
  IF unresolved IS NOT NULL THEN
    RAISE EXCEPTION 'Resolve delegation cycle before cutover: %', unresolved;
  END IF;

  -- The prior admission gate counted every child of a live parent, including
  -- human-owned and unassigned coordinators. Keep that obligation in scope.
  UPDATE flywheel.tasks c SET return_mode = 'parent'
  FROM flywheel.tasks p
  WHERE c.return_mode IS NULL AND c.status NOT IN ('done','cancelled') AND c.parent_task_id = p.id AND c.company_id = p.company_id
    AND p.status NOT IN ('done','cancelled')
    AND (p.business_function_id IS NULL OR c.business_function_id IS NULL OR p.business_function_id = c.business_function_id)
    AND (p.team_id IS NULL OR c.team_id IS NULL OR p.team_id = c.team_id);

  SELECT string_agg(c.id::text, ', ' ORDER BY c.id) INTO unresolved
  FROM flywheel.tasks c
  WHERE c.status NOT IN ('done','cancelled') AND (
    (c.return_mode IS NULL AND (c.parent_task_id IS NOT NULL OR
      (c.created_by_kind = 'agent' AND (c.assignee_kind IS DISTINCT FROM 'agent' OR c.created_by_id IS DISTINCT FROM c.assignee_id)
       AND NOT c.waits_for_stage)))
    OR (c.return_mode = 'parent' AND NOT EXISTS (
      SELECT 1 FROM flywheel.tasks p WHERE p.id = c.parent_task_id AND p.company_id = c.company_id
        AND p.status NOT IN ('done','cancelled')
        AND (p.business_function_id IS NULL OR c.business_function_id IS NULL OR p.business_function_id = c.business_function_id)
        AND (p.team_id IS NULL OR c.team_id IS NULL OR p.team_id = c.team_id))));
  IF unresolved IS NOT NULL THEN
    RAISE EXCEPTION 'Resolve active delegation destinations before cutover: %', unresolved;
  END IF;
END $$;
--> statement-breakpoint
-- No pending return for historical closures. Reopening ambiguous legacy work
-- requires a new routing decision. Leave creation history and queue data intact.
UPDATE flywheel.tasks SET return_mode = 'record' WHERE return_mode IS NULL;
--> statement-breakpoint
ALTER TABLE flywheel.tasks
  ALTER COLUMN return_mode SET DEFAULT 'record',
  ALTER COLUMN return_mode SET NOT NULL,
  ADD CONSTRAINT tasks_return_mode_check CHECK (return_mode = 'record' OR (return_mode = 'parent' AND parent_task_id IS NOT NULL));
