-- The connection the team of a connect task uses for its tool. Null until the person says it.
ALTER TABLE "flywheel"."tasks" ADD COLUMN "setup_connection" jsonb;
