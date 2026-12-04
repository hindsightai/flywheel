ALTER TABLE hindsight_os.environment_leases ADD COLUMN IF NOT EXISTS browser_probe_profile_id text;
--> statement-breakpoint
ALTER TABLE hindsight_os.browser_sessions
  ADD COLUMN IF NOT EXISTS process_profile_id text,
  ADD COLUMN IF NOT EXISTS process_host text,
  ADD COLUMN IF NOT EXISTS handoff_at timestamptz;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS hindsight_os.browser_capacity_waits (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL CONSTRAINT browser_capacity_waits_company_id_companies_id_fk REFERENCES hindsight_os.companies(id) ON DELETE CASCADE,
  task_id uuid NOT NULL CONSTRAINT browser_capacity_waits_task_id_tasks_id_fk REFERENCES hindsight_os.tasks(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL CONSTRAINT browser_capacity_waits_agent_id_agents_id_fk REFERENCES hindsight_os.agents(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  scope uuid,
  identity_id uuid,
  profile_id text NOT NULL,
  reserved_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT browser_capacity_waits_task_profile UNIQUE (task_id, profile_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS browser_capacity_waits_company_idx ON hindsight_os.browser_capacity_waits(company_id, created_at);
--> statement-breakpoint
CREATE TEMP TABLE browser_upgrade_pending ON COMMIT DROP AS
SELECT 1 WHERE NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='hindsight_os' AND table_name='browser_settings' AND column_name='profile_mappings');
--> statement-breakpoint
ALTER TABLE hindsight_os.browser_settings ADD COLUMN IF NOT EXISTS profile_mappings jsonb NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE hindsight_os.browser_sessions ADD COLUMN IF NOT EXISTS team_id uuid, ADD COLUMN IF NOT EXISTS profile_quarantined boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE hindsight_os.browser_identities ADD COLUMN IF NOT EXISTS team_id uuid, ADD COLUMN IF NOT EXISTS profile_quarantined boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE hindsight_os.access_requests ADD COLUMN IF NOT EXISTS team_id uuid;
--> statement-breakpoint
-- Snapshot each pre-upgrade connection once. Later installs must never change an adopted profile's owner.
CREATE TEMP TABLE browser_upgrade_connections ON COMMIT DROP AS
SELECT c.company_id, c.id AS connection_id
FROM hindsight_os.tool_connections c
LEFT JOIN hindsight_os.browser_settings bs ON bs.company_id=c.company_id AND bs.connection_id=c.id
WHERE EXISTS (SELECT FROM browser_upgrade_pending) AND c.config->>'url'='hindsight://browser' AND NOT coalesce(bs.profile_mappings ? 'organization', false);
--> statement-breakpoint
CREATE TEMP TABLE browser_upgrade_tasks ON COMMIT DROP AS
SELECT t.company_id, t.id, t.description, coalesce(f.team_id, rf.team_id, ag.team_id) AS team_id
FROM hindsight_os.tasks t
LEFT JOIN hindsight_os.business_functions f ON f.company_id=t.company_id AND f.id=t.business_function_id
LEFT JOIN hindsight_os.routine_runs rr ON rr.company_id=t.company_id AND rr.id=t.routine_run_id
LEFT JOIN hindsight_os.routines r ON r.company_id=t.company_id AND r.id=rr.routine_id
LEFT JOIN hindsight_os.business_functions rf ON rf.company_id=t.company_id AND rf.id=r.business_function_id
LEFT JOIN hindsight_os.agents ag ON ag.company_id=t.company_id AND t.assignee_kind='agent' AND t.assignee_id=ag.id;
--> statement-breakpoint
UPDATE hindsight_os.access_requests ar SET team_id=coalesce(
  (SELECT f.team_id FROM hindsight_os.business_functions f WHERE f.company_id=ar.company_id AND f.id=ar.business_function_id),
  (SELECT t.team_id FROM browser_upgrade_tasks t WHERE t.company_id=ar.company_id AND t.id=coalesce(ar.task_id,(SELECT r.task_id FROM hindsight_os.runs r WHERE r.company_id=ar.company_id AND r.id=ar.source_run_id)))
) WHERE ar.team_id IS NULL AND EXISTS (SELECT FROM browser_upgrade_pending);
--> statement-breakpoint
-- The old unscoped directory was shared by the first install of every entry. A sign-in task on its own
-- is inconclusive. Its access request, or historical sessions on actual team tasks, supply evidence.
CREATE TEMP TABLE browser_upgrade_owners ON COMMIT DROP AS
WITH evidence AS (
 SELECT s.company_id,s.connection_id,s.business_function_id AS legacy,coalesce(f.team_id,t.team_id,a.team_id,ar.team_id,
   CASE WHEN t.id IS NOT NULL AND coalesce(t.description,'') NOT LIKE '[browser-sign-ins]%' THEN '00000000-0000-0000-0000-000000000000'::uuid END) AS team_id
 FROM hindsight_os.browser_sessions s
 JOIN browser_upgrade_connections c USING(company_id,connection_id)
 LEFT JOIN hindsight_os.business_functions f ON f.company_id=s.company_id AND f.id=s.business_function_id
 LEFT JOIN browser_upgrade_tasks t ON t.company_id=s.company_id AND t.id=s.task_id
 LEFT JOIN hindsight_os.agents a ON a.company_id=s.company_id AND a.id=s.agent_id
 LEFT JOIN hindsight_os.access_requests ar ON ar.company_id=s.company_id AND ar.identity_id=s.identity_id
 WHERE s.provider='self_hosted'
 UNION ALL
 SELECT i.company_id,i.connection_id,i.business_function_id,coalesce(f.team_id,ar.team_id)
 FROM hindsight_os.browser_identities i
 JOIN browser_upgrade_connections c USING(company_id,connection_id)
 LEFT JOIN hindsight_os.business_functions f ON f.company_id=i.company_id AND f.id=i.business_function_id
 LEFT JOIN hindsight_os.access_requests ar ON ar.company_id=i.company_id AND ar.identity_id=i.id
 UNION ALL
 SELECT c.company_id,c.connection_id,NULL::uuid,f.team_id FROM browser_upgrade_connections c
 JOIN hindsight_os.business_functions f ON f.company_id=c.company_id AND NOT f.signs_in_apart
)
SELECT company_id,connection_id,legacy, CASE WHEN count(DISTINCT team_id)=1 THEN nullif(min(team_id::text),'00000000-0000-0000-0000-000000000000')::uuid END AS team_id,
 legacy IS NULL AND (count(DISTINCT team_id)=1 AND min(team_id::text)='00000000-0000-0000-0000-000000000000' OR
 (count(team_id)=0 AND NOT EXISTS (SELECT FROM hindsight_os.teams t WHERE t.company_id=evidence.company_id))) AS organization
FROM evidence GROUP BY company_id,connection_id,legacy;
--> statement-breakpoint
-- Choose one historical directory for each team, across all its browser connections. Never merge two profiles.
CREATE TEMP TABLE browser_upgrade_adopted ON COMMIT DROP AS
SELECT DISTINCT ON (company_id,team_id) company_id,connection_id,team_id,legacy
FROM browser_upgrade_owners WHERE team_id IS NOT NULL ORDER BY company_id,team_id,legacy NULLS FIRST,connection_id;
--> statement-breakpoint
UPDATE hindsight_os.browser_identities i SET team_id=o.team_id,profile_quarantined=NOT o.organization AND (o.team_id IS NULL OR (NOT i.has_proxy AND NOT EXISTS
 (SELECT FROM browser_upgrade_adopted a WHERE a.company_id=o.company_id AND a.connection_id=o.connection_id AND a.legacy IS NOT DISTINCT FROM o.legacy)))
FROM browser_upgrade_owners o WHERE o.company_id=i.company_id AND o.connection_id=i.connection_id AND o.legacy IS NOT DISTINCT FROM i.business_function_id;
--> statement-breakpoint
UPDATE hindsight_os.browser_sessions s SET team_id=o.team_id,profile_quarantined=NOT o.organization AND (o.team_id IS NULL OR (NOT EXISTS
 (SELECT FROM hindsight_os.browser_identities i WHERE i.company_id=s.company_id AND i.id=s.identity_id AND i.has_proxy) AND NOT EXISTS
 (SELECT FROM browser_upgrade_adopted a WHERE a.company_id=o.company_id AND a.connection_id=o.connection_id AND a.legacy IS NOT DISTINCT FROM o.legacy))),
 process_profile_id=CASE WHEN EXISTS(SELECT FROM hindsight_os.browser_identities i WHERE i.company_id=s.company_id AND i.id=s.identity_id AND i.has_proxy)
 THEN 'identity-'||s.identity_id WHEN s.business_function_id IS NOT NULL THEN 'function-'||s.business_function_id ELSE 'connection-'||s.connection_id END
FROM browser_upgrade_owners o WHERE s.provider='self_hosted' AND o.company_id=s.company_id AND o.connection_id=s.connection_id AND o.legacy IS NOT DISTINCT FROM s.business_function_id;
--> statement-breakpoint
-- A team can adopt only one unambiguous directory. Keep all other original directories intact.
INSERT INTO hindsight_os.browser_settings(company_id,connection_id,profile_mappings)
SELECT c.company_id,c.connection_id,jsonb_build_object('organization',CASE WHEN EXISTS (SELECT FROM browser_upgrade_owners o WHERE o.company_id=c.company_id AND o.connection_id=c.connection_id AND o.organization)
 THEN jsonb_build_object('profileId','connection-'||c.connection_id,'jarScope',NULL) ELSE jsonb_build_object('profileId','organization-'||c.connection_id,'jarScope','organization') END) ||
 coalesce((SELECT jsonb_object_agg(m.team_id::text,jsonb_build_object('profileId',CASE WHEN m.legacy IS NULL THEN 'connection-'||m.connection_id ELSE 'function-'||m.legacy END,'jarScope',m.legacy))
 FROM browser_upgrade_adopted m WHERE m.company_id=c.company_id AND m.connection_id=c.connection_id),'{}'::jsonb)
FROM browser_upgrade_connections c
ON CONFLICT (connection_id) DO UPDATE SET profile_mappings=excluded.profile_mappings;
