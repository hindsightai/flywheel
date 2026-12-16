-- contract: 0.1.2
-- An organization has no mission. Each document with the owner kind 'company' and the key 'mission' goes, with its
-- revisions and its memory links. The delete of the revisions sets "current_revision_id" of each document to null.
DELETE FROM "flywheel"."hindsight_links" WHERE "entity_kind" = 'document' AND "entity_id" IN (SELECT "id" FROM "flywheel"."documents" WHERE "owner_kind" = 'company' AND "key" = 'mission');
--> statement-breakpoint
DELETE FROM "flywheel"."document_revisions" WHERE "document_id" IN (SELECT "id" FROM "flywheel"."documents" WHERE "owner_kind" = 'company' AND "key" = 'mission');
--> statement-breakpoint
DELETE FROM "flywheel"."documents" WHERE "owner_kind" = 'company' AND "key" = 'mission';
--> statement-breakpoint
ALTER TABLE "flywheel"."companies" DROP COLUMN "mission";
