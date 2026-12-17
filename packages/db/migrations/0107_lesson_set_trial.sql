ALTER TABLE "flywheel"."agents" ADD COLUMN "lessons_tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "flywheel"."lesson_sets" ADD COLUMN "activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "flywheel"."lesson_sets" ADD COLUMN "judged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "flywheel"."skills" ADD COLUMN "lessons_tried_at" timestamp with time zone;