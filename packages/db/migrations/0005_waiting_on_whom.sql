ALTER TABLE "hindsight_os"."cases" ADD COLUMN "waiting_on" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD COLUMN "waiting_since" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "cases_company_waiting_idx" ON "hindsight_os"."cases" USING btree ("company_id","waiting_since");--> statement-breakpoint
ALTER TABLE "hindsight_os"."cases" ADD CONSTRAINT "cases_waiting_shape" CHECK (("hindsight_os"."cases"."waiting_on" is null) = ("hindsight_os"."cases"."waiting_since" is null));