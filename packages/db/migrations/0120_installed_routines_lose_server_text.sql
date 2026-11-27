-- contract: 0.1.2
-- Setup wrote 3 texts from server code into the instruction of a routine. The code is gone, and a skill holds each
-- method. A routine that still holds a text as setup wrote it loses the text and gets 1 revision. The revision before
-- keeps the old text. A routine that a lead or a person changed stays as it is.
--
-- The 3 texts: the 5 steps of "Plan the schedule", the paragraph at the end of a weekly review, and the block at the
-- end of a routine that reads numbers. Setup added the block after the paragraph, so this file removes the block first.
-- Each compare is exact. No compare uses LIKE, because the texts hold "_".
WITH texts AS (
  SELECT
    '1. Call read_plan_needs with your business function''s id.' ||
    E'\n' || '2. When it returns no reason, write "Nothing to plan" on this task and mark it done. Stop here.' ||
    E'\n' || '3. Read each reason. Read the readings of each result check it names.' ||
    E'\n' || '4. For each goal it names, put the work the goal needs on the schedule with schedule_work. Or call hold_plan with the goal id and the reason to add no work.' ||
    E'\n' || '5. Mark this task done. Give one sentence for each goal: what you scheduled, or why you held it.' AS steps,
    'Plan the schedule of each goal that needs work.' AS line,
    E'\n\n' || 'Then decide on each routine of your function. Read them with list_routines. Keep it, change it with update_routine, or stop it with update_routine and enabled false. Delete a routine that repeats another one with delete_routine. Give the numbers as the reason for each change. File a task for each new chance the numbers show. Give each task an end that an agent can reach.' AS decision,
    E'\n\nRead these numbers, one fact each:\n' AS reading_start,
    E'\nThen post each reading to POST /api/v1/companies/{companyId}/facts.' ||
    E'\nGive the measure id, the value and the time you read the number.' ||
    E'\nOpen the page in the browser this product runs.' ||
    E'\nThe server records a page read only while that browser is open on the page.' AS reading_end
),
-- Where the last block of numbers starts in each instruction. 0 when the instruction has none.
found AS (
  SELECT r."id", r."kept_key", r."instructions" AS old, t.*,
    CASE WHEN position(reverse(t.reading_start) in reverse(r."instructions")) > 0
      THEN length(r."instructions") - length(t.reading_start) - position(reverse(t.reading_start) in reverse(r."instructions")) + 2
      ELSE 0 END AS at
  FROM "hindsight_os"."routines" r CROSS JOIN texts t
),
-- The block goes when the instruction ends with its 4 fixed lines, and only the lines of the measures and the line
-- with the function are between its start and those 4 lines.
no_reading AS (
  SELECT f.*,
    CASE WHEN f.at > 0
      AND right(f.old, length(f.reading_end)) = f.reading_end
      AND substr(f.old, f.at + length(f.reading_start), length(f.old) - (f.at + length(f.reading_start) - 1) - length(f.reading_end))
        ~ '^(- [^\n]*\n)+\nRead the measure ids from GET /api/v1/companies/\{companyId\}/business-functions/[^/\n]+/measures\.$'
      THEN left(f.old, f.at - 1)
      ELSE f.old END AS body
  FROM found f
),
next AS (
  SELECT n."id", n.old,
    CASE
      WHEN n."kept_key" = 'plan-the-schedule' AND n.body = n.steps THEN n.line
      WHEN right(n.body, length(n.decision)) = n.decision THEN left(n.body, length(n.body) - length(n.decision))
      ELSE n.body END AS instructions
  FROM no_reading n
),
changed AS (
  UPDATE "hindsight_os"."routines" r
  SET "instructions" = next.instructions, "updated_at" = now()
  FROM next
  WHERE r."id" = next."id" AND next.instructions <> next.old
  RETURNING r."id", r."company_id", r."instructions"
)
INSERT INTO "hindsight_os"."routine_revisions" ("id", "company_id", "routine_id", "revision_number", "definition", "summary")
SELECT gen_random_uuid(), c."company_id", c."id", last."revision_number" + 1, jsonb_set(last."definition", '{instructions}', to_jsonb(c."instructions")), 'The text that setup added from server code is removed. The method is in a skill.'
FROM changed c
JOIN LATERAL (SELECT v."revision_number", v."definition" FROM "hindsight_os"."routine_revisions" v WHERE v."routine_id" = c."id" ORDER BY v."revision_number" DESC LIMIT 1) last ON true;
