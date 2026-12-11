CREATE TABLE "hindsight_os"."package_revision_account_bindings" (
	"installation_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"target_id" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"scopes" jsonb NOT NULL,
	"max_cost_cents" integer,
	CONSTRAINT "package_revision_account_bindings_revision_id_slot_target_id_pk" PRIMARY KEY("revision_id","slot","target_id"),
	CONSTRAINT "package_revision_binding_spend_positive" CHECK ("hindsight_os"."package_revision_account_bindings"."max_cost_cents" is null or "hindsight_os"."package_revision_account_bindings"."max_cost_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_revision_account_bindings" ADD CONSTRAINT "package_revision_account_bindings_installation_id_package_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "hindsight_os"."package_installations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_revision_account_bindings" ADD CONSTRAINT "package_revision_account_bindings_revision_id_package_installation_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "hindsight_os"."package_installation_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_revision_account_bindings" ADD CONSTRAINT "package_revision_account_bindings_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
INSERT INTO hindsight_os.package_revision_account_bindings
  (installation_id, revision_id, slot, target_id, connection_id, scopes, max_cost_cents)
SELECT b.installation_id, r.id, b.slot, b.target_id, b.connection_id, b.scopes, b.max_cost_cents
FROM hindsight_os.package_account_bindings b
JOIN hindsight_os.package_installations i ON i.id = b.installation_id
JOIN hindsight_os.package_installation_revisions r ON r.installation_id = i.id
WHERE r.id = i.active_revision_id OR EXISTS (
  SELECT 1 FROM jsonb_array_elements(r.definition->'bindings') requirement
  WHERE requirement->>'slot' = b.slot AND r.targets->>(requirement->>'component') = b.target_id
)
ON CONFLICT DO NOTHING;
