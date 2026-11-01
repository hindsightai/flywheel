ALTER TABLE "hindsight_os"."deliverable_types" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."deliverable_types" ADD COLUMN "created_by_kind" "hindsight_os"."actor_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."deliverable_types" ADD COLUMN "created_by_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."measures" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."measures" ADD COLUMN "created_by_kind" "hindsight_os"."actor_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."measures" ADD COLUMN "created_by_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."routines" ADD COLUMN "reason" text;