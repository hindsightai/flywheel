ALTER TABLE "flywheel"."cases" ADD COLUMN "waiting_on" text;--> statement-breakpoint
ALTER TABLE "flywheel"."cases" ADD COLUMN "waiting_since" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "cases_company_waiting_idx" ON "flywheel"."cases" USING btree ("company_id","waiting_since");--> statement-breakpoint
ALTER TABLE "flywheel"."cases" ADD CONSTRAINT "cases_waiting_shape" CHECK (("flywheel"."cases"."waiting_on" is null) = ("flywheel"."cases"."waiting_since" is null));