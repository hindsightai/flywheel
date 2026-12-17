-- Run using psql against a PRIVATE OFFLINE COPY as described in flywheel-vm2.md.
\set ON_ERROR_STOP on
\getenv cutover_password CUTOVER_PASSWORD
SELECT current_database() = 'hindsight_os' AND current_user = 'hos'
  AND current_setting('port') = '55439'
  AND NOT EXISTS (SELECT FROM pg_database WHERE datname = 'flywheel')
  AND NOT EXISTS (SELECT FROM pg_roles WHERE rolname IN ('flywheel', 'flywheel_cutover'))
  AND to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS eligible \gset
\if :eligible
\else
  DO $$ BEGIN RAISE EXCEPTION 'Wrong starting cluster, database, role or private port'; END $$;
\endif

BEGIN;
ALTER SCHEMA hindsight_os RENAME TO flywheel;
-- Qualified identifiers inside function source and SET search_path strings keep
-- their old spelling even after PostgreSQL updates the owning namespace OID.
SELECT replace(pg_get_functiondef(oid), 'hindsight_os', 'flywheel')
FROM pg_proc WHERE pronamespace = 'flywheel'::regnamespace AND prokind IN ('f', 'p')
AND pg_get_functiondef(oid) LIKE '%hindsight_os%' \gexec

-- Keep the existing connector, grants, invocation IDs and browser profile.
UPDATE flywheel.tool_applications
SET key = 'flywheel_browser', name = CASE WHEN name = 'Hindsight Browser' THEN 'Flywheel Browser' ELSE name END
WHERE key = 'hindsight_browser' AND EXISTS (SELECT FROM flywheel.tool_connections c
 WHERE c.application_id = tool_applications.id AND c.config->>'url' = 'hindsight://browser');
UPDATE flywheel.tool_connections SET config = jsonb_set(config, '{url}', '"flywheel://browser"'),
 name = CASE WHEN name = 'Hindsight Browser' THEN 'Flywheel Browser' ELSE name END
WHERE config->>'url' = 'hindsight://browser';

CREATE FUNCTION pg_temp.browser_tool(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT regexp_replace(value, '^hindsight_browser__', 'flywheel_browser__')
$$;
UPDATE flywheel.tool_catalog_entries SET name = pg_temp.browser_tool(name)
WHERE starts_with(name, 'hindsight_browser__') AND connection_id IN
 (SELECT id FROM flywheel.tool_connections WHERE config->>'url' = 'flywheel://browser');
UPDATE flywheel.tool_permissions SET tool_name = pg_temp.browser_tool(tool_name)
WHERE starts_with(tool_name, 'hindsight_browser__') AND connection_id IN
 (SELECT id FROM flywheel.tool_connections WHERE config->>'url' = 'flywheel://browser');
UPDATE flywheel.tool_invocations SET tool_name = pg_temp.browser_tool(tool_name)
WHERE starts_with(tool_name, 'hindsight_browser__') AND connection_id IN
 (SELECT id FROM flywheel.tool_connections WHERE config->>'url' = 'flywheel://browser');

-- Lookback and attachment recovery inspect these structured top-level fields.
-- Preserve the arguments, results, document bodies, bank IDs and all key material.
UPDATE flywheel.run_events SET data = jsonb_set(data, '{tool}', to_jsonb(regexp_replace(regexp_replace(
 regexp_replace(data->>'tool', '^mcp__hindsight_os__', 'mcp__flywheel__'),
 '^(mcp__flywheel__)?hos_', '\1flywheel_'), '^(mcp__flywheel__)?flywheel_hindsight_browser__', '\1flywheel_flywheel_browser__')))
WHERE starts_with(data->>'tool', 'mcp__hindsight_os__')
 OR (starts_with(data->>'tool','hos_') AND (data->>'server' IS NULL OR data->>'server' = 'hindsight_os'));
UPDATE flywheel.run_events SET data = jsonb_set(data, '{server}', '"flywheel"')
WHERE data->>'server' = 'hindsight_os';

CREATE ROLE flywheel_cutover SUPERUSER LOGIN PASSWORD :'cutover_password';
COMMIT;
-- The bootstrap role cannot rename itself. Use a temporary operator so its
-- original OID, grants, extension ownership and database ownership survive.
\setenv PGPASSWORD :cutover_password
\connect postgres flywheel_cutover
ALTER DATABASE hindsight_os RENAME TO flywheel;
ALTER ROLE hos RENAME TO flywheel;
ALTER ROLE flywheel PASSWORD 'flywheel';
\setenv PGPASSWORD flywheel
\connect flywheel flywheel
DROP ROLE flywheel_cutover;
SELECT count(*) AS migration_count, max(created_at) AS last_migration FROM drizzle.__drizzle_migrations;
