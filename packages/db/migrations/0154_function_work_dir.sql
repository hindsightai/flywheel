ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "work_dir" text;--> statement-breakpoint
-- Each function made before functions had folders keeps the shared directory itself as its folder, so the files it
-- wrote there stay its own. Only the first function of each catalog entry in an organization keeps it. A later
-- function of the same entry gets the folder named by its slug, so two of them never write the same files. A function
-- made by hand has no entry, and each one keeps the shared directory.
UPDATE "hindsight_os"."business_functions" SET "work_dir" = '.'
WHERE "solution_key" = ''
   OR "id" IN (
     SELECT DISTINCT ON ("company_id", "solution_key") "id"
     FROM "hindsight_os"."business_functions"
     ORDER BY "company_id", "solution_key", "created_at", "id"
   );
