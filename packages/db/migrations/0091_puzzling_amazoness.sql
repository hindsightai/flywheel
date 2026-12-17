CREATE TABLE "flywheel"."rule_tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"rule_key" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"kind" text DEFAULT 'plan' NOT NULL,
	"task_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_tasks_kind_check" CHECK ("flywheel"."rule_tasks"."kind" in ('plan', 'method'))
);
--> statement-breakpoint
ALTER TABLE "flywheel"."rule_tasks" ADD CONSTRAINT "rule_tasks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."rule_tasks" ADD CONSTRAINT "rule_tasks_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "flywheel"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."rule_tasks" ADD CONSTRAINT "rule_tasks_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rule_tasks_rule_team_kind_uq" ON "flywheel"."rule_tasks" USING btree ("rule_key","team_id","kind");--> statement-breakpoint
CREATE INDEX "rule_tasks_company_idx" ON "flywheel"."rule_tasks" USING btree ("company_id");
