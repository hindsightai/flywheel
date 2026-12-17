CREATE TABLE "flywheel"."experiments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "flywheel"."companies"("id") ON DELETE cascade,
	"business_function_id" uuid NOT NULL REFERENCES "flywheel"."business_functions"("id") ON DELETE cascade,
	"question" text NOT NULL,
	"choice_field" text NOT NULL,
	"values" jsonb NOT NULL,
	"measure_id" uuid NOT NULL REFERENCES "flywheel"."measures"("id") ON DELETE cascade,
	"expected" text NOT NULL,
	"started_at" date NOT NULL,
	"review_on" date NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"result" text,
	"review_task_id" uuid REFERENCES "flywheel"."tasks"("id") ON DELETE set null,
	"created_by_agent_id" uuid REFERENCES "flywheel"."agents"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "experiments_function_idx" ON "flywheel"."experiments" USING btree ("business_function_id");--> statement-breakpoint
CREATE INDEX "experiments_review_idx" ON "flywheel"."experiments" USING btree ("status","review_on");
