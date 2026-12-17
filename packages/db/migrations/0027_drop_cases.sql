-- Task 3.19: cases are gone. Every piece of work is a task.
-- The foreign key goes before the tables. A CASCADE drop of cases removes it, and a later DROP CONSTRAINT fails.
ALTER TABLE "flywheel"."access_requests" DROP CONSTRAINT "access_requests_case_id_cases_id_fk";--> statement-breakpoint
DROP TABLE "flywheel"."case_attachments" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."case_blockers" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."case_events" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."case_labels" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."case_task_links" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."cases" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."pipeline_automation_executions" CASCADE;--> statement-breakpoint
-- The two enums lose a value. Postgres cannot drop an enum value, so each type is rebuilt. Rows with the old value go first.
DELETE FROM "flywheel"."documents" WHERE "owner_kind" = 'case';--> statement-breakpoint
-- A folder under a cases folder moves to the top first. The parent key is ON DELETE restrict.
UPDATE "flywheel"."folders" SET "parent_id" = NULL WHERE "parent_id" IN (SELECT "id" FROM "flywheel"."folders" WHERE "kind" = 'cases');--> statement-breakpoint
DELETE FROM "flywheel"."folders" WHERE "kind" = 'cases';--> statement-breakpoint
ALTER TABLE "flywheel"."documents" ALTER COLUMN "owner_kind" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "flywheel"."document_owner_kind";--> statement-breakpoint
CREATE TYPE "flywheel"."document_owner_kind" AS ENUM('company', 'agent', 'task', 'routine', 'pipeline');--> statement-breakpoint
ALTER TABLE "flywheel"."documents" ALTER COLUMN "owner_kind" SET DATA TYPE "flywheel"."document_owner_kind" USING "owner_kind"::"flywheel"."document_owner_kind";--> statement-breakpoint
ALTER TABLE "flywheel"."folders" ALTER COLUMN "kind" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "flywheel"."folder_kind";--> statement-breakpoint
CREATE TYPE "flywheel"."folder_kind" AS ENUM('tasks', 'documents', 'artifacts', 'routines', 'skills');--> statement-breakpoint
ALTER TABLE "flywheel"."folders" ALTER COLUMN "kind" SET DATA TYPE "flywheel"."folder_kind" USING "kind"::"flywheel"."folder_kind";--> statement-breakpoint
ALTER TABLE "flywheel"."access_requests" DROP COLUMN "case_id";--> statement-breakpoint
ALTER TABLE "flywheel"."companies" DROP COLUMN "next_case_number";--> statement-breakpoint
ALTER TABLE "flywheel"."pipeline_stages" DROP COLUMN "automation";--> statement-breakpoint
ALTER TABLE "flywheel"."pipelines" DROP COLUMN "next_case_number";--> statement-breakpoint
DROP TYPE "flywheel"."automation_outcome";--> statement-breakpoint
DROP TYPE "flywheel"."case_event_kind";--> statement-breakpoint
DROP TYPE "flywheel"."case_status";