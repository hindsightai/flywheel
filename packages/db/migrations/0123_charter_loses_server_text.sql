-- Hire and install pasted the working rules of the server into each charter, from the line "## How you work" on.
-- The prompt cut each charter at that line. The rules are gone from the server, and a skill holds each method.
-- Each charter keeps the text before the first line that is exactly "## How you work". A charter with no such line
-- stays as it is.
--
-- The column "charter" of an agent equals the current revision of its charter document, so both get the same cut.
-- An earlier revision keeps its text.
UPDATE "hindsight_os"."document_revisions" r
SET "body" = regexp_replace(regexp_replace(r."body", '(^|\n)## How you work\r?(\n.*)?$', ''), '\s+$', '')
FROM "hindsight_os"."documents" d
WHERE d."current_revision_id" = r."id" AND d."owner_kind" = 'agent' AND d."key" = 'charter' AND r."body" ~ '(^|\n)## How you work\r?(\n|$)';
--> statement-breakpoint
UPDATE "hindsight_os"."agents"
SET "charter" = regexp_replace(regexp_replace("charter", '(^|\n)## How you work\r?(\n.*)?$', ''), '\s+$', '')
WHERE "charter" ~ '(^|\n)## How you work\r?(\n|$)';
