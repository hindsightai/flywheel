CREATE TYPE "hindsight_os"."backup_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TABLE "hindsight_os"."instance_database_backups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"size_bytes" bigint,
	"status" "hindsight_os"."backup_status" DEFAULT 'running' NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"started_by_user_id" uuid
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."instance_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"singleton_key" text DEFAULT 'default' NOT NULL,
	"general" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"experimental" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"default_environment_id" uuid,
	"draining_since" timestamp with time zone,
	"drain_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."instance_database_backups" ADD CONSTRAINT "instance_database_backups_started_by_user_id_users_id_fk" FOREIGN KEY ("started_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."instance_settings" ADD CONSTRAINT "instance_settings_default_environment_id_environments_id_fk" FOREIGN KEY ("default_environment_id") REFERENCES "hindsight_os"."environments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "instance_database_backups_started_idx" ON "hindsight_os"."instance_database_backups" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "instance_settings_singleton_uq" ON "hindsight_os"."instance_settings" USING btree ("singleton_key");