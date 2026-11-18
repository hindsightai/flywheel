-- The keys of the catalog roles that the install granted code access. Null for a function made before the grant.
ALTER TABLE "hindsight_os"."business_functions" ADD COLUMN "code_access_roles" text[];
