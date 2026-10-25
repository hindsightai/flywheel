ALTER TABLE "hindsight_os"."agents" ADD COLUMN "hired_for_project_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD COLUMN "parent_project_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD COLUMN "deliverable" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD COLUMN "deliverable_artifact_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD CONSTRAINT "agents_hired_for_project_id_projects_id_fk" FOREIGN KEY ("hired_for_project_id") REFERENCES "hindsight_os"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD CONSTRAINT "projects_parent_project_id_projects_id_fk" FOREIGN KEY ("parent_project_id") REFERENCES "hindsight_os"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD CONSTRAINT "projects_deliverable_artifact_id_artifacts_id_fk" FOREIGN KEY ("deliverable_artifact_id") REFERENCES "hindsight_os"."artifacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- P10c R7: the Chief of Staff is never paused. Every company on disk that has a paused one gets her back.
-- An agent that does not run has no cost, so a paused Chief of Staff saved nothing and removed the one
-- agent that can tell the Boss what stopped.
-- The role is compared as text on purpose. On a fresh database every migration runs in one transaction, and
-- Postgres refuses a new enum value in the transaction that added it ("unsafe use of new value"). The value
-- chief_of_staff arrives in 0053, so comparing the enum literal here fails on every new install.
UPDATE "hindsight_os"."agents" SET "status" = 'active', "paused_at" = NULL, "pause_reason" = NULL
  WHERE "role"::text = 'chief_of_staff' AND "status"::text = 'paused';
