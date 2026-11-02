ALTER TABLE "hindsight_os"."agents" ADD COLUMN "business_function_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "lead_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD CONSTRAINT "agents_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."business_functions" ADD CONSTRAINT "business_functions_lead_agent_id_agents_id_fk" FOREIGN KEY ("lead_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- A function's lead is its team's lead.
UPDATE "hindsight_os"."business_functions" AS f SET "lead_agent_id" = t."lead_agent_id"
  FROM "hindsight_os"."teams" AS t WHERE t."id" = f."team_id" AND f."lead_agent_id" IS NULL;--> statement-breakpoint
-- An agent's function is the one function of its team. A team with two or more functions leaves the column null.
UPDATE "hindsight_os"."agents" AS a SET "business_function_id" = f."id"
  FROM "hindsight_os"."business_functions" AS f
  WHERE f."team_id" = a."team_id" AND a."business_function_id" IS NULL
    AND (SELECT count(*) FROM "hindsight_os"."business_functions" AS o WHERE o."team_id" = a."team_id") = 1;--> statement-breakpoint
-- "Grow organic traffic" is now "Automate SEO strategy".
UPDATE "hindsight_os"."business_functions" SET "solution_key" = 'automate-seo-strategy' WHERE "solution_key" = 'grow-organic-traffic';
