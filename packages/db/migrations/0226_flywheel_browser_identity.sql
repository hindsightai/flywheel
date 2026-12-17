-- Connections, grants, and saved profiles are UUID-linked. Only catalogue identities change.
-- After the product rename some browsers already have settings under the new identity.
DO $$
DECLARE
  browser uuid;
  legacy constant text := 'hindsightbrowser';
  canonical constant text := 'flywheelbrowser';
  discarded text;
BEGIN
  FOR browser IN SELECT id FROM flywheel.tool_connections WHERE config->>'url' = 'flywheel://browser' LOOP
    -- A scope and its team selection are one edit. If both exist, keep the latest edit
    -- (the canonical setting was already effective if timestamps tie).
    SELECT CASE WHEN old.updated_at > current.updated_at THEN canonical ELSE legacy END
      INTO discarded
      FROM flywheel.connector_scopes old
      JOIN flywheel.connector_scopes current USING (connection_id)
      WHERE old.connection_id = browser AND old.identity = legacy AND current.identity = canonical;
    DELETE FROM flywheel.connector_scope_teams WHERE connection_id = browser AND identity = discarded;
    DELETE FROM flywheel.connector_scopes WHERE connection_id = browser AND identity = discarded;
    UPDATE flywheel.connector_scopes SET identity = canonical WHERE connection_id = browser AND identity = legacy;

    INSERT INTO flywheel.connector_scope_teams(company_id, connection_id, identity, team_id, created_at)
      SELECT company_id, connection_id, canonical, team_id, created_at
      FROM flywheel.connector_scope_teams WHERE connection_id = browser AND identity = legacy
      ON CONFLICT DO NOTHING;
    DELETE FROM flywheel.connector_scope_teams WHERE connection_id = browser AND identity = legacy;

    INSERT INTO flywheel.connector_agent_off(company_id, connection_id, identity, agent_id, created_at)
      SELECT company_id, connection_id, canonical, agent_id, created_at
      FROM flywheel.connector_agent_off WHERE connection_id = browser AND identity = legacy
      ON CONFLICT DO NOTHING;
    DELETE FROM flywheel.connector_agent_off WHERE connection_id = browser AND identity = legacy;
  END LOOP;
END $$;
--> statement-breakpoint
UPDATE flywheel.access_requests SET identity = 'flywheelbrowser' WHERE identity = 'hindsightbrowser';
--> statement-breakpoint
UPDATE flywheel.access_requests SET handoff = jsonb_set(handoff,'{registeredService}','"flywheelbrowser"')
WHERE handoff->>'registeredService' = 'hindsightbrowser';
--> statement-breakpoint
UPDATE flywheel.access_requests SET handoff = jsonb_set(handoff,'{connector,identity}','"flywheelbrowser"')
WHERE handoff#>>'{connector,identity}' = 'hindsightbrowser';
--> statement-breakpoint
UPDATE flywheel.access_requests SET last_check = last_check || (
  SELECT jsonb_object_agg(key, 'flywheelbrowser'::text)
  FROM jsonb_each_text(last_check) WHERE key IN ('service','registeredService','observedService') AND value = 'hindsightbrowser'
) WHERE last_check->>'service' = 'hindsightbrowser' OR last_check->>'registeredService' = 'hindsightbrowser'
  OR last_check->>'observedService' = 'hindsightbrowser';
--> statement-breakpoint
UPDATE flywheel.company_secret_bindings SET resource_read = jsonb_set(resource_read,'{serviceRef}','"flywheelbrowser"')
WHERE resource_read->>'serviceRef' = 'hindsightbrowser';
--> statement-breakpoint
UPDATE flywheel.tasks SET setup_tool_identity = 'flywheelbrowser' WHERE setup_tool_identity = 'hindsightbrowser';
--> statement-breakpoint
UPDATE flywheel.tasks SET setup_slot = jsonb_set(setup_slot,'{suggested}','"flywheelbrowser"')
WHERE setup_slot->>'suggested' = 'hindsightbrowser';
--> statement-breakpoint
UPDATE flywheel.pending_connects SET identity = 'flywheelbrowser' WHERE identity = 'hindsightbrowser';
