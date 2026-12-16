CREATE TABLE "hindsight_os"."access_request_dependents" (
	"request_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	CONSTRAINT "access_request_dependents_request_id_task_id_pk" PRIMARY KEY("request_id","task_id")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."access_request_dependents" ADD CONSTRAINT "access_request_dependents_request_id_access_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "hindsight_os"."access_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."access_request_dependents" ADD CONSTRAINT "access_request_dependents_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;