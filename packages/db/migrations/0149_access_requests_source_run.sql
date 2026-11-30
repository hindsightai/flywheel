-- The run that asked for the account. The answer wakes the agent on the task of that run. A request from before this
-- release has no run, and its answer wakes nobody.
ALTER TABLE "hindsight_os"."access_requests" ADD COLUMN "source_run_id" uuid;