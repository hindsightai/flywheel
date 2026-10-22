CREATE TYPE "hindsight_os"."decision_status" AS ENUM('open', 'decided', 'dismissed', 'cancelled');--> statement-breakpoint
CREATE TYPE "hindsight_os"."decision_urgency" AS ENUM('whenever', 'soon', 'now');--> statement-breakpoint
CREATE TABLE "hindsight_os"."decision_queue_items" (
	"queue_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_queue_items_queue_id_decision_id_pk" PRIMARY KEY("queue_id","decision_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."decision_queues" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"seed_rule" jsonb,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."decision_training_examples" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"decision_id" uuid,
	"question" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"chosen_label" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."decision_triage" (
	"decision_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"snoozed_until" timestamp with time zone,
	"note" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_triage_decision_id_user_id_pk" PRIMARY KEY("decision_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"title" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" "hindsight_os"."decision_status" DEFAULT 'open' NOT NULL,
	"urgency" "hindsight_os"."decision_urgency" DEFAULT 'soon' NOT NULL,
	"task_id" uuid,
	"raised_by_kind" "hindsight_os"."actor_kind",
	"raised_by_id" uuid,
	"chosen_option_id" text,
	"reason" text,
	"decided_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decisions_raised_by_pair" CHECK (("hindsight_os"."decisions"."raised_by_kind" IS NULL) = ("hindsight_os"."decisions"."raised_by_id" IS NULL)),
	CONSTRAINT "decisions_decided_has_answer" CHECK (("hindsight_os"."decisions"."status" = 'decided') = ("hindsight_os"."decisions"."decided_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_queue_items" ADD CONSTRAINT "decision_queue_items_queue_id_decision_queues_id_fk" FOREIGN KEY ("queue_id") REFERENCES "hindsight_os"."decision_queues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_queue_items" ADD CONSTRAINT "decision_queue_items_decision_id_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "hindsight_os"."decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_queues" ADD CONSTRAINT "decision_queues_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_training_examples" ADD CONSTRAINT "decision_training_examples_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_training_examples" ADD CONSTRAINT "decision_training_examples_decision_id_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "hindsight_os"."decisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_triage" ADD CONSTRAINT "decision_triage_decision_id_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "hindsight_os"."decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decision_triage" ADD CONSTRAINT "decision_triage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decisions" ADD CONSTRAINT "decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decisions" ADD CONSTRAINT "decisions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."decisions" ADD CONSTRAINT "decisions_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "decision_queue_items_decision_idx" ON "hindsight_os"."decision_queue_items" USING btree ("decision_id");--> statement-breakpoint
CREATE UNIQUE INDEX "decision_queues_company_key_uq" ON "hindsight_os"."decision_queues" USING btree ("company_id","key");--> statement-breakpoint
CREATE INDEX "decision_queues_company_position_idx" ON "hindsight_os"."decision_queues" USING btree ("company_id","position");--> statement-breakpoint
CREATE INDEX "decision_training_company_idx" ON "hindsight_os"."decision_training_examples" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "decisions_company_status_idx" ON "hindsight_os"."decisions" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "decisions_company_archived_idx" ON "hindsight_os"."decisions" USING btree ("company_id","archived_at");