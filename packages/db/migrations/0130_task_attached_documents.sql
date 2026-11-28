-- The documents that the maker of a task attached to it. The prompt of the task marks each one in its list.
CREATE TABLE "hindsight_os"."task_attached_documents" (
	"task_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"added_by_kind" "hindsight_os"."actor_kind",
	"added_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_attached_documents_task_id_document_id_pk" PRIMARY KEY("task_id","document_id"),
	CONSTRAINT "task_attached_documents_added_by_pair" CHECK (("hindsight_os"."task_attached_documents"."added_by_kind" IS NULL) = ("hindsight_os"."task_attached_documents"."added_by_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_attached_documents" ADD CONSTRAINT "task_attached_documents_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."task_attached_documents" ADD CONSTRAINT "task_attached_documents_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "hindsight_os"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_attached_documents_document_idx" ON "hindsight_os"."task_attached_documents" USING btree ("document_id");
