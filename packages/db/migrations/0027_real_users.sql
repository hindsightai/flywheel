CREATE TYPE "hindsight_os"."cli_auth_status" AS ENUM('pending', 'approved', 'cancelled', 'expired', 'collected');--> statement-breakpoint
CREATE TYPE "hindsight_os"."instance_role" AS ENUM('instance_admin');--> statement-breakpoint
CREATE TYPE "hindsight_os"."invite_type" AS ENUM('company_join', 'bootstrap_ceo');--> statement-breakpoint
CREATE TYPE "hindsight_os"."join_request_kind" AS ENUM('human', 'agent', 'both');--> statement-breakpoint
CREATE TYPE "hindsight_os"."join_request_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "hindsight_os"."verification_purpose" AS ENUM('email', 'password_reset');--> statement-breakpoint
ALTER TYPE "hindsight_os"."member_role" ADD VALUE 'operator' BEFORE 'member';--> statement-breakpoint
ALTER TYPE "hindsight_os"."member_role" ADD VALUE 'viewer' BEFORE 'member';--> statement-breakpoint
CREATE TABLE "hindsight_os"."board_api_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"company_id" uuid,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"last_four" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."cli_auth_challenges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"device_code_hash" text NOT NULL,
	"user_code" text NOT NULL,
	"status" "hindsight_os"."cli_auth_status" DEFAULT 'pending' NOT NULL,
	"user_id" uuid,
	"label" text DEFAULT '' NOT NULL,
	"token_hash" text,
	"collected_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cli_auth_challenges_device_code_hash_unique" UNIQUE("device_code_hash"),
	CONSTRAINT "cli_auth_challenges_user_code_unique" UNIQUE("user_code")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."instance_user_roles" (
	"user_id" uuid NOT NULL,
	"role" "hindsight_os"."instance_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"granted_by_user_id" uuid,
	CONSTRAINT "instance_user_roles_user_id_role_pk" PRIMARY KEY("user_id","role")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."invites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid,
	"type" "hindsight_os"."invite_type" NOT NULL,
	"email" text,
	"role" "hindsight_os"."member_role" DEFAULT 'member' NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "invites_company_required" CHECK ("hindsight_os"."invites"."type" = 'bootstrap_ceo' or "hindsight_os"."invites"."company_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."join_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "hindsight_os"."join_request_kind" NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"status" "hindsight_os"."join_request_status" DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "join_requests_one_open" UNIQUE("company_id","requested_by_user_id","status")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."principal_permission_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"capability" text NOT NULL,
	"granted_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "principal_grants_uq" UNIQUE("company_id","user_id","capability")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"user_agent" text,
	"created_ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."user_company_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"last_company_id" uuid,
	"preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."user_credentials" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"password_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."user_sidebar_preferences" (
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_sidebar_preferences_user_id_company_id_pk" PRIMARY KEY("user_id","company_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."verifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"purpose" "hindsight_os"."verification_purpose" NOT NULL,
	"identifier" text NOT NULL,
	"value_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verifications_value_hash_unique" UNIQUE("value_hash")
);
--> statement-breakpoint
-- `slug` is required and unique, and the database already holds the seeded local operator, so it cannot simply
-- be added NOT NULL: three statements rather than one. The backfill slugifies the display name, collapses runs
-- of punctuation, trims the hyphens that leaves at the ends, and falls back to a short id fragment when that
-- produces nothing (a display name of "???" is not a handle). `row_number()` disambiguates a collision by
-- suffix rather than by failing, because this runs unattended on somebody's existing instance.
ALTER TABLE "hindsight_os"."users" ADD COLUMN "slug" text;--> statement-breakpoint
UPDATE "hindsight_os"."users" AS u SET "slug" = s.candidate || (CASE WHEN s.n = 1 THEN '' ELSE '-' || s.n::text END)
FROM (
  SELECT "id",
         COALESCE(NULLIF(trim(both '-' from regexp_replace(lower("display_name"), '[^a-z0-9]+', '-', 'g')), ''), 'u-' || left("id"::text, 8)) AS candidate,
         row_number() OVER (
           PARTITION BY COALESCE(NULLIF(trim(both '-' from regexp_replace(lower("display_name"), '[^a-z0-9]+', '-', 'g')), ''), 'u-' || left("id"::text, 8))
           ORDER BY "created_at", "id"
         ) AS n
  FROM "hindsight_os"."users"
) AS s
WHERE u."id" = s."id";--> statement-breakpoint
ALTER TABLE "hindsight_os"."users" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."users" ADD COLUMN "title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."users" ADD COLUMN "bio" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."users" ADD COLUMN "timezone" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."users" ADD COLUMN "last_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."users" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hindsight_os"."board_api_keys" ADD CONSTRAINT "board_api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."board_api_keys" ADD CONSTRAINT "board_api_keys_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cli_auth_challenges" ADD CONSTRAINT "cli_auth_challenges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."instance_user_roles" ADD CONSTRAINT "instance_user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."instance_user_roles" ADD CONSTRAINT "instance_user_roles_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."invites" ADD CONSTRAINT "invites_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."invites" ADD CONSTRAINT "invites_accepted_by_user_id_users_id_fk" FOREIGN KEY ("accepted_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."invites" ADD CONSTRAINT "invites_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."join_requests" ADD CONSTRAINT "join_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."join_requests" ADD CONSTRAINT "join_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."join_requests" ADD CONSTRAINT "join_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."principal_permission_grants" ADD CONSTRAINT "principal_permission_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."principal_permission_grants" ADD CONSTRAINT "principal_permission_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."principal_permission_grants" ADD CONSTRAINT "principal_permission_grants_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."user_company_preferences" ADD CONSTRAINT "user_company_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."user_company_preferences" ADD CONSTRAINT "user_company_preferences_last_company_id_companies_id_fk" FOREIGN KEY ("last_company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."user_credentials" ADD CONSTRAINT "user_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."user_sidebar_preferences" ADD CONSTRAINT "user_sidebar_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."user_sidebar_preferences" ADD CONSTRAINT "user_sidebar_preferences_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_api_keys_user_idx" ON "hindsight_os"."board_api_keys" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "cli_auth_challenges_expiry_idx" ON "hindsight_os"."cli_auth_challenges" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "invites_company_idx" ON "hindsight_os"."invites" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "join_requests_company_status_idx" ON "hindsight_os"."join_requests" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "principal_grants_user_idx" ON "hindsight_os"."principal_permission_grants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "hindsight_os"."sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expiry_idx" ON "hindsight_os"."sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "verifications_identifier_idx" ON "hindsight_os"."verifications" USING btree ("purpose","identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "hindsight_os"."users" USING btree (lower("email")) WHERE "hindsight_os"."users"."email" is not null;--> statement-breakpoint
ALTER TABLE "hindsight_os"."users" ADD CONSTRAINT "users_slug_unique" UNIQUE("slug");