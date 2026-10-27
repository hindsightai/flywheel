-- A project says how it is scheduled.
--
-- This instance holds 31 projects. Seven carry no target date, and the board printed an em dash for each of
-- them. An em dash is something the Boss cannot act on. `asap` is what those seven mean: nothing outside fixed
-- a day, so the team finishes the scope as fast as it can. The other 24 carry a date, and every one of those
-- is against a key result, which is R18 ending a hire's first project four weeks out.
--
-- The backfill is safe in this file because the type is created in this file. Postgres refuses a new enum
-- *label* inside the transaction that added it, and Drizzle runs every pending migration in one. A type that
-- is new in the current transaction carries no such restriction, which is why 0060 could default
-- key_results.direction to 'at_least' in the file that created the type.
CREATE TYPE "hindsight_os"."project_schedule_kind" AS ENUM('asap', 'by_date', 'recurring');--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD COLUMN "schedule_kind" "hindsight_os"."project_schedule_kind" DEFAULT 'asap' NOT NULL;--> statement-breakpoint
-- A project that already holds a target date had a day somebody chose, so it reads as `by_date`. The rest keep
-- the column default.
UPDATE "hindsight_os"."projects" SET "schedule_kind" = 'by_date' WHERE "target_date" IS NOT NULL;
