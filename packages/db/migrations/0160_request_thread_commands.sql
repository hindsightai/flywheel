CREATE TABLE "hindsight_os"."request_thread_commands" (
	"company_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"delivery_key" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"input" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"wake_id" uuid,
	"wake_attempts" integer DEFAULT 0 NOT NULL,
	"next_wake_at" timestamp with time zone,
	CONSTRAINT "request_thread_commands_company_id_delivery_key_pk" PRIMARY KEY("company_id","delivery_key")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_attempts" ADD COLUMN "source_kind" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_attempts" ADD COLUMN "source_id" text;--> statement-breakpoint
UPDATE "hindsight_os"."request_thread_attempts" AS attempt
SET "source_kind" = source."source_kind", "source_id" = source."source_id"
FROM (
	SELECT "thread_id", min("source_kind") AS "source_kind", min("source_id") AS "source_id"
	FROM "hindsight_os"."request_thread_sources"
	GROUP BY "thread_id"
	HAVING count(*) = 1
) AS source
WHERE attempt."thread_id" = source."thread_id";--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_commands" ADD CONSTRAINT "request_thread_commands_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_commands" ADD CONSTRAINT "request_command_thread_fk" FOREIGN KEY ("company_id","thread_id") REFERENCES "hindsight_os"."request_threads"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "request_command_wake_due_idx" ON "hindsight_os"."request_thread_commands" USING btree ("next_wake_at") WHERE "hindsight_os"."request_thread_commands"."next_wake_at" is not null;--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_thread_attempts" ADD CONSTRAINT "request_attempt_source_pair" CHECK (("hindsight_os"."request_thread_attempts"."source_kind" is null) = ("hindsight_os"."request_thread_attempts"."source_id" is null));