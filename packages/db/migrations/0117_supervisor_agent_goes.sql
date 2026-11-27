-- contract: 0.1.2
-- The supervisor agent went on 2026-11-26. This file removes what only that agent used.
-- Rows: an agent with the role supervisor gets the role general, and the trust supervisor becomes the trust standard.
-- A pause that the supervisor agent made becomes a pause by hand. A blocker that it resolved reads as superseded.
-- Each finding, each act of the agent and each of its 2 stop sentences goes.
-- Schema: the tables supervisor_limits and supervisor_findings, the column supervisor_actions.finding_id, and 13 labels
-- of 4 types. The server's job, its 5 kinds of act and its record stay.
UPDATE "hindsight_os"."agents" SET "permissions" = jsonb_set("permissions", '{preset}', '"standard"') WHERE "permissions"->>'preset' = 'supervisor';--> statement-breakpoint
UPDATE "hindsight_os"."tasks" SET "blocked_reason_code" = NULL, "blocked_reason_params" = NULL, "blocked_since" = NULL WHERE "blocked_reason_code" IN ('supervisor_finding', 'supervisor_paged');--> statement-breakpoint
UPDATE "hindsight_os"."agents" SET "blocked_reason_code" = NULL, "blocked_reason_params" = NULL, "blocked_since" = NULL WHERE "blocked_reason_code" IN ('supervisor_finding', 'supervisor_paged');--> statement-breakpoint
DELETE FROM "hindsight_os"."task_blockers" WHERE "cause" IN ('supervisor_finding', 'supervisor_paged');--> statement-breakpoint
DELETE FROM "hindsight_os"."supervisor_actions" WHERE "action"::text NOT IN ('retried', 'reconciled', 'released_and_rewoke', 'waited_and_rewoke', 'paged');--> statement-breakpoint
DROP TABLE "hindsight_os"."supervisor_findings" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."supervisor_limits" CASCADE;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ALTER COLUMN "role" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ALTER COLUMN "role" SET DEFAULT 'general'::text;--> statement-breakpoint
UPDATE "hindsight_os"."agents" SET "role" = 'general' WHERE "role" = 'supervisor';--> statement-breakpoint
DROP TYPE "hindsight_os"."agent_role";--> statement-breakpoint
CREATE TYPE "hindsight_os"."agent_role" AS ENUM('ceo', 'cto', 'cmo', 'cfo', 'security', 'engineer', 'designer', 'pm', 'qa', 'devops', 'researcher', 'general');--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ALTER COLUMN "role" SET DEFAULT 'general'::"hindsight_os"."agent_role";--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ALTER COLUMN "role" SET DATA TYPE "hindsight_os"."agent_role" USING "role"::"hindsight_os"."agent_role";--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_blockers" ALTER COLUMN "resolved_by" SET DATA TYPE text;--> statement-breakpoint
UPDATE "hindsight_os"."task_blockers" SET "resolved_by" = 'superseded' WHERE "resolved_by" = 'supervisor';--> statement-breakpoint
DROP TYPE "hindsight_os"."blocker_resolution";--> statement-breakpoint
CREATE TYPE "hindsight_os"."blocker_resolution" AS ENUM('wake_admitted', 'run_advanced', 'operator', 'superseded');--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_blockers" ALTER COLUMN "resolved_by" SET DATA TYPE "hindsight_os"."blocker_resolution" USING "resolved_by"::"hindsight_os"."blocker_resolution";--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ALTER COLUMN "pause_reason" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."companies" ALTER COLUMN "pause_reason" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ALTER COLUMN "pause_reason" SET DATA TYPE text;--> statement-breakpoint
UPDATE "hindsight_os"."agents" SET "pause_reason" = 'manual' WHERE "pause_reason" = 'supervisor';--> statement-breakpoint
UPDATE "hindsight_os"."companies" SET "pause_reason" = 'manual' WHERE "pause_reason" = 'supervisor';--> statement-breakpoint
UPDATE "hindsight_os"."projects" SET "pause_reason" = 'manual' WHERE "pause_reason" = 'supervisor';--> statement-breakpoint
DROP TYPE "hindsight_os"."pause_reason";--> statement-breakpoint
CREATE TYPE "hindsight_os"."pause_reason" AS ENUM('manual', 'budget');--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ALTER COLUMN "pause_reason" SET DATA TYPE "hindsight_os"."pause_reason" USING "pause_reason"::"hindsight_os"."pause_reason";--> statement-breakpoint
ALTER TABLE "hindsight_os"."companies" ALTER COLUMN "pause_reason" SET DATA TYPE "hindsight_os"."pause_reason" USING "pause_reason"::"hindsight_os"."pause_reason";--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ALTER COLUMN "pause_reason" SET DATA TYPE "hindsight_os"."pause_reason" USING "pause_reason"::"hindsight_os"."pause_reason";--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_actions" ALTER COLUMN "action" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "hindsight_os"."supervisor_action_kind";--> statement-breakpoint
CREATE TYPE "hindsight_os"."supervisor_action_kind" AS ENUM('retried', 'reconciled', 'released_and_rewoke', 'waited_and_rewoke', 'paged');--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_actions" ALTER COLUMN "action" SET DATA TYPE "hindsight_os"."supervisor_action_kind" USING "action"::"hindsight_os"."supervisor_action_kind";--> statement-breakpoint
ALTER TABLE "hindsight_os"."supervisor_actions" DROP COLUMN "finding_id";