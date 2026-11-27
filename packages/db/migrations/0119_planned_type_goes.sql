-- contract: 0.1.2
-- A scheduled item creates its work product at once, so no task holds the type of a later work product.
-- 0076 added the column with an inline reference, so Postgres gave the foreign key its name. The drop of the column
-- drops that foreign key too.
ALTER TABLE "hindsight_os"."tasks" DROP COLUMN "planned_type_id";
