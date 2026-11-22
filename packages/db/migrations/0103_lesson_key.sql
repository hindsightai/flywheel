-- A lesson keeps one key across its versions. A row written before keys reads its own id as the key.
ALTER TABLE "hindsight_os"."lessons" ADD COLUMN "lesson_key" uuid;
