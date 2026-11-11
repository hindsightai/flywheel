-- contract: 0.1.1
DROP INDEX "hindsight_os"."skills_company_slug_uq";--> statement-breakpoint
ALTER TABLE "hindsight_os"."skills" ADD COLUMN "team_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skills" ADD CONSTRAINT "skills_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "skills_team_slug_uq" ON "hindsight_os"."skills" USING btree ("team_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "skills_company_slug_no_team_uq" ON "hindsight_os"."skills" USING btree ("company_id","slug") WHERE "hindsight_os"."skills"."team_id" is null;--> statement-breakpoint
CREATE INDEX "skills_company_team_idx" ON "hindsight_os"."skills" USING btree ("company_id","team_id");