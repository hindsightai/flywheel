CREATE TABLE "hindsight_os"."review_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"rule_key" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"passed" boolean NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."rule_hits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid,
	"rule_key" uuid,
	"source_id" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD COLUMN "stage_key" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD COLUMN "role_key" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD COLUMN "check_question" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD COLUMN "times_said" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD COLUMN "quotes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD COLUMN "supersedes_rule_key" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."review_checks" ADD CONSTRAINT "review_checks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rule_hits" ADD CONSTRAINT "rule_hits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_checks_wp_rev_idx" ON "hindsight_os"."review_checks" USING btree ("company_id","work_product_id","revision_id");--> statement-breakpoint
CREATE INDEX "rule_hits_company_created_idx" ON "hindsight_os"."rule_hits" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "rule_hits_source_idx" ON "hindsight_os"."rule_hits" USING btree ("company_id","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rule_hits_claim_uq" ON "hindsight_os"."rule_hits" USING btree ("company_id","source_id") WHERE kind = 'claimed';