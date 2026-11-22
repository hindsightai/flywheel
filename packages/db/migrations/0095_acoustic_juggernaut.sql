-- Task G1: a type reads its result at several offsets. Null reads once, at result_after_hours.
ALTER TABLE "hindsight_os"."deliverable_types" ADD COLUMN "result_reads_at_hours" integer[];--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "result_offset_hours" integer;--> statement-breakpoint
-- The catalog reads the short video of the YouTube channel at 24, 72 and 168 hours. An installed type keeps that key.
-- Only a type with no offsets gets them, so a value set after the install stays.
UPDATE "hindsight_os"."deliverable_types" AS dt SET "result_reads_at_hours" = '{24,72,168}'
FROM "hindsight_os"."business_functions" AS bf
WHERE bf."id" = dt."business_function_id" AND bf."solution_key" = 'run-a-youtube-channel' AND dt."key" = 'short-video' AND dt."result_reads_at_hours" IS NULL;--> statement-breakpoint
-- The catalog reads the article of the SEO strategy at 168, 336 and 672 hours.
UPDATE "hindsight_os"."deliverable_types" AS dt SET "result_reads_at_hours" = '{168,336,672}'
FROM "hindsight_os"."business_functions" AS bf
WHERE bf."id" = dt."business_function_id" AND bf."solution_key" = 'automate-seo-strategy' AND dt."key" = 'article' AND dt."result_reads_at_hours" IS NULL;
