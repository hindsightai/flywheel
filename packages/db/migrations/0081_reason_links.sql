-- PRD 4.11: a change to a skill, a routine or the plan, and a hire, can name the hypothesis, goal or test of its reason.
ALTER TABLE "flywheel"."agents" ADD COLUMN "reason_hypothesis_id" uuid REFERENCES "flywheel"."hypotheses"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ADD COLUMN "reason_goal_id" uuid REFERENCES "flywheel"."goals"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ADD COLUMN "reason_experiment_id" uuid REFERENCES "flywheel"."experiments"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."document_revisions" ADD COLUMN "reason_hypothesis_id" uuid REFERENCES "flywheel"."hypotheses"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."document_revisions" ADD COLUMN "reason_goal_id" uuid REFERENCES "flywheel"."goals"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."document_revisions" ADD COLUMN "reason_experiment_id" uuid REFERENCES "flywheel"."experiments"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_revisions" ADD COLUMN "reason_hypothesis_id" uuid REFERENCES "flywheel"."hypotheses"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_revisions" ADD COLUMN "reason_goal_id" uuid REFERENCES "flywheel"."goals"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_revisions" ADD COLUMN "reason_experiment_id" uuid REFERENCES "flywheel"."experiments"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_versions" ADD COLUMN "reason_hypothesis_id" uuid REFERENCES "flywheel"."hypotheses"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_versions" ADD COLUMN "reason_goal_id" uuid REFERENCES "flywheel"."goals"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_versions" ADD COLUMN "reason_experiment_id" uuid REFERENCES "flywheel"."experiments"("id") ON DELETE SET NULL;