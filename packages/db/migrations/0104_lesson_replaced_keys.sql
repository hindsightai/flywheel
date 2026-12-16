-- A merged lesson names the keys of the lessons it replaced.
ALTER TABLE "flywheel"."lessons" ADD COLUMN "replaced_keys" jsonb;
