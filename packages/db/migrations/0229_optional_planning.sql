ALTER TABLE "flywheel"."business_functions" ADD COLUMN "optional_planning" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Only the reviewed installer emitted this creation event. Empty kickoff paths alone are ambiguous.
UPDATE flywheel.business_functions f SET optional_planning = true
WHERE f.plan_accepted_at IS NULL AND EXISTS (
  SELECT 1 FROM flywheel.tasks t JOIN flywheel.task_activity a ON a.task_id = t.id AND a.company_id = t.company_id
  WHERE t.business_function_id = f.id AND t.company_id = f.company_id
    AND a.kind = 'created' AND a.data->>'assignmentMode' = 'delivery-v1'
);
--> statement-breakpoint
-- The old plan gate kept inherited schedules dormant. Do not start them on upgrade.
UPDATE flywheel.routine_triggers tr SET enabled = false, next_due_at = NULL
FROM flywheel.routines r JOIN flywheel.business_functions f ON f.id = r.business_function_id
WHERE tr.routine_id = r.id AND f.optional_planning AND r.created_by_kind = 'system'
  AND r.kept_key IS NULL AND tr.kind = 'schedule' AND tr.enabled
  AND tr.created_at = r.created_at;
