-- Repair stuck schedule triggers.
--
-- Before this fix, the sweep claimed a trigger by an equal test on next_due_at. A due time stored with
-- microseconds matched no row, so the trigger never fired and never moved. This moves each such trigger
-- to now(). The next sweep fires it once and moves it to its next time. A routine that is off is left alone.
UPDATE "hindsight_os"."routine_triggers" AS t
SET "next_due_at" = now()
FROM "hindsight_os"."routines" AS r
WHERE r."id" = t."routine_id"
  AND r."enabled" = true
  AND t."enabled" = true
  AND t."kind" = 'schedule'
  AND t."next_due_at" < now() - interval '1 hour'
  AND t."last_fired_at" IS NULL;
