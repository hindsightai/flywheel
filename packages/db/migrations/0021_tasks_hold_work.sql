ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'transitioned';--> statement-breakpoint
ALTER TYPE "hindsight_os"."task_activity_kind" ADD VALUE 'reopened';--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "business_function_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "deliverable_type_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "stage_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "entered_stage_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "waiting_on" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "waiting_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "resolution" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_deliverable_type_id_deliverable_types_id_fk" FOREIGN KEY ("deliverable_type_id") REFERENCES "hindsight_os"."deliverable_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_stage_id_pipeline_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "hindsight_os"."pipeline_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_company_function_idx" ON "hindsight_os"."tasks" USING btree ("company_id","business_function_id");--> statement-breakpoint
CREATE INDEX "tasks_company_type_idx" ON "hindsight_os"."tasks" USING btree ("company_id","deliverable_type_id");--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_waiting_shape" CHECK (("hindsight_os"."tasks"."waiting_on" is null) = ("hindsight_os"."tasks"."waiting_since" is null));