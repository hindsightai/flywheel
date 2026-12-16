-- Each change to the description, the owner or the skill of a stage has a row. The row says who made the change.
-- A change by the team lead also has the task of its run and the note of the person behind that task.
CREATE TABLE "flywheel"."stage_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"field" text NOT NULL,
	"earlier_value" text,
	"new_value" text,
	"actor_kind" "flywheel"."actor_kind" NOT NULL,
	"actor_id" uuid NOT NULL,
	"task_id" uuid,
	"note_source_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stage_changes_field_check" CHECK ("flywheel"."stage_changes"."field" in ('description', 'owner', 'skill'))
);
--> statement-breakpoint
ALTER TABLE "flywheel"."stage_changes" ADD CONSTRAINT "stage_changes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."stage_changes" ADD CONSTRAINT "stage_changes_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "flywheel"."pipeline_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."stage_changes" ADD CONSTRAINT "stage_changes_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stage_changes_stage_created_idx" ON "flywheel"."stage_changes" USING btree ("stage_id","created_at");--> statement-breakpoint
CREATE INDEX "stage_changes_company_created_idx" ON "flywheel"."stage_changes" USING btree ("company_id","created_at");