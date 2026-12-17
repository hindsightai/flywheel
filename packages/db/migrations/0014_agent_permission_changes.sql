CREATE TABLE "flywheel"."agent_permission_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"changed_by_user_id" uuid,
	"permission" text NOT NULL,
	"allowed" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "flywheel"."agent_permission_changes" ADD CONSTRAINT "agent_permission_changes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_permission_changes" ADD CONSTRAINT "agent_permission_changes_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."agent_permission_changes" ADD CONSTRAINT "agent_permission_changes_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "flywheel"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_permission_changes_company_created_idx" ON "flywheel"."agent_permission_changes" USING btree ("company_id","created_at");