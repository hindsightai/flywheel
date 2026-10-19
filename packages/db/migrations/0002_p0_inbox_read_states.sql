CREATE TABLE "hindsight_os"."task_inbox_dismissals" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_inbox_dismissals_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."task_read_states" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_read_states_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_inbox_dismissals" ADD CONSTRAINT "task_inbox_dismissals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_inbox_dismissals" ADD CONSTRAINT "task_inbox_dismissals_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_inbox_dismissals" ADD CONSTRAINT "task_inbox_dismissals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_read_states" ADD CONSTRAINT "task_read_states_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_read_states" ADD CONSTRAINT "task_read_states_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_read_states" ADD CONSTRAINT "task_read_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_inbox_dismissals_company_user_idx" ON "hindsight_os"."task_inbox_dismissals" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE INDEX "task_read_states_company_user_idx" ON "hindsight_os"."task_read_states" USING btree ("company_id","user_id");