-- A merged lesson names the keys of the lessons it replaced.
ALTER TABLE "hindsight_os"."lessons" ADD COLUMN "replaced_keys" jsonb;
