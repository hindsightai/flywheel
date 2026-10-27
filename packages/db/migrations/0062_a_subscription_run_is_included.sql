-- Nothing may write 'included' in a migration that could still be pending beside this one. Postgres refuses a
-- new enum value inside the transaction that created it, and Drizzle runs every pending migration in one. That
-- is why the restatement in Task 9 is a script.
ALTER TYPE "hindsight_os"."cost_status" ADD VALUE 'included';
