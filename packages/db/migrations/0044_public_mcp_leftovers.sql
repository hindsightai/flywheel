CREATE TABLE "hindsight_os"."public_mcp_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subscription_id" uuid NOT NULL,
	"event" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_status" integer,
	"delivered_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."public_mcp_device_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"device_code_hash" text NOT NULL,
	"user_code_hash" text NOT NULL,
	"requested_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"resource" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"grant_id" uuid,
	"consent_nonce_hash" text,
	"interval_seconds" integer DEFAULT 5 NOT NULL,
	"next_poll_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_device_requests_device_code_hash_unique" UNIQUE("device_code_hash"),
	CONSTRAINT "public_mcp_device_requests_user_code_hash_unique" UNIQUE("user_code_hash"),
	CONSTRAINT "public_mcp_device_status" CHECK ("hindsight_os"."public_mcp_device_requests"."status" in ('pending', 'approved', 'denied', 'consumed'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."public_mcp_file_tickets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"task_id" uuid,
	"asset_id" uuid,
	"content_type" text,
	"max_bytes" integer,
	"used_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_mcp_file_tickets_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "public_mcp_file_tickets_kind" CHECK ("hindsight_os"."public_mcp_file_tickets"."kind" in ('upload', 'download'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."public_mcp_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"request_id" uuid NOT NULL,
	"arguments_hash" text NOT NULL,
	"status" text DEFAULT 'reserved' NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "public_mcp_receipts_status" CHECK ("hindsight_os"."public_mcp_receipts"."status" in ('reserved', 'completed'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."public_mcp_subscriptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"task_id" uuid,
	"url" text NOT NULL,
	"cursor_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"stopped_at" timestamp with time zone,
	"stop_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_deliveries" ADD CONSTRAINT "public_mcp_deliveries_subscription_id_public_mcp_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "hindsight_os"."public_mcp_subscriptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_device_requests" ADD CONSTRAINT "public_mcp_device_requests_client_id_public_mcp_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "hindsight_os"."public_mcp_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_file_tickets" ADD CONSTRAINT "public_mcp_file_tickets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_file_tickets" ADD CONSTRAINT "public_mcp_file_tickets_grant_id_public_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "hindsight_os"."public_mcp_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_file_tickets" ADD CONSTRAINT "public_mcp_file_tickets_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_receipts" ADD CONSTRAINT "public_mcp_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_receipts" ADD CONSTRAINT "public_mcp_receipts_grant_id_public_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "hindsight_os"."public_mcp_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_subscriptions" ADD CONSTRAINT "public_mcp_subscriptions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_subscriptions" ADD CONSTRAINT "public_mcp_subscriptions_grant_id_public_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "hindsight_os"."public_mcp_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."public_mcp_subscriptions" ADD CONSTRAINT "public_mcp_subscriptions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "public_mcp_deliveries_due_idx" ON "hindsight_os"."public_mcp_deliveries" USING btree ("next_attempt_at","delivered_at","failed_at");--> statement-breakpoint
CREATE INDEX "public_mcp_device_expiry_idx" ON "hindsight_os"."public_mcp_device_requests" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "public_mcp_file_tickets_expiry_idx" ON "hindsight_os"."public_mcp_file_tickets" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "public_mcp_receipts_request_uq" ON "hindsight_os"."public_mcp_receipts" USING btree ("grant_id","operation","request_id");--> statement-breakpoint
CREATE INDEX "public_mcp_subscriptions_company_idx" ON "hindsight_os"."public_mcp_subscriptions" USING btree ("company_id","stopped_at");--> statement-breakpoint
CREATE INDEX "public_mcp_subscriptions_grant_idx" ON "hindsight_os"."public_mcp_subscriptions" USING btree ("grant_id");