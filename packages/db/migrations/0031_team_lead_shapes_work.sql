ALTER TABLE "flywheel"."deliverable_types" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "flywheel"."deliverable_types" ADD COLUMN "created_by_kind" "flywheel"."actor_kind";--> statement-breakpoint
ALTER TABLE "flywheel"."deliverable_types" ADD COLUMN "created_by_id" uuid;--> statement-breakpoint
ALTER TABLE "flywheel"."measures" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "flywheel"."measures" ADD COLUMN "created_by_kind" "flywheel"."actor_kind";--> statement-breakpoint
ALTER TABLE "flywheel"."measures" ADD COLUMN "created_by_id" uuid;--> statement-breakpoint
ALTER TABLE "flywheel"."routines" ADD COLUMN "reason" text;