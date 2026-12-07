-- Publish a new policy version for stock channel definitions. Work already pinned to
-- an earlier version keeps its evidence, retry keys and scheduled checks.
WITH candidates AS (
  SELECT v.*
  FROM hindsight_os.evidence_type_versions v
  JOIN hindsight_os.evidence_types t ON t.id = v.evidence_type_id AND t.company_id = v.company_id
  JOIN hindsight_os.business_functions f ON f.id = t.business_function_id AND f.company_id = t.company_id
  WHERE t.key = 'upload-check' AND f.solution_key = 'run-a-youtube-channel'
    AND t.active_version = v.version
    AND NOT EXISTS (SELECT FROM hindsight_os.evidence_type_versions newer
      WHERE newer.evidence_type_id = t.id AND newer.version > v.version)
    AND (NOT v.definition ? 'boundValues' OR (v.definition->'boundValues') - 'channelId' = '{}'::jsonb)
    AND (v.definition - 'boundValues') = '{
      "reporter": "stage_owner",
      "requireApproval": true,
      "browserOrigin": "https://studio.youtube.com",
      "fields": [{"name": "channelId", "kind": "text", "required": true}, {"name": "videoId", "kind": "text", "required": true}, {"name": "visibility", "kind": "text", "required": true, "choices": ["private", "unlisted", "scheduled", "public"]}, {"name": "scheduledFor", "kind": "datetime"}],
      "identityFields": ["channelId", "videoId"],
      "acceptedValues": {"visibility": "public"},
      "requiredBindings": ["channelId"],
      "nextCheckField": "scheduledFor",
      "requiredWhen": [{"field": "visibility", "value": "scheduled", "valueField": "scheduledFor"}],
      "exclusiveIdentity": {"namespace": "youtube-video", "fields": ["videoId"]},
      "publicLink": {"origin": "https://www.youtube.com", "path": "/watch", "queryParameter": "v", "identityField": "videoId"}
    }'::jsonb
), versions AS (
  INSERT INTO hindsight_os.evidence_type_versions (id, company_id, evidence_type_id, version, definition, reason)
  SELECT gen_random_uuid(), company_id, evidence_type_id, version + 1,
    jsonb_set(definition, '{fields,3}', (definition #> '{fields,3}') || '{
  "description": "The release time and timezone shown in YouTube Studio when visibility is Scheduled. For a private upload, omit this field even if HOS has booked a publishing slot.",
  "allowedWhen": {
    "field": "visibility",
    "value": "scheduled"
  }
}'::jsonb),
    'Distinguish the Studio release time from the team publishing slot.'
  FROM candidates
  RETURNING id, evidence_type_id, version
), activated AS (
  UPDATE hindsight_os.evidence_types t SET active_version = v.version
  FROM versions v WHERE t.id = v.evidence_type_id RETURNING t.id
)
INSERT INTO hindsight_os.final_stage_policies (id, company_id, type_id, stage_id, evidence_version_id, version)
SELECT gen_random_uuid(), p.company_id, p.type_id, p.stage_id, v.id, p.version + 1
FROM candidates c
JOIN versions v ON v.evidence_type_id = c.evidence_type_id
JOIN hindsight_os.final_stage_policies p ON p.evidence_version_id = c.id
WHERE NOT EXISTS (SELECT FROM hindsight_os.final_stage_policies newer
  WHERE newer.type_id = p.type_id AND newer.stage_id = p.stage_id AND newer.version > p.version);
