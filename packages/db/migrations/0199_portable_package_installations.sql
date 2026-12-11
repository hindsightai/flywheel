CREATE TABLE "hindsight_os"."package_apply_receipts" (
	"company_id" uuid NOT NULL,
	"request_key" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"input_digest" text NOT NULL,
	"result" jsonb NOT NULL,
	CONSTRAINT "package_apply_receipts_company_id_request_key_pk" PRIMARY KEY("company_id","request_key")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."package_installation_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"installation_id" uuid NOT NULL,
	"release_id" uuid NOT NULL,
	"base_revision_id" uuid,
	"selection" jsonb NOT NULL,
	"targets" jsonb NOT NULL,
	"definition" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."package_installations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"active_revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "package_installations_business_function_id_unique" UNIQUE("business_function_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."package_provisioning_intents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"revision_id" uuid NOT NULL,
	"target_id" text NOT NULL,
	"artifact_id" text NOT NULL,
	"lock_digest" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."package_releases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"package_id" text NOT NULL,
	"version" text NOT NULL,
	"digest" text NOT NULL,
	"release" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_apply_receipts" ADD CONSTRAINT "package_apply_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_installation_revisions" ADD CONSTRAINT "package_installation_revisions_installation_id_package_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "hindsight_os"."package_installations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_installation_revisions" ADD CONSTRAINT "package_installation_revisions_release_id_package_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "hindsight_os"."package_releases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_installation_revisions" ADD CONSTRAINT "package_installation_revisions_base_revision_id_package_installation_revisions_id_fk" FOREIGN KEY ("base_revision_id") REFERENCES "hindsight_os"."package_installation_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_installations" ADD CONSTRAINT "package_installations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_installations" ADD CONSTRAINT "package_installations_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_installations" ADD CONSTRAINT "package_installations_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_provisioning_intents" ADD CONSTRAINT "package_provisioning_intents_revision_id_package_installation_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "hindsight_os"."package_installation_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "package_provision_intent_uq" ON "hindsight_os"."package_provisioning_intents" USING btree ("revision_id","target_id","artifact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "package_release_identity_uq" ON "hindsight_os"."package_releases" USING btree ("package_id","version");