CREATE TABLE "flywheel"."skill_amendments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"rule_key" uuid NOT NULL,
	"quote" text NOT NULL,
	"replacement" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "flywheel"."skill_amendments" ADD CONSTRAINT "skill_amendments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."skill_amendments" ADD CONSTRAINT "skill_amendments_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "flywheel"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "skill_amendments_skill_idx" ON "flywheel"."skill_amendments" USING btree ("company_id","skill_id");--> statement-breakpoint
CREATE INDEX "skill_amendments_rule_idx" ON "flywheel"."skill_amendments" USING btree ("company_id","rule_key");