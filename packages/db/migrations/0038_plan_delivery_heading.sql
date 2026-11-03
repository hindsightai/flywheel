-- A plan saved with six headings gets the seventh, empty, as a new revision by the system.
-- A fresh database runs every migration in one transaction, and there the enum value 'system' of 0012 is not
-- committed yet. So the insert runs through EXECUTE, and only when a plan lacks the heading.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "hindsight_os"."documents" AS d
    JOIN "hindsight_os"."document_revisions" AS r ON r."id" = d."current_revision_id"
    WHERE d."owner_kind" = 'pipeline' AND d."key" = 'plan'
      AND r."body" !~* '(^|\n) {0,3}#{1,6}\s+where the work is delivered\s*#*\s*(\n|$)'
  ) THEN
    EXECUTE $sql$
      INSERT INTO "hindsight_os"."document_revisions" ("id", "company_id", "document_id", "revision_number", "body", "author_kind", "author_id", "summary")
      SELECT gen_random_uuid(), d."company_id", d."id",
        (SELECT max(x."revision_number") FROM "hindsight_os"."document_revisions" AS x WHERE x."document_id" = d."id") + 1,
        rtrim(r."body", E'\n') || E'\n\n## Where the work is delivered\n',
        'system', '00000000-0000-0000-0000-000000000000', 'Added the heading Where the work is delivered.'
      FROM "hindsight_os"."documents" AS d
      JOIN "hindsight_os"."document_revisions" AS r ON r."id" = d."current_revision_id"
      WHERE d."owner_kind" = 'pipeline' AND d."key" = 'plan'
        AND r."body" !~* '(^|\n) {0,3}#{1,6}\s+where the work is delivered\s*#*\s*(\n|$)'
    $sql$;
  END IF;
END
$$;
--> statement-breakpoint
-- The new revision is the current one. The kind is read as text, for the same reason as above.
UPDATE "hindsight_os"."documents" AS d SET "current_revision_id" = r."id", "updated_at" = now()
FROM "hindsight_os"."document_revisions" AS r
WHERE r."document_id" = d."id" AND d."owner_kind" = 'pipeline' AND d."key" = 'plan'
  AND r."author_kind"::text = 'system' AND r."summary" = 'Added the heading Where the work is delivered.'
  AND r."revision_number" = (SELECT max(x."revision_number") FROM "hindsight_os"."document_revisions" AS x WHERE x."document_id" = d."id")
  AND d."current_revision_id" IS DISTINCT FROM r."id";
