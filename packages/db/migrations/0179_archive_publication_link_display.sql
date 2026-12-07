-- contract: 0.1.2
-- Attach the external identity constraint and display metadata to the exact stock policy retained by release A, including pinned
-- versions. Compare the entire rule except for its local channel binding. Custom policies
-- and earlier decisions retain their original meaning.
ALTER TABLE hindsight_os.evidence_type_versions DISABLE TRIGGER immutable_evidence_version;
--> statement-breakpoint
UPDATE hindsight_os.evidence_type_versions v
SET definition = v.definition || '{
  "exclusiveIdentity":{"namespace":"youtube-video","fields":["videoId"]},
  "publicLink":{"origin":"https://www.youtube.com","path":"/watch","queryParameter":"v","identityField":"videoId"}
}'::jsonb
FROM hindsight_os.evidence_types t
JOIN hindsight_os.business_functions f ON f.id = t.business_function_id AND f.company_id = t.company_id
WHERE v.evidence_type_id = t.id AND v.company_id = t.company_id
  AND t.key = 'upload-check' AND f.solution_key = 'run-a-youtube-channel'
  AND (v.definition - 'boundValues') = '{
    "reporter":"stage_owner", "requireApproval":true, "browserOrigin":"https://studio.youtube.com",
    "fields":[
      {"name":"channelId","kind":"text","required":true},
      {"name":"videoId","kind":"text","required":true},
      {"name":"visibility","kind":"text","required":true,"choices":["private","unlisted","scheduled","public"]},
      {"name":"scheduledFor","kind":"datetime"}
    ],
    "identityFields":["channelId","videoId"], "acceptedValues":{"visibility":"public"},
    "requiredBindings":["channelId"], "nextCheckField":"scheduledFor",
    "requiredWhen":[{"field":"visibility","value":"scheduled","valueField":"scheduledFor"}]
  }'::jsonb
  AND (
    NOT v.definition ? 'boundValues'
    OR v.definition->'boundValues' = '{}'::jsonb
    OR (jsonb_typeof(v.definition->'boundValues'->'channelId') = 'string'
        AND (v.definition->'boundValues') - 'channelId' = '{}'::jsonb)
  );
--> statement-breakpoint
ALTER TABLE hindsight_os.evidence_type_versions ENABLE TRIGGER immutable_evidence_version;
