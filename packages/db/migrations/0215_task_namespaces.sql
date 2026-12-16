CREATE TABLE "hindsight_os"."task_namespaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"issuer" text NOT NULL,
	"team_id" uuid,
	"next_task_number" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "task_namespaces_company_key_unique" UNIQUE("company_id","key"),
	CONSTRAINT "task_namespaces_team_unique" UNIQUE("team_id"),
	CONSTRAINT "task_namespaces_key_format" CHECK ("hindsight_os"."task_namespaces"."key" ~ '^[A-Z]{2,6}$'),
	CONSTRAINT "task_namespaces_issuer" CHECK ("hindsight_os"."task_namespaces"."issuer" in ('company','team','project','historical') and ("hindsight_os"."task_namespaces"."team_id" is null or "hindsight_os"."task_namespaces"."issuer" = 'team')),
	CONSTRAINT "task_namespaces_number_positive" CHECK ("hindsight_os"."task_namespaces"."next_task_number" > 0)
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "issuing_namespace_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_namespaces" ADD CONSTRAINT "task_namespaces_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_namespaces" ADD CONSTRAINT "task_namespaces_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_issuing_namespace_id_task_namespaces_id_fk" FOREIGN KEY ("issuing_namespace_id") REFERENCES "hindsight_os"."task_namespaces"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
INSERT INTO hindsight_os.task_namespaces(company_id, key, issuer)
SELECT id, task_key, 'company' FROM hindsight_os.companies;
--> statement-breakpoint
INSERT INTO hindsight_os.task_namespaces(company_id, key, issuer)
SELECT company_id, key, 'project' FROM hindsight_os.projects;
--> statement-breakpoint
INSERT INTO hindsight_os.task_namespaces(company_id, key, issuer)
SELECT DISTINCT company_id, split_part(identifier, '-', 1), 'historical' FROM hindsight_os.tasks
ON CONFLICT (company_id, key) DO NOTHING;
--> statement-breakpoint
UPDATE hindsight_os.companies c
SET next_task_number = greatest(c.next_task_number, used.highest + 1)
FROM (
  SELECT c.id, max(split_part(t.identifier, '-', 2)::integer) AS highest
  FROM hindsight_os.companies c
  JOIN hindsight_os.tasks t ON t.company_id = c.id AND split_part(t.identifier, '-', 1) = c.task_key
  GROUP BY c.id
) used WHERE used.id = c.id;
--> statement-breakpoint
-- Used both during the backfill and by the team creation paths. Serialize candidate
-- selection with other namespace writes for this organization.
CREATE FUNCTION hindsight_os.reserve_team_task_key(owner_id uuid, target_id uuid, requested text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  team_name text;
  base text;
  chosen text;
BEGIN
  PERFORM 1 FROM hindsight_os.companies WHERE id = owner_id FOR UPDATE;
  SELECT name INTO STRICT team_name FROM hindsight_os.teams WHERE company_id = owner_id AND id = target_id;
  SELECT key INTO chosen FROM hindsight_os.task_namespaces WHERE team_id = target_id;
  IF FOUND THEN RETURN chosen; END IF;

  IF requested IS NOT NULL THEN
    chosen := requested;
  ELSE
    base := left(regexp_replace(upper(normalize(trim(team_name), NFKD) COLLATE "C"), '([[:space:]]+TEAM$)|[^A-Z]', '', 'g'), 6);
    IF length(base) < 2 THEN base := 'TM'; END IF;
    SELECT candidate INTO STRICT chosen FROM (
      SELECT base AS candidate, 0 AS rank
      UNION ALL
      SELECT left(base, 5) || chr(n), n FROM generate_series(65,90) n
      UNION ALL
      SELECT chr(a) || chr(b), 1000 + a*26+b FROM generate_series(65,90) a CROSS JOIN generate_series(65,90) b
    ) candidates
    WHERE NOT EXISTS (SELECT 1 FROM hindsight_os.task_namespaces WHERE company_id = owner_id AND key = candidate)
    ORDER BY rank LIMIT 1;
  END IF;
  INSERT INTO hindsight_os.task_namespaces(company_id,key,team_id,issuer) VALUES(owner_id,chosen,target_id,'team');
  RETURN chosen;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT company_id,id FROM hindsight_os.teams ORDER BY company_id,created_at,id LOOP
    PERFORM hindsight_os.reserve_team_task_key(t.company_id,t.id);
  END LOOP;
END;
$$;
--> statement-breakpoint
-- Older clients and importers may insert these rows directly during the transition.
CREATE FUNCTION hindsight_os.reserve_company_task_key() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO hindsight_os.task_namespaces(company_id,key,issuer) VALUES(NEW.id,NEW.task_key,'company');
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER reserve_company_task_key AFTER INSERT ON hindsight_os.companies
FOR EACH ROW EXECUTE FUNCTION hindsight_os.reserve_company_task_key();
--> statement-breakpoint
CREATE FUNCTION hindsight_os.reserve_project_task_key() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM hindsight_os.companies WHERE id=NEW.company_id FOR UPDATE;
  INSERT INTO hindsight_os.task_namespaces(company_id,key,issuer) VALUES(NEW.company_id,NEW.key,'project');
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER reserve_project_task_key BEFORE INSERT ON hindsight_os.projects
FOR EACH ROW EXECUTE FUNCTION hindsight_os.reserve_project_task_key();
