-- PRD 4.6: the reason of the last hold_plan stays on the goal, so it is kept when no plan task is open.
ALTER TABLE "hindsight_os"."goals" ADD COLUMN "plan_quiet_reason" text;