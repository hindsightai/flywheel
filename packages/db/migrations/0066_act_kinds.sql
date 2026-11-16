-- contract: 0.1.1
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'approve_preview';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'merge_pull_request';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'accept_plan';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'cancel_task';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'change_testing';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'choose_repository';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'create_function';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'retire_agent';--> statement-breakpoint
ALTER TYPE "hindsight_os"."act_kind" ADD VALUE 'close_pull_request';
