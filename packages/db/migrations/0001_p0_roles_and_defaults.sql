CREATE TYPE "hindsight_os"."agent_role" AS ENUM('ceo', 'cto', 'cmo', 'cfo', 'security', 'engineer', 'designer', 'pm', 'qa', 'devops', 'researcher', 'general');--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ALTER COLUMN "status" SET DEFAULT 'active';--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ALTER COLUMN "status" SET DEFAULT 'todo';--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "role" "hindsight_os"."agent_role" DEFAULT 'general' NOT NULL;--> statement-breakpoint
UPDATE "hindsight_os"."agents" SET "status" = 'active' WHERE "status" = 'draft';
