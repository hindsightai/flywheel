CREATE TABLE "hindsight_os"."run_worker_leases" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"owner" uuid NOT NULL,
	"generation" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"agent_key_id" uuid
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."run_worker_leases" ADD CONSTRAINT "run_worker_leases_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "hindsight_os"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."run_worker_leases" ADD CONSTRAINT "run_worker_leases_agent_key_id_agent_api_keys_id_fk" FOREIGN KEY ("agent_key_id") REFERENCES "hindsight_os"."agent_api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_worker_leases_expiry_idx" ON "hindsight_os"."run_worker_leases" USING btree ("expires_at");