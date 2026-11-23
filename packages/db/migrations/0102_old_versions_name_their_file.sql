-- A version written before 0092 names no file, so its card showed text and the team page showed no videos.
-- The current version of each such deliverable names the newest file of its kind on the work product or its tasks.
-- That is the file the card played before 0092. A deliverable with no such file keeps none.
UPDATE "hindsight_os"."document_revisions" AS r
SET "media_artifact_id" = (
  SELECT a."id"
  FROM "hindsight_os"."artifacts" AS a
  LEFT JOIN "hindsight_os"."tasks" AS t ON t."id" = a."task_id"
  WHERE a."company_id" = wp."company_id"
    AND a."kind"::text = dt."deliverable_media"
    AND a."asset_id" IS NOT NULL
    AND (a."work_product_id" = wp."id" OR t."work_product_id" = wp."id")
  ORDER BY a."created_at" DESC, a."id" DESC
  LIMIT 1
)
FROM "hindsight_os"."documents" AS d,
     "hindsight_os"."work_products" AS wp,
     "hindsight_os"."deliverable_types" AS dt
WHERE d."current_revision_id" = r."id"
  AND d."owner_kind" = 'work_product'
  AND d."key" = 'deliverable'
  AND wp."id" = d."owner_id"
  AND wp."company_id" = d."company_id"
  AND dt."id" = wp."type_id"
  AND dt."deliverable_media" IS NOT NULL
  AND r."media_artifact_id" IS NULL;
