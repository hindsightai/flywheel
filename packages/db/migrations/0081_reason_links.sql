-- PRD 4.11: a change to a skill, a routine or the plan, and a hire, can name the hypothesis, goal or test of its reason.
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "reason_hypothesis_id" uuid REFERENCES "hindsight_os"."hypotheses"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "reason_goal_id" uuid REFERENCES "hindsight_os"."goals"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "reason_experiment_id" uuid REFERENCES "hindsight_os"."experiments"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_revisions" ADD COLUMN "reason_hypothesis_id" uuid REFERENCES "hindsight_os"."hypotheses"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_revisions" ADD COLUMN "reason_goal_id" uuid REFERENCES "hindsight_os"."goals"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."document_revisions" ADD COLUMN "reason_experiment_id" uuid REFERENCES "hindsight_os"."experiments"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_revisions" ADD COLUMN "reason_hypothesis_id" uuid REFERENCES "hindsight_os"."hypotheses"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_revisions" ADD COLUMN "reason_goal_id" uuid REFERENCES "hindsight_os"."goals"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routine_revisions" ADD COLUMN "reason_experiment_id" uuid REFERENCES "hindsight_os"."experiments"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_versions" ADD COLUMN "reason_hypothesis_id" uuid REFERENCES "hindsight_os"."hypotheses"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_versions" ADD COLUMN "reason_goal_id" uuid REFERENCES "hindsight_os"."goals"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_versions" ADD COLUMN "reason_experiment_id" uuid REFERENCES "hindsight_os"."experiments"("id") ON DELETE SET NULL;