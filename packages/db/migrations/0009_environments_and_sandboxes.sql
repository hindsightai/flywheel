-- P4a: environments, their leases, and the agent's place to run.
-- No enum label is added here, so nothing in this file depends on a type that does not yet exist.
CREATE TABLE "hindsight_os"."environment_leases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"environment_id" uuid,
	"agent_id" uuid,
	"task_id" uuid,
	"run_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"lease_policy" text DEFAULT 'ephemeral' NOT NULL,
	-- snapshots taken at acquire time, so the reaper can build a ProviderContext after the environment is gone
	"provider" text,
	"environment_name" text DEFAULT '' NOT NULL,
	"provider_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"provider_lease_id" text,
	"provider_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"failure_reason" text,
	"cleanup_attempts" integer DEFAULT 0 NOT NULL,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "environment_leases_status" CHECK ("hindsight_os"."environment_leases"."status" in ('pending', 'active', 'released', 'failed', 'pending_cleanup')),
	CONSTRAINT "environment_leases_policy" CHECK ("hindsight_os"."environment_leases"."lease_policy" in ('ephemeral', 'reusable'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."environments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"driver" text DEFAULT 'local' NOT NULL,
	"provider" text,
	"status" text DEFAULT 'active' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"env_vars" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_probe_at" timestamp with time zone,
	"last_probe_ok" boolean,
	"last_probe" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "environments_driver" CHECK ("hindsight_os"."environments"."driver" in ('local', 'ssh', 'sandbox')),
	CONSTRAINT "environments_status" CHECK ("hindsight_os"."environments"."status" in ('active', 'disabled')),
	CONSTRAINT "environments_provider_matches_driver" CHECK (("hindsight_os"."environments"."driver" = 'sandbox') = ("hindsight_os"."environments"."provider" is not null)),
	CONSTRAINT "environments_provider_known" CHECK ("hindsight_os"."environments"."provider" is null or "hindsight_os"."environments"."provider" in ('kubernetes', 'modal', 'fake'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "environment_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."environment_leases" ADD CONSTRAINT "environment_leases_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- set null, not cascade: a pending_cleanup row is the only durable teardown reference the reaper has.
ALTER TABLE "hindsight_os"."environment_leases" ADD CONSTRAINT "environment_leases_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "hindsight_os"."environments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."environment_leases" ADD CONSTRAINT "environment_leases_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."environment_leases" ADD CONSTRAINT "environment_leases_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."environment_leases" ADD CONSTRAINT "environment_leases_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."environments" ADD CONSTRAINT "environments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "environment_leases_company_environment_status_idx" ON "hindsight_os"."environment_leases" USING btree ("company_id","environment_id","status");--> statement-breakpoint
CREATE INDEX "environment_leases_run_idx" ON "hindsight_os"."environment_leases" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "environment_leases_company_expires_idx" ON "hindsight_os"."environment_leases" USING btree ("company_id","expires_at");--> statement-breakpoint
CREATE INDEX "environment_leases_cleanup_idx" ON "hindsight_os"."environment_leases" USING btree ("status","cleanup_attempts");--> statement-breakpoint
CREATE UNIQUE INDEX "environments_company_name_uq" ON "hindsight_os"."environments" USING btree ("company_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "environments_company_default_uq" ON "hindsight_os"."environments" USING btree ("company_id") WHERE "hindsight_os"."environments"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "environments_company_local_uq" ON "hindsight_os"."environments" USING btree ("company_id") WHERE "hindsight_os"."environments"."driver" = 'local';--> statement-breakpoint
CREATE INDEX "environments_company_driver_idx" ON "hindsight_os"."environments" USING btree ("company_id","driver");--> statement-breakpoint
ALTER TABLE "hindsight_os"."agents" ADD CONSTRAINT "agents_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "hindsight_os"."environments"("id") ON DELETE set null ON UPDATE no action;