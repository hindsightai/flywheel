CREATE TABLE "hindsight_os"."feedback_decision_revisions" (
	"decision_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_decision_revisions_decision_id_number_pk" PRIMARY KEY("decision_id","number")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."feedback_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"function_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"source_id" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"delivered" integer DEFAULT 0 NOT NULL,
	"next_delivery" timestamp with time zone,
	CONSTRAINT "feedback_decision_source_uq" UNIQUE("company_id","source_id")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."feedback_decision_revisions" ADD CONSTRAINT "feedback_decision_revisions_decision_id_feedback_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "hindsight_os"."feedback_decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."feedback_decisions" ADD CONSTRAINT "feedback_decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."feedback_decisions" ADD CONSTRAINT "feedback_decisions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."feedback_decisions" ADD CONSTRAINT "feedback_decisions_function_id_business_functions_id_fk" FOREIGN KEY ("function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."feedback_decisions" ADD CONSTRAINT "feedback_decisions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_decision_task_idx" ON "hindsight_os"."feedback_decisions" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "feedback_decision_delivery_idx" ON "hindsight_os"."feedback_decisions" USING btree ("next_delivery");