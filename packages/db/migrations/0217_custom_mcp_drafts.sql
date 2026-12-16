CREATE TABLE "flywheel"."custom_mcp_drafts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"payload" text NOT NULL,
	"state_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "custom_mcp_drafts_state_hash_unique" UNIQUE("state_hash")
);
--> statement-breakpoint
ALTER TABLE "flywheel"."custom_mcp_drafts" ADD CONSTRAINT "custom_mcp_drafts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."custom_mcp_drafts" ADD CONSTRAINT "custom_mcp_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "flywheel"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "custom_mcp_drafts_expiry_idx" ON "flywheel"."custom_mcp_drafts" USING btree ("expires_at");