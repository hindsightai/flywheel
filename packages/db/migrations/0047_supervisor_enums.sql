ALTER TYPE "hindsight_os"."agent_role" ADD VALUE 'supervisor';--> statement-breakpoint
ALTER TYPE "hindsight_os"."blocker_resolution" ADD VALUE 'supervisor';--> statement-breakpoint
ALTER TYPE "hindsight_os"."pause_reason" ADD VALUE 'supervisor';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'paged';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'woke_with_instructions';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'paused';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'resumed';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'cleared_error';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'cancelled_run';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'retried_run';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'force_released';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'raised_budget';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'reassigned';--> statement-breakpoint
ALTER TYPE "hindsight_os"."supervisor_action_kind" ADD VALUE 'finding';--> statement-breakpoint
ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'supervision';