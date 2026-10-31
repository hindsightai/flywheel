-- Task 6.2: an approval keeps how many times a person sent it back for a change.
--
-- A resubmit clears the decision, so the row forgot the request. The share "approved with no change" reads
-- this count. A row written before this migration reads 0, because nothing recorded its requests.
ALTER TABLE "hindsight_os"."approvals" ADD COLUMN "revisions_requested" integer DEFAULT 0 NOT NULL;
