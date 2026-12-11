-- Give existing publication-declared types without a destination policy an explicit
-- manual policy. Preserve all historical policy pins, evidence and delivery events.
DO $$
DECLARE
  stage record;
  evidence_id uuid;
  version_id uuid;
  policy_id uuid;
BEGIN
  FOR stage IN
    SELECT t.id AS type_id, t.company_id, t.business_function_id, s.id AS stage_id
    FROM hindsight_os.deliverable_types t
    JOIN hindsight_os.pipeline_stages s ON s.pipeline_id = t.pipeline_id AND s.company_id = t.company_id
    WHERE t.completed_by = 'publish' AND t.is_deliverable
      AND NOT EXISTS (SELECT FROM hindsight_os.final_stage_policies p WHERE p.type_id = t.id)
      AND CASE WHEN EXISTS (SELECT FROM hindsight_os.pipeline_transitions e WHERE e.pipeline_id = s.pipeline_id)
        THEN NOT EXISTS (
          SELECT FROM hindsight_os.pipeline_transitions e
          JOIN hindsight_os.pipeline_stages later ON later.id = e.to_stage_id AND later.pipeline_id = s.pipeline_id
          WHERE e.pipeline_id = s.pipeline_id AND e.from_stage_id = s.id
            AND (later.position,later.key) > (s.position,s.key)
        ) ELSE s.is_terminal END
  LOOP
    evidence_id := gen_random_uuid();
    version_id := gen_random_uuid();
    policy_id := gen_random_uuid();
    INSERT INTO hindsight_os.evidence_types(id,company_id,business_function_id,key)
      VALUES (evidence_id,stage.company_id,stage.business_function_id,'publication-' || evidence_id::text);
    INSERT INTO hindsight_os.evidence_type_versions(id,company_id,evidence_type_id,version,definition,reason)
      VALUES (version_id,stage.company_id,evidence_id,1,'{
        "reporter":"person","receipt":{"kind":"publication","afterHandoff":true},"requireApproval":true,
        "fields":[{"name":"revisionId","kind":"text","required":true},{"name":"status","kind":"text","required":true},{"name":"externalReference","kind":"text"}],
        "identityFields":["revisionId"],"acceptedValues":{"status":"published"}
      }','Verify owner-confirmed publication after handoff for the declared publication outcome.');
    INSERT INTO hindsight_os.final_stage_policies(id,company_id,type_id,stage_id,evidence_version_id,version)
      VALUES (policy_id,stage.company_id,stage.type_id,stage.stage_id,version_id,1);
    UPDATE hindsight_os.work_products SET final_policy_id = policy_id
      WHERE type_id = stage.type_id AND stage_id = stage.stage_id AND final_policy_id IS NULL
        AND sent_out_at IS NULL AND closed_at IS NULL;
  END LOOP;
END;
$$;
