CREATE TABLE "flywheel"."harness_observations" (
	"id" text PRIMARY KEY NOT NULL,
	"runtime_id" text NOT NULL,
	"company_id" uuid,
	"agent_id" uuid,
	"kind" text NOT NULL,
	"installation" text DEFAULT 'default' NOT NULL,
	"operation" text NOT NULL,
	"scope" text NOT NULL,
	"version" text,
	"next_check" timestamp with time zone DEFAULT now() NOT NULL,
	"lease" uuid,
	"attempted_at" timestamp with time zone,
	"succeeded_at" timestamp with time zone,
	"result" jsonb,
	"failed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "harness_observations_owner" CHECK (("flywheel"."harness_observations"."operation" = 'release' AND "flywheel"."harness_observations"."company_id" IS NULL AND "flywheel"."harness_observations"."agent_id" IS NULL) OR ("flywheel"."harness_observations"."operation" = 'models' AND "flywheel"."harness_observations"."company_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "flywheel"."harness_runtimes" (
	"id" text PRIMARY KEY NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	"inventory" jsonb NOT NULL,
	"path_installations" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"revisions" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "flywheel"."harness_observations" ADD CONSTRAINT "harness_observations_runtime_id_harness_runtimes_id_fk" FOREIGN KEY ("runtime_id") REFERENCES "flywheel"."harness_runtimes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."harness_observations" ADD CONSTRAINT "harness_observations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."harness_observations" ADD CONSTRAINT "harness_observations_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "harness_observations_due" ON "flywheel"."harness_observations" USING btree ("runtime_id","next_check");