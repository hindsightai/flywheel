ALTER TABLE "hindsight_os"."package_account_bindings" ADD COLUMN "revision_id" uuid;
--> statement-breakpoint
UPDATE "hindsight_os"."package_account_bindings" b SET revision_id = i.active_revision_id
FROM "hindsight_os"."package_installations" i WHERE i.id = b.installation_id;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_account_bindings" ALTER COLUMN revision_id SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_account_bindings" DROP CONSTRAINT "package_account_bindings_installation_id_slot_target_id_pk";
--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_account_bindings" ADD CONSTRAINT "package_account_bindings_revision_id_slot_target_id_pk" PRIMARY KEY("revision_id","slot","target_id");
--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_account_bindings" ADD CONSTRAINT "package_account_bindings_revision_id_package_installation_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "hindsight_os"."package_installation_revisions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
INSERT INTO "hindsight_os"."package_account_bindings" (revision_id,installation_id,slot,target_id,connection_id,scopes,max_cost_cents)
SELECT r.id,b.installation_id,b.slot,b.target_id,b.connection_id,b.scopes,b.max_cost_cents
FROM "hindsight_os"."package_account_bindings" b JOIN "hindsight_os"."package_installation_revisions" r ON r.installation_id=b.installation_id
WHERE r.id<>b.revision_id AND EXISTS (
  SELECT 1 FROM jsonb_array_elements(r.definition->'bindings') req
  WHERE req->>'slot'=b.slot AND r.targets->>(req->>'component')=b.target_id
) ON CONFLICT DO NOTHING;
