CREATE TABLE "hindsight_os"."request_thread_attachments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"message_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	CONSTRAINT "request_attachment_message_asset_uq" UNIQUE("message_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."request_thread_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"thread_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"actions" jsonb NOT NULL,
	"outcome" text,
	"closed_at" timestamp with time zone,
	"source_kind" text,
	"source_id" text,
	CONSTRAINT "request_attempt_source_pair" CHECK (("hindsight_os"."request_thread_attempts"."source_kind" is null) = ("hindsight_os"."request_thread_attempts"."source_id" is null)),
	CONSTRAINT "request_thread_attempts_message_id_unique" UNIQUE("message_id"),
	CONSTRAINT "request_attempt_status" CHECK ("hindsight_os"."request_thread_attempts"."status" in ('open', 'answered', 'accepted', 'refused', 'superseded', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."request_thread_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"sequence" bigint GENERATED ALWAYS AS IDENTITY (sequence name "hindsight_os"."request_thread_messages_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"sender" jsonb NOT NULL,
	"body" text NOT NULL,
	"delivery_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_message_company_delivery_uq" UNIQUE("company_id","delivery_key"),
	CONSTRAINT "request_message_thread_sequence_uq" UNIQUE("thread_id","sequence"),
	CONSTRAINT "request_message_thread_id_uq" UNIQUE("thread_id","id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."request_thread_readers" (
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"sequence" bigint NOT NULL,
	CONSTRAINT "request_thread_readers_thread_id_user_id_pk" PRIMARY KEY("thread_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."request_thread_sources" (
	"company_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"source_kind" text NOT NULL,
	"source_id" text NOT NULL,
	CONSTRAINT "request_thread_sources_company_id_source_kind_source_id_pk" PRIMARY KEY("company_id","source_kind","source_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."request_threads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid,
	"owner_agent_id" uuid,
	"recipient_user_id" uuid,
	"subject" text NOT NULL,
	"source_task_id" uuid,
	"read_capability" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_threads_company_id_uq" UNIQUE("company_id","id")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."assets" ADD COLUMN "request_thread_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_attachments" ADD CONSTRAINT "request_thread_attachments_message_id_request_thread_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "hindsight_os"."request_thread_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_attachments" ADD CONSTRAINT "request_thread_attachments_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "hindsight_os"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_attempts" ADD CONSTRAINT "request_attempt_message_fk" FOREIGN KEY ("thread_id","message_id") REFERENCES "hindsight_os"."request_thread_messages"("thread_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_messages" ADD CONSTRAINT "request_thread_messages_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_messages" ADD CONSTRAINT "request_message_thread_fk" FOREIGN KEY ("company_id","thread_id") REFERENCES "hindsight_os"."request_threads"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_readers" ADD CONSTRAINT "request_thread_readers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_readers" ADD CONSTRAINT "request_reader_message_fk" FOREIGN KEY ("thread_id","sequence") REFERENCES "hindsight_os"."request_thread_messages"("thread_id","sequence") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_sources" ADD CONSTRAINT "request_thread_sources_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_sources" ADD CONSTRAINT "request_source_thread_fk" FOREIGN KEY ("company_id","thread_id") REFERENCES "hindsight_os"."request_threads"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_threads" ADD CONSTRAINT "request_threads_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_threads" ADD CONSTRAINT "request_threads_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_threads" ADD CONSTRAINT "request_threads_owner_agent_id_agents_id_fk" FOREIGN KEY ("owner_agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_threads" ADD CONSTRAINT "request_threads_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_threads" ADD CONSTRAINT "request_threads_source_task_id_tasks_id_fk" FOREIGN KEY ("source_task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "request_attempt_open_uq" ON "hindsight_os"."request_thread_attempts" USING btree ("thread_id") WHERE "hindsight_os"."request_thread_attempts"."status" = 'open';--> statement-breakpoint
CREATE INDEX "request_source_thread_idx" ON "hindsight_os"."request_thread_sources" USING btree ("thread_id");