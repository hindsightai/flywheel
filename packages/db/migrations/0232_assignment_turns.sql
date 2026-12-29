-- contract: 0.1.1-next.313
ALTER TYPE "flywheel"."task_activity_kind" ADD VALUE 'assignment_direction' BEFORE 'commented';--> statement-breakpoint
CREATE UNIQUE INDEX "assignment_turn_once" ON "flywheel"."task_activity" USING btree ("company_id","task_id",("data"->>'turnId')) WHERE "flywheel"."task_activity"."data" ? 'assignmentEffect';