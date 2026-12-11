CREATE TABLE "hindsight_os"."package_account_bindings" (
	"installation_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"target_id" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"scopes" jsonb NOT NULL,
	"max_cost_cents" integer,
	CONSTRAINT "package_account_bindings_installation_id_slot_target_id_pk" PRIMARY KEY("installation_id","slot","target_id"),
	CONSTRAINT "package_binding_spend_positive" CHECK ("hindsight_os"."package_account_bindings"."max_cost_cents" is null or "hindsight_os"."package_account_bindings"."max_cost_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_account_bindings" ADD CONSTRAINT "package_account_bindings_installation_id_package_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "hindsight_os"."package_installations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."package_account_bindings" ADD CONSTRAINT "package_account_bindings_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE cascade ON UPDATE no action;