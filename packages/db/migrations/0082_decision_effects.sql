-- PRD AC 28: the decisions whose measured effect the daily job retained, so it retains each one once.
CREATE TABLE "hindsight_os"."decision_effects" (
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade,
	"business_function_id" uuid NOT NULL REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade,
	"effect" text,
	"retained_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_effects_kind_subject_id_pk" PRIMARY KEY("kind","subject_id")
);
--> statement-breakpoint
CREATE INDEX "decision_effects_function_idx" ON "hindsight_os"."decision_effects" USING btree ("business_function_id");
