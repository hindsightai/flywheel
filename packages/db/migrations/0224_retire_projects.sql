-- contract: 0.1.2
-- This release expects projects to be unused. Keep that assumption true through the drop.
LOCK TABLE flywheel.projects IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM flywheel.projects) THEN
    RAISE EXCEPTION 'Cannot retire projects while flywheel.projects contains records';
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE flywheel.agents DROP COLUMN hired_for_project_id;
--> statement-breakpoint
ALTER TABLE flywheel.budget_reservations DROP COLUMN project_id;
--> statement-breakpoint
ALTER TABLE flywheel.cost_events DROP COLUMN project_id;
--> statement-breakpoint
ALTER TABLE flywheel.routines DROP COLUMN project_id;
--> statement-breakpoint
ALTER TABLE flywheel.tasks DROP COLUMN project_id;
--> statement-breakpoint
DROP TABLE flywheel.projects;
--> statement-breakpoint
DROP FUNCTION flywheel.reserve_project_task_key();
--> statement-breakpoint
DROP TYPE flywheel.project_status;
--> statement-breakpoint
DROP TYPE flywheel.project_schedule_kind;
--> statement-breakpoint
ALTER TYPE flywheel.budget_scope_kind RENAME TO old_budget_scope_kind;
--> statement-breakpoint
CREATE TYPE flywheel.budget_scope_kind AS ENUM ('company', 'agent');
--> statement-breakpoint
ALTER TABLE flywheel.budget_policies ALTER COLUMN scope_kind TYPE flywheel.budget_scope_kind
  USING scope_kind::text::flywheel.budget_scope_kind;
--> statement-breakpoint
ALTER TABLE flywheel.budget_incidents ALTER COLUMN scope_kind TYPE flywheel.budget_scope_kind
  USING scope_kind::text::flywheel.budget_scope_kind;
--> statement-breakpoint
DROP TYPE flywheel.old_budget_scope_kind;
--> statement-breakpoint
ALTER TYPE flywheel.summary_scope_kind RENAME TO old_summary_scope_kind;
--> statement-breakpoint
CREATE TYPE flywheel.summary_scope_kind AS ENUM ('company', 'agent');
--> statement-breakpoint
ALTER TABLE flywheel.summary_slots ALTER COLUMN scope_kind TYPE flywheel.summary_scope_kind
  USING scope_kind::text::flywheel.summary_scope_kind;
--> statement-breakpoint
DROP TYPE flywheel.old_summary_scope_kind;
--> statement-breakpoint
ALTER TABLE flywheel.tool_profile_bindings DROP CONSTRAINT tool_profile_bindings_target,
  ADD CONSTRAINT tool_profile_bindings_target CHECK (
    (target_type = 'company' AND target_id IS NULL) OR (target_type = 'agent' AND target_id IS NOT NULL)
  );
