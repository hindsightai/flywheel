ALTER TYPE "hindsight_os"."agent_status" ADD VALUE 'pending_approval';--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "hired_by_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD CONSTRAINT "agents_hired_by_agent_id_agents_id_fk" FOREIGN KEY ("hired_by_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;