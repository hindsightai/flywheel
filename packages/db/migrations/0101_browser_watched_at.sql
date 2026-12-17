-- Part E, Task E5: when a tab last said that a person watches a browser. A nullable column, so the previous version
-- can still write the table.
ALTER TABLE "flywheel"."browser_sessions" ADD COLUMN "watched_at" timestamp with time zone;
