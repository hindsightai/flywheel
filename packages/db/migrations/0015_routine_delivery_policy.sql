CREATE TYPE "hindsight_os"."routine_on_missed" AS ENUM('skip', 'catch_up');--> statement-breakpoint
CREATE TYPE "hindsight_os"."routine_on_overlap" AS ENUM('skip', 'queue_one', 'queue_all');--> statement-breakpoint
ALTER TABLE "hindsight_os"."routines" ADD COLUMN "on_overlap" "hindsight_os"."routine_on_overlap" DEFAULT 'skip' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routines" ADD COLUMN "on_missed" "hindsight_os"."routine_on_missed" DEFAULT 'skip' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routines" ADD COLUMN "skip_when_quiet" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- A routine written with skip_when_open off made a task every time. That is queue_all.
UPDATE "hindsight_os"."routines" SET "on_overlap" = 'queue_all' WHERE "skip_when_open" = false;
