CREATE TABLE "hindsight_os"."catalog_start_receipts" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"delivery_key" uuid NOT NULL,
	"input_hash" text NOT NULL,
	"result" jsonb NOT NULL,
	CONSTRAINT "catalog_start_receipts_company_id_user_id_delivery_key_pk" PRIMARY KEY("company_id","user_id","delivery_key")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."inbox_feedback_receipts" (
	"request_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_feedback_receipts_request_id_user_id_pk" PRIMARY KEY("request_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."inbox_subjects" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"origin" uuid NOT NULL,
	CONSTRAINT "inbox_subject_origin_uq" UNIQUE("company_id","user_id","origin")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."catalog_start_receipts" ADD CONSTRAINT "catalog_start_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."catalog_start_receipts" ADD CONSTRAINT "catalog_start_receipts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."inbox_feedback_receipts" ADD CONSTRAINT "inbox_feedback_receipts_request_id_task_interactions_id_fk" FOREIGN KEY ("request_id") REFERENCES "hindsight_os"."task_interactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."inbox_feedback_receipts" ADD CONSTRAINT "inbox_feedback_receipts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."inbox_subjects" ADD CONSTRAINT "inbox_subjects_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."inbox_subjects" ADD CONSTRAINT "inbox_subjects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."inbox_subjects" ADD CONSTRAINT "inbox_subjects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;