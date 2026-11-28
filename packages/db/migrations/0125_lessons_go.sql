-- contract: 0.1.2
-- The server keeps no lessons of a skill or of an agent. The 4 tables of lessons go with their rows.
DROP TABLE "hindsight_os"."lesson_checks" CASCADE;
--> statement-breakpoint
DROP TABLE "hindsight_os"."lessons" CASCADE;
--> statement-breakpoint
DROP TABLE "hindsight_os"."lesson_inputs" CASCADE;
--> statement-breakpoint
DROP TABLE "hindsight_os"."lesson_sets" CASCADE;
--> statement-breakpoint
-- Only the update of lessons read these columns.
ALTER TABLE "hindsight_os"."agents" DROP COLUMN "lessons_tried_at";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."skills" DROP COLUMN "lessons_tried_at";
--> statement-breakpoint
-- The weekly memory check counts no lesson input, so it stores no count.
ALTER TABLE "hindsight_os"."memory_audits" DROP COLUMN "result";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_audits" DROP COLUMN "refresh_on_since";
--> statement-breakpoint
-- The server asks the decisions d1 and d4 only. The rows of d2, d3 and d5 go, so the check admits 2 kinds.
ALTER TABLE "hindsight_os"."decisions" DROP CONSTRAINT "decisions_decision_check";
--> statement-breakpoint
DELETE FROM "hindsight_os"."decisions" WHERE "decision" NOT IN ('d1', 'd4');
--> statement-breakpoint
ALTER TABLE "hindsight_os"."decisions" ADD CONSTRAINT "decisions_decision_check" CHECK ("hindsight_os"."decisions"."decision" in ('d1', 'd4'));
--> statement-breakpoint
-- No code reads the setting "lessonRefresh". An organization that stored a value for it loses the key.
UPDATE "hindsight_os"."companies" SET "settings" = "settings" - 'lessonRefresh' WHERE "settings" ? 'lessonRefresh';
