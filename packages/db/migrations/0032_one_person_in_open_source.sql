ALTER TABLE "flywheel"."board_api_keys" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."cli_auth_challenges" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."company_members" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."instance_user_roles" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."invites" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."join_requests" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."principal_permission_grants" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."resource_memberships" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."sessions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."user_credentials" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "flywheel"."verifications" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "flywheel"."board_api_keys" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."cli_auth_challenges" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."company_members" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."instance_user_roles" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."invites" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."join_requests" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."principal_permission_grants" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."resource_memberships" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."sessions" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."user_credentials" CASCADE;--> statement-breakpoint
DROP TABLE "flywheel"."verifications" CASCADE;--> statement-breakpoint
ALTER TABLE "flywheel"."users" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "flywheel"."users" ADD CONSTRAINT "users_external_id_unique" UNIQUE("external_id");--> statement-breakpoint
DROP TYPE "flywheel"."cli_auth_status";--> statement-breakpoint
DROP TYPE "flywheel"."instance_role";--> statement-breakpoint
DROP TYPE "flywheel"."invite_type";--> statement-breakpoint
DROP TYPE "flywheel"."join_request_kind";--> statement-breakpoint
DROP TYPE "flywheel"."join_request_status";--> statement-breakpoint
DROP TYPE "flywheel"."member_role";--> statement-breakpoint
DROP TYPE "flywheel"."resource_kind";--> statement-breakpoint
DROP TYPE "flywheel"."verification_purpose";