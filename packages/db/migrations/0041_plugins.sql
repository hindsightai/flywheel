CREATE TYPE "hindsight_os"."plugin_delivery_status" AS ENUM('received', 'handled', 'rejected', 'failed');--> statement-breakpoint
CREATE TYPE "hindsight_os"."plugin_job_run_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'timed_out', 'cancelled');--> statement-breakpoint
CREATE TYPE "hindsight_os"."plugin_lifecycle_event" AS ENUM('install', 'enable', 'disable', 'upgrade', 'uninstall');--> statement-breakpoint
CREATE TYPE "hindsight_os"."plugin_log_level" AS ENUM('debug', 'info', 'warn', 'error');--> statement-breakpoint
CREATE TYPE "hindsight_os"."plugin_status" AS ENUM('installed', 'enabled', 'disabled', 'error');--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_company_settings" (
	"plugin_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_company_settings_plugin_id_company_id_pk" PRIMARY KEY("plugin_id","company_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_config" (
	"plugin_id" uuid NOT NULL,
	"company_id" uuid,
	"key" text NOT NULL,
	"value" jsonb,
	"secret_key" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_config_one_of" CHECK (("hindsight_os"."plugin_config"."value" is null) or ("hindsight_os"."plugin_config"."secret_key" is null))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_job_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"job_key" text NOT NULL,
	"company_id" uuid,
	"status" "hindsight_os"."plugin_job_run_status" DEFAULT 'queued' NOT NULL,
	"triggered_by" text DEFAULT 'schedule' NOT NULL,
	"result" jsonb,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_job_schedules" (
	"plugin_id" uuid NOT NULL,
	"job_key" text NOT NULL,
	"next_due_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	CONSTRAINT "plugin_job_schedules_plugin_id_job_key_pk" PRIMARY KEY("plugin_id","job_key")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_lifecycle_acknowledgments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"event" "hindsight_os"."plugin_lifecycle_event" NOT NULL,
	"company_id" uuid,
	"ok" boolean NOT NULL,
	"error" text,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"company_id" uuid,
	"level" "hindsight_os"."plugin_log_level" NOT NULL,
	"message" text NOT NULL,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_managed_resources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"resource_key" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_migrations" (
	"plugin_id" uuid NOT NULL,
	"key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_migrations_plugin_id_key_pk" PRIMARY KEY("plugin_id","key")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_state" (
	"plugin_id" uuid NOT NULL,
	"company_id" uuid,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugin_webhook_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_id" uuid NOT NULL,
	"endpoint_key" text NOT NULL,
	"company_id" uuid,
	"status" "hindsight_os"."plugin_delivery_status" DEFAULT 'received' NOT NULL,
	"signature_header_present" boolean DEFAULT false NOT NULL,
	"body_bytes" integer DEFAULT 0 NOT NULL,
	"response_status" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."plugins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plugin_key" text NOT NULL,
	"version" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"status" "hindsight_os"."plugin_status" DEFAULT 'installed' NOT NULL,
	"plugin_dir" text NOT NULL,
	"schema_name" text NOT NULL,
	"last_error" text,
	"installed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugins_plugin_key_unique" UNIQUE("plugin_key"),
	CONSTRAINT "plugins_schema_name_unique" UNIQUE("schema_name")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_company_settings" ADD CONSTRAINT "plugin_company_settings_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_company_settings" ADD CONSTRAINT "plugin_company_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_config" ADD CONSTRAINT "plugin_config_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_config" ADD CONSTRAINT "plugin_config_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_job_runs" ADD CONSTRAINT "plugin_job_runs_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_job_runs" ADD CONSTRAINT "plugin_job_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_job_schedules" ADD CONSTRAINT "plugin_job_schedules_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_lifecycle_acknowledgments" ADD CONSTRAINT "plugin_lifecycle_acknowledgments_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_logs" ADD CONSTRAINT "plugin_logs_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_managed_resources" ADD CONSTRAINT "plugin_managed_resources_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_managed_resources" ADD CONSTRAINT "plugin_managed_resources_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_migrations" ADD CONSTRAINT "plugin_migrations_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_state" ADD CONSTRAINT "plugin_state_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_state" ADD CONSTRAINT "plugin_state_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugin_webhook_deliveries" ADD CONSTRAINT "plugin_webhook_deliveries_plugin_id_plugins_id_fk" FOREIGN KEY ("plugin_id") REFERENCES "hindsight_os"."plugins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."plugins" ADD CONSTRAINT "plugins_installed_by_user_id_users_id_fk" FOREIGN KEY ("installed_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_config_scope_key_uq" ON "hindsight_os"."plugin_config" USING btree ("plugin_id",coalesce("company_id", '00000000-0000-0000-0000-000000000000'),"key");--> statement-breakpoint
CREATE INDEX "plugin_job_runs_job_idx" ON "hindsight_os"."plugin_job_runs" USING btree ("plugin_id","job_key","created_at");--> statement-breakpoint
CREATE INDEX "plugin_job_schedules_due_idx" ON "hindsight_os"."plugin_job_schedules" USING btree ("next_due_at");--> statement-breakpoint
CREATE INDEX "plugin_lifecycle_ack_idx" ON "hindsight_os"."plugin_lifecycle_acknowledgments" USING btree ("plugin_id","created_at");--> statement-breakpoint
CREATE INDEX "plugin_logs_plugin_idx" ON "hindsight_os"."plugin_logs" USING btree ("plugin_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_managed_resources_uq" ON "hindsight_os"."plugin_managed_resources" USING btree ("plugin_id","company_id","kind","resource_key");--> statement-breakpoint
CREATE INDEX "plugin_managed_resources_resource_idx" ON "hindsight_os"."plugin_managed_resources" USING btree ("resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_state_scope_key_uq" ON "hindsight_os"."plugin_state" USING btree ("plugin_id",coalesce("company_id", '00000000-0000-0000-0000-000000000000'),"key");--> statement-breakpoint
CREATE INDEX "plugin_webhook_deliveries_idx" ON "hindsight_os"."plugin_webhook_deliveries" USING btree ("plugin_id","endpoint_key","created_at");--> statement-breakpoint
CREATE INDEX "plugins_status_idx" ON "hindsight_os"."plugins" USING btree ("status");