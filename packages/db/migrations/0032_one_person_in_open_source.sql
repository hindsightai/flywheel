ALTER TABLE "hindsight_os"."board_api_keys" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cli_auth_challenges" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."company_members" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."instance_user_roles" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."invites" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."join_requests" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."principal_permission_grants" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."resource_memberships" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."sessions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."user_credentials" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hindsight_os"."verifications" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "hindsight_os"."board_api_keys" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."cli_auth_challenges" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."company_members" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."instance_user_roles" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."invites" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."join_requests" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."principal_permission_grants" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."resource_memberships" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."sessions" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."user_credentials" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."verifications" CASCADE;--> statement-breakpoint
ALTER TABLE "hindsight_os"."users" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."users" ADD CONSTRAINT "users_external_id_unique" UNIQUE("external_id");--> statement-breakpoint
DROP TYPE "hindsight_os"."cli_auth_status";--> statement-breakpoint
DROP TYPE "hindsight_os"."instance_role";--> statement-breakpoint
DROP TYPE "hindsight_os"."invite_type";--> statement-breakpoint
DROP TYPE "hindsight_os"."join_request_kind";--> statement-breakpoint
DROP TYPE "hindsight_os"."join_request_status";--> statement-breakpoint
DROP TYPE "hindsight_os"."member_role";--> statement-breakpoint
DROP TYPE "hindsight_os"."resource_kind";--> statement-breakpoint
DROP TYPE "hindsight_os"."verification_purpose";