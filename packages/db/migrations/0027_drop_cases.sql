-- Task 3.19: cases are gone. Every piece of work is a task.
-- The foreign key goes before the tables. A CASCADE drop of cases removes it, and a later DROP CONSTRAINT fails.
ALTER TABLE "hindsight_os"."access_requests" DROP CONSTRAINT "access_requests_case_id_cases_id_fk";--> statement-breakpoint
DROP TABLE "hindsight_os"."case_attachments" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."case_blockers" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."case_events" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."case_labels" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."case_task_links" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."cases" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."pipeline_automation_executions" CASCADE;--> statement-breakpoint
-- The two enums lose a value. Postgres cannot drop an enum value, so each type is rebuilt. Rows with the old value go first.
DELETE FROM "hindsight_os"."documents" WHERE "owner_kind" = 'case';--> statement-breakpoint
-- A folder under a cases folder moves to the top first. The parent key is ON DELETE restrict.
UPDATE "hindsight_os"."folders" SET "parent_id" = NULL WHERE "parent_id" IN (SELECT "id" FROM "hindsight_os"."folders" WHERE "kind" = 'cases');--> statement-breakpoint
DELETE FROM "hindsight_os"."folders" WHERE "kind" = 'cases';--> statement-breakpoint
ALTER TABLE "hindsight_os"."documents" ALTER COLUMN "owner_kind" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "hindsight_os"."document_owner_kind";--> statement-breakpoint
CREATE TYPE "hindsight_os"."document_owner_kind" AS ENUM('company', 'agent', 'task', 'routine', 'pipeline');--> statement-breakpoint
ALTER TABLE "hindsight_os"."documents" ALTER COLUMN "owner_kind" SET DATA TYPE "hindsight_os"."document_owner_kind" USING "owner_kind"::"hindsight_os"."document_owner_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."folders" ALTER COLUMN "kind" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "hindsight_os"."folder_kind";--> statement-breakpoint
CREATE TYPE "hindsight_os"."folder_kind" AS ENUM('tasks', 'documents', 'artifacts', 'routines', 'skills');--> statement-breakpoint
ALTER TABLE "hindsight_os"."folders" ALTER COLUMN "kind" SET DATA TYPE "hindsight_os"."folder_kind" USING "kind"::"hindsight_os"."folder_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."access_requests" DROP COLUMN "case_id";--> statement-breakpoint
ALTER TABLE "hindsight_os"."companies" DROP COLUMN "next_case_number";--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_stages" DROP COLUMN "automation";--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipelines" DROP COLUMN "next_case_number";--> statement-breakpoint
DROP TYPE "hindsight_os"."automation_outcome";--> statement-breakpoint
DROP TYPE "hindsight_os"."case_event_kind";--> statement-breakpoint
DROP TYPE "hindsight_os"."case_status";