-- contract: 0.1.2
-- The server writes no rule from a note of the person. Nothing fills the count or the replaced key of a rule, and
-- nothing writes a claim on a note.
DROP INDEX "hindsight_os"."rule_hits_claim_uq";--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" DROP COLUMN "times_said";--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" DROP COLUMN "supersedes_rule_key";
