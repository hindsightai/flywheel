ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "plan_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "plan_accepted_revision_id" uuid;--> statement-breakpoint
-- Part 9, Task 9.1: a function's mission becomes its plan. The organization's mission (owner kind company) stays.
UPDATE "hindsight_os"."documents" AS d SET "key" = 'plan', "title" = 'Plan'
WHERE d."owner_kind" = 'pipeline' AND d."key" = 'mission'
  AND NOT EXISTS (SELECT 1 FROM "hindsight_os"."documents" AS p WHERE p."owner_kind" = 'pipeline' AND p."owner_id" = d."owner_id" AND p."key" = 'plan');--> statement-breakpoint
-- Task 9.3: a function made before the plan already runs, and its agents already hire. So its plan counts as accepted.
UPDATE "hindsight_os"."business_functions" SET "plan_accepted_at" = now();
