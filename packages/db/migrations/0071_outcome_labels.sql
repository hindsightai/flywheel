-- contract: 0.1.2
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'change_north_star';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'set_goal';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'decide_goal';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'change_pacing';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'schedule_work';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'decide_hypothesis';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'keep_page';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_status" ADD VALUE 'scheduled' BEFORE 'todo';--> statement-breakpoint
ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'scheduled_start';--> statement-breakpoint
ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'plan_ahead';--> statement-breakpoint
ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'goal_ended';--> statement-breakpoint
ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'strategy_review';