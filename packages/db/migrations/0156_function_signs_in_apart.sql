ALTER TABLE "flywheel"."access_requests" ADD COLUMN "shown_as" text;--> statement-breakpoint
ALTER TABLE "flywheel"."business_functions" ADD COLUMN "signs_in_apart" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "flywheel"."business_functions" AS "f" SET "signs_in_apart" = true
WHERE "f"."solution_key" <> ''
  AND "f"."work_dir" IS DISTINCT FROM '.'
  AND EXISTS (
    SELECT 1 FROM "flywheel"."business_functions" AS "e"
    WHERE "e"."company_id" = "f"."company_id" AND "e"."solution_key" = "f"."solution_key" AND "e"."id" <> "f"."id"
      AND ("e"."created_at" < "f"."created_at" OR ("e"."created_at" = "f"."created_at" AND "e"."id" < "f"."id"))
  );--> statement-breakpoint
UPDATE "flywheel"."access_requests" AS "ar"
SET "business_function_id" = "f"."id", "shown_as" = "ar"."account" || ' (' || "f"."name" || ')', "account" = "ar"."account" || ' (' || "f"."slug" || ')'
FROM "flywheel"."tasks" AS "t", "flywheel"."business_functions" AS "f"
WHERE "ar"."status" = 'pending'
  AND "ar"."business_function_id" IS NULL
  AND "t"."id" = COALESCE("ar"."task_id", (SELECT "r"."task_id" FROM "flywheel"."runs" AS "r" WHERE "r"."id" = "ar"."source_run_id"))
  AND "f"."id" = "t"."business_function_id"
  AND "f"."signs_in_apart";
