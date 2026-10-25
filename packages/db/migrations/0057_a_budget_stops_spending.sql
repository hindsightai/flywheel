-- A budget stops spending over its limit. It does not stop work because a number is missing.
--
-- Not every harness reports a cost. Codex reports none, so every one of its runs is booked unpriced however
-- little it has used, and the old default of 'block' then refused the agent's next run. One company here had two
-- unpriced runs, nothing measurable spent, and a $25 limit, and it was held.
--
-- Policies already saved move too, because none of them chose 'block': it is what they got for having no opinion.
-- An operator who wants work held for usage that cannot be priced turns "Carry on when usage cannot be priced"
-- off, and that choice is kept from here on.
ALTER TABLE "hindsight_os"."budget_policies" ALTER COLUMN "unpriced_usage_policy" SET DEFAULT 'allow';
--> statement-breakpoint
UPDATE "hindsight_os"."budget_policies" SET "unpriced_usage_policy" = 'allow' WHERE "unpriced_usage_policy" = 'block';
