-- contract: 0.1.2
-- The supervisor agent went on 2026-11-26. This file removes what only that agent used.
-- Rows: an agent with the role supervisor gets the role general, and the trust supervisor becomes the trust standard.
-- A pause that the supervisor agent made becomes a pause by hand. A blocker that it resolved reads as superseded.
-- Each finding, each act of the agent and each of its 2 stop sentences goes.
-- Schema: the tables supervisor_limits and supervisor_findings, the column supervisor_actions.finding_id, and 13 labels
-- of 4 types. The server's job, its 5 kinds of act and its record stay.
UPDATE "flywheel"."agents" SET "permissions" = jsonb_set("permissions", '{preset}', '"standard"') WHERE "permissions"->>'preset' = 'supervisor';--> statement-breakpoint
UPDATE "flywheel"."tasks" SET "blocked_reason_code" = NULL, "blocked_reason_params" = NULL, "blocked_since" = NULL WHERE "blocked_reason_code" IN ('supervisor_finding', 'supervisor_paged');--> statement-breakpoint
UPDATE "flywheel"."agents" SET "blocked_reason_code" = NULL, "blocked_reason_params" = NULL, "blocked_since" = NULL WHERE "blocked_reason_code" IN ('supervisor_finding', 'supervisor_paged');--> statement-breakpoint
DELETE FROM "flywheel"."task_blockers" WHERE "cause" IN ('supervisor_finding', 'supervisor_paged');--> statement-breakpoint
DELETE FROM "flywheel"."supervisor_actions" WHERE "action"::text NOT IN ('retried', 'reconciled', 'released_and_rewoke', 'waited_and_rewoke', 'paged');--> statement-breakpoint
DROP TABLE "flywheel"."supervisor_findings" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."supervisor_limits" CASCADE;--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ALTER COLUMN "role" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ALTER COLUMN "role" SET DEFAULT 'general'::text;--> statement-breakpoint
UPDATE "flywheel"."agents" SET "role" = 'general' WHERE "role" = 'supervisor';--> statement-breakpoint
DROP TYPE "flywheel"."agent_role";--> statement-breakpoint
CREATE TYPE "flywheel"."agent_role" AS ENUM('ceo', 'cto', 'cmo', 'cfo', 'security', 'engineer', 'designer', 'pm', 'qa', 'devops', 'researcher', 'general');--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ALTER COLUMN "role" SET DEFAULT 'general'::"flywheel"."agent_role";--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ALTER COLUMN "role" SET DATA TYPE "flywheel"."agent_role" USING "role"::"flywheel"."agent_role";--> statement-breakpoint
ALTER TABLE "flywheel"."task_blockers" ALTER COLUMN "resolved_by" SET DATA TYPE text;--> statement-breakpoint
UPDATE "flywheel"."task_blockers" SET "resolved_by" = 'superseded' WHERE "resolved_by" = 'supervisor';--> statement-breakpoint
DROP TYPE "flywheel"."blocker_resolution";--> statement-breakpoint
CREATE TYPE "flywheel"."blocker_resolution" AS ENUM('wake_admitted', 'run_advanced', 'operator', 'superseded');--> statement-breakpoint
ALTER TABLE "flywheel"."task_blockers" ALTER COLUMN "resolved_by" SET DATA TYPE "flywheel"."blocker_resolution" USING "resolved_by"::"flywheel"."blocker_resolution";--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ALTER COLUMN "pause_reason" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "flywheel"."companies" ALTER COLUMN "pause_reason" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "flywheel"."projects" ALTER COLUMN "pause_reason" SET DATA TYPE text;--> statement-breakpoint
UPDATE "flywheel"."agents" SET "pause_reason" = 'manual' WHERE "pause_reason" = 'supervisor';--> statement-breakpoint
UPDATE "flywheel"."companies" SET "pause_reason" = 'manual' WHERE "pause_reason" = 'supervisor';--> statement-breakpoint
UPDATE "flywheel"."projects" SET "pause_reason" = 'manual' WHERE "pause_reason" = 'supervisor';--> statement-breakpoint
DROP TYPE "flywheel"."pause_reason";--> statement-breakpoint
CREATE TYPE "flywheel"."pause_reason" AS ENUM('manual', 'budget');--> statement-breakpoint
ALTER TABLE "flywheel"."agents" ALTER COLUMN "pause_reason" SET DATA TYPE "flywheel"."pause_reason" USING "pause_reason"::"flywheel"."pause_reason";--> statement-breakpoint
ALTER TABLE "flywheel"."companies" ALTER COLUMN "pause_reason" SET DATA TYPE "flywheel"."pause_reason" USING "pause_reason"::"flywheel"."pause_reason";--> statement-breakpoint
ALTER TABLE "flywheel"."projects" ALTER COLUMN "pause_reason" SET DATA TYPE "flywheel"."pause_reason" USING "pause_reason"::"flywheel"."pause_reason";--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_actions" ALTER COLUMN "action" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "flywheel"."supervisor_action_kind";--> statement-breakpoint
CREATE TYPE "flywheel"."supervisor_action_kind" AS ENUM('retried', 'reconciled', 'released_and_rewoke', 'waited_and_rewoke', 'paged');--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_actions" ALTER COLUMN "action" SET DATA TYPE "flywheel"."supervisor_action_kind" USING "action"::"flywheel"."supervisor_action_kind";--> statement-breakpoint
ALTER TABLE "flywheel"."supervisor_actions" DROP COLUMN "finding_id";