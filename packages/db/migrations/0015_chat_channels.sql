CREATE TABLE "hindsight_os"."chat_conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"external_conversation_id" text NOT NULL,
	"external_thread_id" text DEFAULT '' NOT NULL,
	"external_label" text DEFAULT '' NOT NULL,
	"provider_url" text,
	"is_direct_message" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"last_activity_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_conversations_state" CHECK ("hindsight_os"."chat_conversations"."state" in ('active', 'completed', 'unavailable'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."chat_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"conversation_id" uuid,
	"principal_id" uuid,
	"provider_event_id" text NOT NULL,
	"state" text DEFAULT 'received' NOT NULL,
	"outcome_code" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_deliveries_state" CHECK ("hindsight_os"."chat_deliveries"."state" in ('received', 'filtered', 'processed', 'failed')),
	CONSTRAINT "chat_deliveries_outcome_code" CHECK ("hindsight_os"."chat_deliveries"."outcome_code" is null or "hindsight_os"."chat_deliveries"."outcome_code" in ('delivered', 'at_mention_required', 'unlinked_person_refused', 'direct_messages_refused', 'group_chats_refused', 'endpoint_not_active', 'author_is_a_bot', 'unsupported_event'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."chat_endpoints" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"public_id" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"provider_account_id" text,
	"provider_account_label" text,
	"bot_external_id" text,
	"bot_display_name" text,
	"bot_token_secret_key" text NOT NULL,
	"signing_secret_key" text NOT NULL,
	"client_secret_key" text NOT NULL,
	"provider_client_id" text,
	"oauth_state" text,
	"capabilities" jsonb NOT NULL,
	"allow_direct_messages" boolean DEFAULT true NOT NULL,
	"require_at_mention" boolean DEFAULT true NOT NULL,
	"allow_group_chats" boolean DEFAULT false NOT NULL,
	"allow_unlinked_people" boolean DEFAULT false NOT NULL,
	"concurrency_policy" text DEFAULT 'queue' NOT NULL,
	"message_code" text DEFAULT 'install_pending' NOT NULL,
	"message_params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_event_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_endpoints_provider" CHECK ("hindsight_os"."chat_endpoints"."provider" in ('slack')),
	CONSTRAINT "chat_endpoints_status" CHECK ("hindsight_os"."chat_endpoints"."status" in ('draft', 'active', 'paused', 'attention', 'archived')),
	CONSTRAINT "chat_endpoints_concurrency" CHECK ("hindsight_os"."chat_endpoints"."concurrency_policy" in ('queue', 'drop')),
	CONSTRAINT "chat_endpoints_message_code" CHECK ("hindsight_os"."chat_endpoints"."message_code" in ('install_pending', 'listening', 'paused', 'token_rejected', 'last_event_failed', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."chat_external_principals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_account_id" text NOT NULL,
	"external_id" text NOT NULL,
	"kind" text DEFAULT 'user' NOT NULL,
	"display_name" text,
	"handle" text,
	"is_bot" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_external_principals_provider" CHECK ("hindsight_os"."chat_external_principals"."provider" in ('slack')),
	CONSTRAINT "chat_external_principals_kind" CHECK ("hindsight_os"."chat_external_principals"."kind" in ('user', 'bot', 'app'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."chat_identity_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"principal_id" uuid NOT NULL,
	"user_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"confirmed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_identity_links_status" CHECK ("hindsight_os"."chat_identity_links"."status" in ('pending', 'linked', 'revoked')),
	CONSTRAINT "chat_identity_links_linked_needs_user" CHECK ("hindsight_os"."chat_identity_links"."status" <> 'linked' or "hindsight_os"."chat_identity_links"."user_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."chat_message_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"delivery_id" uuid,
	"comment_id" uuid,
	"provider_message_id" text NOT NULL,
	"direction" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_message_links_direction" CHECK ("hindsight_os"."chat_message_links"."direction" in ('inbound', 'outbound'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_conversations" ADD CONSTRAINT "chat_conversations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_conversations" ADD CONSTRAINT "chat_conversations_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "hindsight_os"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_conversations" ADD CONSTRAINT "chat_conversations_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "hindsight_os"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_conversation_id_chat_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "hindsight_os"."chat_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_deliveries" ADD CONSTRAINT "chat_deliveries_principal_id_chat_external_principals_id_fk" FOREIGN KEY ("principal_id") REFERENCES "hindsight_os"."chat_external_principals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_connection_id_tool_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "hindsight_os"."tool_connections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hindsight_os"."agents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" ADD CONSTRAINT "chat_external_principals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_identity_links" ADD CONSTRAINT "chat_identity_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_identity_links" ADD CONSTRAINT "chat_identity_links_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "hindsight_os"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_identity_links" ADD CONSTRAINT "chat_identity_links_principal_id_chat_external_principals_id_fk" FOREIGN KEY ("principal_id") REFERENCES "hindsight_os"."chat_external_principals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_identity_links" ADD CONSTRAINT "chat_identity_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_message_links" ADD CONSTRAINT "chat_message_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_message_links" ADD CONSTRAINT "chat_message_links_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "hindsight_os"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_message_links" ADD CONSTRAINT "chat_message_links_conversation_id_chat_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "hindsight_os"."chat_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_message_links" ADD CONSTRAINT "chat_message_links_delivery_id_chat_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "hindsight_os"."chat_deliveries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_message_links" ADD CONSTRAINT "chat_message_links_comment_id_task_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "hindsight_os"."task_comments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_conversations_thread_uq" ON "hindsight_os"."chat_conversations" USING btree ("endpoint_id","external_conversation_id","external_thread_id");--> statement-breakpoint
CREATE INDEX "chat_conversations_company_task_idx" ON "hindsight_os"."chat_conversations" USING btree ("company_id","task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_deliveries_event_uq" ON "hindsight_os"."chat_deliveries" USING btree ("endpoint_id","provider_event_id");--> statement-breakpoint
CREATE INDEX "chat_deliveries_endpoint_received_idx" ON "hindsight_os"."chat_deliveries" USING btree ("endpoint_id","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_endpoints_public_id_uq" ON "hindsight_os"."chat_endpoints" USING btree ("public_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_endpoints_oauth_state_uq" ON "hindsight_os"."chat_endpoints" USING btree ("oauth_state");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_endpoints_connection_uq" ON "hindsight_os"."chat_endpoints" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_endpoints_live_bot_uq" ON "hindsight_os"."chat_endpoints" USING btree ("provider","provider_account_id","bot_external_id") WHERE status in ('active', 'paused', 'attention') and provider_account_id is not null and bot_external_id is not null;--> statement-breakpoint
CREATE INDEX "chat_endpoints_company_status_idx" ON "hindsight_os"."chat_endpoints" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "chat_endpoints_company_agent_idx" ON "hindsight_os"."chat_endpoints" USING btree ("company_id","agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_external_principals_external_uq" ON "hindsight_os"."chat_external_principals" USING btree ("company_id","provider","provider_account_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_identity_links_endpoint_principal_uq" ON "hindsight_os"."chat_identity_links" USING btree ("endpoint_id","principal_id");--> statement-breakpoint
CREATE INDEX "chat_identity_links_user_idx" ON "hindsight_os"."chat_identity_links" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_message_links_provider_message_uq" ON "hindsight_os"."chat_message_links" USING btree ("conversation_id","provider_message_id");--> statement-breakpoint
CREATE INDEX "chat_message_links_comment_idx" ON "hindsight_os"."chat_message_links" USING btree ("company_id","comment_id");