CREATE TABLE "hindsight_os"."team_previous_slugs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."teams" ADD COLUMN "slug_set_by_hand" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."team_previous_slugs" ADD CONSTRAINT "team_previous_slugs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."team_previous_slugs" ADD CONSTRAINT "team_previous_slugs_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_previous_slugs_company_slug_uq" ON "hindsight_os"."team_previous_slugs" USING btree ("company_id","slug");--> statement-breakpoint
CREATE INDEX "team_previous_slugs_team_idx" ON "hindsight_os"."team_previous_slugs" USING btree ("team_id");