CREATE TABLE "hindsight_os"."decision_model_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"harness_kind" text NOT NULL,
	"model" text,
	"note" text DEFAULT '' NOT NULL,
	"chosen_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."decision_retention" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"keep_decided_days" integer DEFAULT 90 NOT NULL,
	"auto_archive" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_model_settings" ADD CONSTRAINT "decision_model_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_model_settings" ADD CONSTRAINT "decision_model_settings_chosen_by_user_id_users_id_fk" FOREIGN KEY ("chosen_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_retention" ADD CONSTRAINT "decision_retention_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "decision_model_settings_company_idx" ON "hindsight_os"."decision_model_settings" USING btree ("company_id","created_at");