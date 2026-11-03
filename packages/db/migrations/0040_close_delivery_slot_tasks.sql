-- A slot that became a delivery home no longer files a task: the lead picks the home in the plan. An open task
-- such a slot filed before is closed the way a decline closes it, and its pending setup request with it.
-- One statement: both updates read the open tasks as they were before it.
WITH m ("solution_key", "slot_key") AS (VALUES
    ('automate-seo-strategy', 'site'),
    ('get-recommended-in-ai-tools', 'site'),
    ('publish-long-form-content', 'site'),
    ('publish-long-form-content', 'video-host'),
    ('turn-visitors-into-customers', 'site'),
    ('book-qualified-meetings', 'crm'),
    ('run-social-media', 'file-store'),
    ('keep-documentation-up-to-date', 'docs-site'),
    ('order-to-cash', 'email'),
    ('order-to-cash', 'accounting'),
    ('onboard-new-employees', 'documents'),
    ('watch-competitors', 'where-sellers-read'),
    ('watch-competitors', 'card-store'),
    ('look-for-investment-opportunities', 'memo-store'),
    ('look-for-investment-opportunities', 'email')
), open_tasks AS (
  SELECT t."id" FROM "hindsight_os"."tasks" AS t
  JOIN "hindsight_os"."business_functions" AS f ON f."id" = t."business_function_id"
  JOIN m ON m."solution_key" = f."solution_key" AND m."slot_key" = t."setup_slot_key"
  WHERE t."status" NOT IN ('done', 'cancelled')
), requests AS (
  UPDATE "hindsight_os"."task_interactions" AS i
    SET "status" = 'rejected', "result" = '{"reason": "The lead picks where the work is delivered, in the plan."}'::jsonb,
      "resolved_at" = now(), "updated_at" = now()
    FROM open_tasks AS o
    WHERE i."task_id" = o."id" AND i."status" = 'pending' AND i."payload"->>'setup' = 'true'
)
UPDATE "hindsight_os"."tasks" AS t
  SET "status" = 'done', "resolution" = 'Skipped. The lead picks where the work is delivered, in the plan.',
    "completed_at" = now(), "blocked_reason_code" = NULL, "blocked_reason_params" = NULL, "blocked_since" = NULL, "updated_at" = now()
  FROM open_tasks AS o
  WHERE t."id" = o."id";
