CREATE TYPE "hindsight_os"."status_card_state" AS ENUM('active', 'paused', 'error');--> statement-breakpoint
CREATE TYPE "hindsight_os"."summary_scope_kind" AS ENUM('company', 'project', 'goal', 'agent');--> statement-breakpoint
CREATE TABLE "hindsight_os"."status_card_updates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"task_id" uuid,
	"task_identifier" text,
	"change_kind" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_card_updates_kind" CHECK ("hindsight_os"."status_card_updates"."change_kind" in ('joined', 'left', 'changed'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."status_cards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"title" text NOT NULL,
	"interest_prompt" text DEFAULT '' NOT NULL,
	"query" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state" "hindsight_os"."status_card_state" DEFAULT 'active' NOT NULL,
	"fingerprint" jsonb,
	"fingerprint_at" timestamp with time zone,
	"summary" text,
	"summary_at" timestamp with time zone,
	"created_by_kind" "hindsight_os"."actor_kind",
	"created_by_id" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_cards_created_by_pair" CHECK (("hindsight_os"."status_cards"."created_by_kind" IS NULL) = ("hindsight_os"."status_cards"."created_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."summary_slot_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slot_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."summary_slots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"scope_kind" "hindsight_os"."summary_scope_kind" NOT NULL,
	"scope_id" uuid,
	"slot_key" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"generated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."status_card_updates" ADD CONSTRAINT "status_card_updates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."status_card_updates" ADD CONSTRAINT "status_card_updates_card_id_status_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "hindsight_os"."status_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."status_card_updates" ADD CONSTRAINT "status_card_updates_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."status_cards" ADD CONSTRAINT "status_cards_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."summary_slot_revisions" ADD CONSTRAINT "summary_slot_revisions_slot_id_summary_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "hindsight_os"."summary_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."summary_slots" ADD CONSTRAINT "summary_slots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "status_card_updates_card_idx" ON "hindsight_os"."status_card_updates" USING btree ("card_id","created_at");--> statement-breakpoint
CREATE INDEX "status_cards_company_archived_idx" ON "hindsight_os"."status_cards" USING btree ("company_id","archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "summary_slot_revisions_slot_revision_uq" ON "hindsight_os"."summary_slot_revisions" USING btree ("slot_id","revision");--> statement-breakpoint
CREATE INDEX "summary_slot_revisions_slot_idx" ON "hindsight_os"."summary_slot_revisions" USING btree ("slot_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "summary_slots_scope_uq" ON "hindsight_os"."summary_slots" USING btree ("company_id","scope_kind",coalesce("scope_id", '00000000-0000-0000-0000-000000000000'::uuid),"slot_key");