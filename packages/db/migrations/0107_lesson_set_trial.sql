ALTER TABLE "hindsight_os"."agents" ADD COLUMN "lessons_tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_sets" ADD COLUMN "activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."lesson_sets" ADD COLUMN "judged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skills" ADD COLUMN "lessons_tried_at" timestamp with time zone;