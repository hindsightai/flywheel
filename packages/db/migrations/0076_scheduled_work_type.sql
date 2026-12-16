-- PRD 4.4: the deliverable type that scheduled work makes. The warning of PRD 4.2 reads its result wait.
ALTER TABLE "flywheel"."tasks" ADD COLUMN "planned_type_id" uuid REFERENCES "flywheel"."deliverable_types"("id") ON DELETE set null;
