-- Task 3.1: an agent is named by its role.
--
-- A pick used to name each hire "<function name> <title>", or "<function name> <title> <n>" for a role with
-- more than one instance. This renames only an agent whose name is exactly that, for a function its own team
-- owns. Any other name is a name somebody chose, so it stays.
--
-- The new name is the title. A name that another agent of the organization holds, as a name or as a slug,
-- takes the next free number from 2: "Writer", then "Writer 2". The oldest hire keeps the plain title.
-- Slugs do not change, because memory tags and links read them.
DO $$
DECLARE
  candidate record;
  wanted text;
  n integer;
BEGIN
  FOR candidate IN
    SELECT a.id, a.company_id, a.title
    FROM hindsight_os.agents a
    WHERE a.team_id IS NOT NULL
      AND btrim(a.title) <> ''
      AND EXISTS (
        SELECT 1
        FROM hindsight_os.business_functions f
        WHERE f.team_id = a.team_id
          AND f.company_id = a.company_id
          AND (
            a.name = f.name || ' ' || a.title
            OR (
              left(a.name, length(f.name || ' ' || a.title || ' ')) = f.name || ' ' || a.title || ' '
              AND substr(a.name, length(f.name || ' ' || a.title || ' ') + 1) ~ '^[0-9]+$'
            )
          )
      )
    ORDER BY a.company_id, a.created_at, a.name, a.id
  LOOP
    wanted := btrim(candidate.title);
    n := 1;
    WHILE EXISTS (
      SELECT 1
      FROM hindsight_os.agents other
      WHERE other.company_id = candidate.company_id
        AND other.id <> candidate.id
        AND (
          lower(other.name) = lower(wanted)
          OR other.slug = btrim(regexp_replace(lower(wanted), '[^a-z0-9]+', '-', 'g'), '-')
        )
    ) LOOP
      n := n + 1;
      wanted := btrim(candidate.title) || ' ' || n;
    END LOOP;
    UPDATE hindsight_os.agents SET name = wanted WHERE id = candidate.id;
  END LOOP;
END $$;
