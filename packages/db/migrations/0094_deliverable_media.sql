-- A type declares the one file it delivers: "video" or "image". Null is a type that delivers text.
ALTER TABLE "flywheel"."deliverable_types" ADD COLUMN "deliverable_media" text;--> statement-breakpoint
-- The catalog declares a video for the type "short-video" of the YouTube channel. A running function keeps that key.
UPDATE "flywheel"."deliverable_types" SET "deliverable_media" = 'video' WHERE "key" = 'short-video';--> statement-breakpoint
-- A video already in its last stage records its current version as approved, when that version names its file.
-- Otherwise the work product keeps no approved version. Nothing guesses one.
UPDATE "flywheel"."work_products" AS wp
SET "approved_revision_id" = d."current_revision_id"
FROM "flywheel"."deliverable_types" AS dt,
     "flywheel"."pipeline_stages" AS st,
     "flywheel"."documents" AS d,
     "flywheel"."document_revisions" AS r
WHERE dt."id" = wp."type_id"
  AND dt."deliverable_media" IS NOT NULL
  AND wp."approved_revision_id" IS NULL
  AND st."id" = wp."stage_id"
  AND d."company_id" = wp."company_id"
  AND d."owner_kind" = 'work_product'
  AND d."owner_id" = wp."id"
  AND d."key" = 'deliverable'
  AND r."id" = d."current_revision_id"
  AND r."media_artifact_id" IS NOT NULL
  AND (
    (NOT EXISTS (SELECT 1 FROM "flywheel"."pipeline_transitions" t WHERE t."pipeline_id" = st."pipeline_id") AND st."is_terminal")
    OR (
      EXISTS (SELECT 1 FROM "flywheel"."pipeline_transitions" t WHERE t."pipeline_id" = st."pipeline_id")
      AND NOT EXISTS (
        SELECT 1 FROM "flywheel"."pipeline_transitions" t
        JOIN "flywheel"."pipeline_stages" later ON later."id" = t."to_stage_id"
        WHERE t."from_stage_id" = st."id" AND later."position" > st."position"
      )
    )
  );
