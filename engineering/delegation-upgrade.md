# Delegation upgrade for migration 0230

Restore a baseline backup into an isolated database. Keep the original deployment and its queue on the old reader until each unresolved row has a verified disposition. The following report reads the baseline or an expanded copy. Save its output with the backup and compare the same task and wake IDs after the rehearsal.

```sql
BEGIN READ ONLY;

SELECT c.company_id, c.id, c.identifier, c.created_by_id, c.created_by_run_id,
       c.status, c.assignee_kind, c.assignee_id, c.parent_task_id,
       p.status AS parent_status, p.assignee_kind AS parent_owner_kind,
       p.assignee_id AS parent_owner_id, c.due_date, c.starts_at,
       CASE WHEN p.status NOT IN ('done','cancelled') AND p.assignee_kind = 'agent'
            THEN p.id END AS old_task_destination,
       CASE WHEN c.created_by_kind = 'agent' AND c.assignee_kind = 'agent'
                 AND c.created_by_id <> c.assignee_id
                 AND (p.id IS NULL OR p.status IN ('done','cancelled')
                      OR p.assignee_kind IS DISTINCT FROM 'agent')
            THEN c.created_by_id END AS possible_legacy_filer,
       CASE WHEN to_jsonb(c)->>'return_mode' IS NOT NULL THEN to_jsonb(c)->>'return_mode'
            WHEN p.status NOT IN ('done','cancelled')
                 AND (p.team_id IS NULL OR c.team_id IS NULL OR p.team_id = c.team_id)
                 AND (p.business_function_id IS NULL OR c.business_function_id IS NULL
                      OR p.business_function_id = c.business_function_id) THEN 'parent'
            WHEN c.parent_task_id IS NOT NULL THEN 'resolve parent'
            WHEN c.created_by_kind = 'agent' AND NOT c.waits_for_stage
                 AND (c.assignee_kind IS DISTINCT FROM 'agent'
                      OR c.created_by_id IS DISTINCT FROM c.assignee_id) THEN 'resolve intent'
            ELSE 'record' END AS proposed_mode
FROM flywheel.tasks c LEFT JOIN flywheel.tasks p
  ON p.id = c.parent_task_id AND p.company_id = c.company_id
WHERE c.status NOT IN ('done','cancelled')
ORDER BY c.company_id, c.id;

SELECT w.company_id, w.id, w.agent_id, w.task_id, w.reason, w.status, w.run_id,
       r.status AS run_status, w.not_before, w.refused_code, w.idempotency_key,
       CASE WHEN w.status = 'claimed' AND r.status IN ('completed','failed','cancelled')
              THEN 'history'
            WHEN w.payload ?| ARRAY['filedTask','filedTasks'] OR w.idempotency_key LIKE '%:filed:%'
              THEN 'drain with old reader'
            ELSE 'preserve' END AS action
FROM flywheel.agent_wakeup_requests w LEFT JOIN flywheel.runs r
  ON r.id = w.run_id AND r.company_id = w.company_id AND r.wake_id = w.id
WHERE w.status IN ('pending','deferred','claimed')
ORDER BY w.company_id, w.id;

ROLLBACK;
```

Open, scoped children keep the previous admission obligation. A human or unassigned coordinator receives no automatic run. A top-level task created by an agent for someone else needs review, including an unassigned task. The previous filer was only a possible recipient because stage transitions and inferred successors could suppress that wake. Check the original instructions, activity and actual successor. Never pick an unrelated task from the same run.

For a verified exception, add the nullable column with `ALTER TABLE flywheel.tasks ADD COLUMN IF NOT EXISTS return_mode text` on the isolated copy. Under a transaction, lock the organization and the affected tasks. Check the expected previous parent, company, function, team and ancestry. A verified successor takes the entire set of outstanding returns with its ID as parent and mode `parent`. Verified independent work keeps its structural link with mode `record`. Append a `parent_changed` activity per decision naming the operator, previous and new parent, mode and evidence. Preserve the creation event. Do not assign a default to unresolved rows. Rerun the report and migration. The migration aborts on unresolved destinations, parent cycles and undrained legacy wakes, and leaves timers and refusal history unchanged. Historical closures receive no new wake. Ambiguous historical work needs a new explicit routing decision when reopened.

At deployment, stop admissions, drain or revoke affected executions with the old reader, and reconcile changes since rehearsal. Apply only verified decisions, repeat the report and apply migration 0230. Switch the task writer, scheduler, prompt reader and workers together. Check task and wake IDs, due times, current owners and outstanding return sets against the rehearsal. A second migration run must do nothing.

Before any new writes, the previous deployment can resume. Once new routing decisions exist, stop admissions and use a release that understands them. Never run both schedulers, replay external actions, or restore a rehearsal backup over production.
