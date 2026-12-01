CREATE TYPE "hindsight_os"."path_step_status" AS ENUM('open', 'done');--> statement-breakpoint
CREATE TABLE "hindsight_os"."function_path_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"status" "hindsight_os"."path_step_status" DEFAULT 'open' NOT NULL,
	"task_id" uuid,
	"checkpoint_interaction_id" uuid,
	"work_product_id" uuid,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_path_steps" ADD CONSTRAINT "function_path_steps_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_path_steps" ADD CONSTRAINT "function_path_steps_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_path_steps" ADD CONSTRAINT "function_path_steps_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_path_steps" ADD CONSTRAINT "function_path_steps_checkpoint_interaction_id_task_interactions_id_fk" FOREIGN KEY ("checkpoint_interaction_id") REFERENCES "hindsight_os"."task_interactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_path_steps" ADD CONSTRAINT "function_path_steps_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "function_path_steps_function_step_uq" ON "hindsight_os"."function_path_steps" USING btree ("business_function_id","step_key");