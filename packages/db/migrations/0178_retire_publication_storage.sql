-- contract: 0.1.2
-- The previous runtime may still write this table. Keep the verified input stable until DROP commits.
LOCK TABLE hindsight_os.youtube_publications IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
ALTER TABLE hindsight_os.work_product_evidence ADD COLUMN source_record jsonb;
--> statement-breakpoint
SET LOCAL TIME ZONE 'UTC';
--> statement-breakpoint
-- The A fallback checked all terminal stages of each installed channel's short-video type,
-- even when the team had never published or had renamed its Upload stage.
LOCK TABLE hindsight_os.business_functions, hindsight_os.deliverable_types, hindsight_os.pipeline_stages,
  hindsight_os.pipeline_transitions, hindsight_os.final_stage_policies, hindsight_os.work_products IN SHARE MODE;
--> statement-breakpoint
DO $$
DECLARE
  uncovered record;
BEGIN
  SELECT t.id AS type_id, f.id AS function_id, stage.key AS stage_key INTO uncovered
  FROM hindsight_os.deliverable_types t
  JOIN hindsight_os.business_functions f ON f.id = t.business_function_id AND f.company_id = t.company_id
  LEFT JOIN LATERAL (
    SELECT s.id, s.key FROM hindsight_os.pipeline_stages s
    WHERE s.company_id = t.company_id AND s.pipeline_id = t.pipeline_id
      AND CASE WHEN EXISTS (SELECT FROM hindsight_os.pipeline_transitions edge WHERE edge.pipeline_id = s.pipeline_id)
        THEN NOT EXISTS (
          SELECT FROM hindsight_os.pipeline_transitions edge
          JOIN hindsight_os.pipeline_stages later ON later.id = edge.to_stage_id AND later.pipeline_id = s.pipeline_id
          WHERE edge.pipeline_id = s.pipeline_id AND edge.from_stage_id = s.id
            AND (later.position, later.key) > (s.position, s.key)
        ) ELSE s.is_terminal END
  ) stage ON TRUE
  WHERE t.key = 'short-video' AND f.solution_key = 'run-a-youtube-channel'
    AND (stage.id IS NULL OR NOT EXISTS (
      SELECT FROM hindsight_os.final_stage_policies policy
      JOIN hindsight_os.evidence_type_versions v ON v.id = policy.evidence_version_id AND v.company_id = t.company_id
      JOIN hindsight_os.evidence_types et ON et.id = v.evidence_type_id AND et.business_function_id = f.id AND et.company_id = t.company_id
      WHERE policy.company_id = t.company_id AND policy.type_id = t.id AND policy.stage_id = stage.id
    ) OR EXISTS (
      SELECT FROM hindsight_os.work_products w
      WHERE w.type_id = t.id AND w.stage_id = stage.id AND w.sent_out_at IS NULL AND w.closed_at IS NULL
        AND w.final_policy_id IS NOT NULL AND NOT EXISTS (
          SELECT FROM hindsight_os.final_stage_policies pinned
          WHERE pinned.id = w.final_policy_id AND pinned.company_id = t.company_id AND pinned.type_id = t.id AND pinned.stage_id = stage.id
        )
    ))
  ORDER BY t.id, stage.key LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('Publication storage retirement refused: work type %s in function %s lacks usable evidence coverage for final stage %s.',
        uncovered.type_id, uncovered.function_id, coalesce(uncovered.stage_key, '(not defined)')),
      HINT = 'In release A, configure the work type pipeline and bind an evidence policy for each final stage. Reconcile open work pins and run work-model verify before retrying.';
  END IF;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE
  missing_work uuid;
BEGIN
  SELECT p.work_product_id INTO missing_work
  FROM hindsight_os.youtube_publications p
  WHERE NOT EXISTS (
    SELECT 1
    FROM hindsight_os.work_product_evidence e
    JOIN hindsight_os.work_products w
      ON w.id = e.work_product_id AND w.company_id = e.company_id AND w.business_function_id = e.business_function_id
    JOIN hindsight_os.final_stage_policies policy
      ON policy.id = e.policy_id AND policy.type_id = w.type_id AND policy.company_id = e.company_id
    JOIN hindsight_os.evidence_type_versions v ON v.id = policy.evidence_version_id AND v.company_id = e.company_id
    JOIN hindsight_os.evidence_types t
      ON t.id = v.evidence_type_id AND t.company_id = e.company_id AND t.business_function_id = w.business_function_id
    JOIN hindsight_os.runs r
      ON r.id = e.run_id AND r.company_id = e.company_id AND r.agent_id = e.actor_id AND r.task_id = e.task_id
    WHERE e.company_id = p.company_id
      AND e.work_product_id = p.work_product_id
      AND e.idempotency_key = 'legacy:youtube_publications:' || p.work_product_id::text
      AND e.reporter = 'legacy_agent_observation'
      AND e.revision_id = p.revision_id
      AND e.task_id = p.source_task_id
      AND e.run_id = p.source_run_id
      AND e.observed_at = p.observed_at
      AND e.note = p.evidence
      AND e.target = jsonb_build_object('channelId', p.channel_id, 'videoId', p.video_id)
      AND e.values = e.target || jsonb_build_object('visibility', p.visibility)
        || CASE WHEN p.visibility <> 'scheduled' OR p.release_at IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
          'scheduledFor', to_char(p.release_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) END
  )
  ORDER BY p.work_product_id LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('Publication storage retirement refused: work product %s has no exact converted observation.', missing_work),
      HINT = 'Use release A and run hindsight-os work-model dry-run, apply and verify for the affected organization before retrying this upgrade. Your original rows are preserved.';
  END IF;
END;
$$;
--> statement-breakpoint
-- The column addition already holds ACCESS EXCLUSIVE on evidence. Only this transaction can
-- write while the history trigger is suspended. Any failure rolls back both data and trigger changes.
ALTER TABLE hindsight_os.work_product_evidence DISABLE TRIGGER immutable_work_evidence;
--> statement-breakpoint
UPDATE hindsight_os.work_product_evidence e
SET source_record = to_jsonb(p)
FROM hindsight_os.youtube_publications p
WHERE e.company_id = p.company_id AND e.work_product_id = p.work_product_id
  AND e.idempotency_key = 'legacy:youtube_publications:' || p.work_product_id::text;
--> statement-breakpoint
ALTER TABLE hindsight_os.work_product_evidence ENABLE TRIGGER immutable_work_evidence;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM hindsight_os.youtube_publications p
    WHERE NOT EXISTS (
      SELECT FROM hindsight_os.work_product_evidence e
      WHERE e.company_id = p.company_id AND e.work_product_id = p.work_product_id
        AND e.idempotency_key = 'legacy:youtube_publications:' || p.work_product_id::text
        AND e.source_record = to_jsonb(p)
    )
  ) THEN
    RAISE EXCEPTION 'Incomplete source archive; original publication storage retained.';
  END IF;
END;
$$;
--> statement-breakpoint
DROP TABLE hindsight_os.youtube_publications;
