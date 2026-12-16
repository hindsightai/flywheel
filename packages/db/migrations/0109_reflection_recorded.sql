-- Plan Task F1: a reflection task records its items once. The column is nullable, so the previous version can still
-- write the tasks table.
ALTER TABLE "flywheel"."tasks" ADD COLUMN "reflection_recorded_at" timestamp with time zone;