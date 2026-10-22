CREATE TABLE "hindsight_os"."agent_action_audit" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"action" text NOT NULL,
	"status" integer NOT NULL,
	"result" text NOT NULL,
	"run_id" uuid,
	"task_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_action_audit" ADD CONSTRAINT "agent_action_audit_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agent_action_audit" ADD CONSTRAINT "agent_action_audit_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_action_audit_company_created_idx" ON "hindsight_os"."agent_action_audit" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_action_audit_agent_idx" ON "hindsight_os"."agent_action_audit" USING btree ("agent_id","created_at");