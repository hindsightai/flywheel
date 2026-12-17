-- A version of a skill that an agent writes keeps the task of its run. A version by a person or the product has none.
ALTER TABLE "flywheel"."skill_versions" ADD COLUMN "task_id" uuid CONSTRAINT "skill_versions_task_id_tasks_id_fk" REFERENCES "flywheel"."tasks"("id") ON DELETE SET NULL;
