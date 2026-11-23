-- How memory drives improvement, Task G1: the log of the tag sets the memory service reads and writes, and the
-- weekly count of the writes that nothing reads. New tables only. Nothing fills them from old data.
CREATE TABLE "hindsight_os"."memory_audits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	"ran_at" timestamp with time zone,
	"result" jsonb,
	"refresh_on_since" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."memory_tag_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"signature" text NOT NULL,
	"day" date NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "memory_tag_log_direction_check" CHECK ("hindsight_os"."memory_tag_log"."direction" in ('read', 'write'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_audits" ADD CONSTRAINT "memory_audits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_tag_log" ADD CONSTRAINT "memory_tag_log_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."memory_tag_log" ADD CONSTRAINT "memory_tag_log_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "hindsight_os"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "memory_audits_company_uq" ON "hindsight_os"."memory_audits" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "memory_tag_log_uq" ON "hindsight_os"."memory_tag_log" USING btree ("company_id","team_id","direction","signature","day");--> statement-breakpoint
CREATE INDEX "memory_tag_log_day_idx" ON "hindsight_os"."memory_tag_log" USING btree ("company_id","day");