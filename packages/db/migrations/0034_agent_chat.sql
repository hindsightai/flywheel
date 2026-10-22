CREATE TYPE "hindsight_os"."conversation_state" AS ENUM('waiting', 'answered');--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "conversation_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "conversation_user_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "conversation_state" "hindsight_os"."conversation_state";--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_conversation_agent_id_agents_id_fk" FOREIGN KEY ("conversation_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_conversation_user_id_users_id_fk" FOREIGN KEY ("conversation_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_conversation_uq" ON "hindsight_os"."tasks" USING btree ("company_id","conversation_agent_id","conversation_user_id");