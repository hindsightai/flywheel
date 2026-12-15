CREATE TABLE "hindsight_os"."slack_inbox_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"mirror_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"sequence" bigint GENERATED ALWAYS AS IDENTITY (sequence name "hindsight_os"."slack_inbox_deliveries_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"state" text DEFAULT 'pending' NOT NULL,
	"slack_ts" text,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slack_inbox_message_uq" UNIQUE("mirror_id","message_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."slack_inbox_link_challenges" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"workspace_id" text NOT NULL,
	"member_id" text NOT NULL,
	"dm_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slack_inbox_link_challenges_company_id_user_id_pk" PRIMARY KEY("company_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."slack_inbox_mirrors" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"workspace_id" text NOT NULL,
	"member_id" text NOT NULL,
	"dm_id" text NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"generation" uuid NOT NULL,
	"source_kind" text NOT NULL,
	"source_id" uuid NOT NULL,
	"root_ts" text,
	CONSTRAINT "slack_inbox_source_uq" UNIQUE("generation","source_kind","source_id"),
	CONSTRAINT "slack_inbox_dm_thread_uq" UNIQUE("endpoint_id","dm_id","root_ts")
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."slack_inbox_preferences" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"workspace_id" text NOT NULL,
	"member_id" text NOT NULL,
	"dm_id" text NOT NULL,
	"generation" uuid NOT NULL,
	"enabled_at" timestamp with time zone NOT NULL,
	"enabled" boolean NOT NULL,
	"last_error" text,
	CONSTRAINT "slack_inbox_preferences_company_id_user_id_pk" PRIMARY KEY("company_id","user_id"),
	CONSTRAINT "slack_inbox_generation_uq" UNIQUE("generation")
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_deliveries" ADD CONSTRAINT "slack_inbox_deliveries_mirror_id_slack_inbox_mirrors_id_fk" FOREIGN KEY ("mirror_id") REFERENCES "hindsight_os"."slack_inbox_mirrors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_link_challenges" ADD CONSTRAINT "slack_inbox_link_challenges_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_link_challenges" ADD CONSTRAINT "slack_inbox_link_challenges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_link_challenges" ADD CONSTRAINT "slack_inbox_link_challenges_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "hindsight_os"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_mirrors" ADD CONSTRAINT "slack_inbox_mirrors_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_mirrors" ADD CONSTRAINT "slack_inbox_mirrors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_mirrors" ADD CONSTRAINT "slack_inbox_mirrors_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "hindsight_os"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_preferences" ADD CONSTRAINT "slack_inbox_preferences_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_preferences" ADD CONSTRAINT "slack_inbox_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "hindsight_os"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."slack_inbox_preferences" ADD CONSTRAINT "slack_inbox_preferences_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "hindsight_os"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "slack_inbox_ready_idx" ON "hindsight_os"."slack_inbox_deliveries" USING btree ("state","next_at");
--> statement-breakpoint
-- Feed the outbox from the transactions that make inbox records visible. A refresh/read receipt cannot enqueue.
CREATE FUNCTION hindsight_os.capture_slack_inbox_message() RETURNS trigger
LANGUAGE plpgsql SET search_path = hindsight_os, pg_catalog AS $$
DECLARE
  event_time timestamptz := NEW.created_at;
  recipient uuid;
  sender_user uuid;
  conversation uuid;
  kind text;
  destination slack_inbox_preferences%ROWTYPE;
  mirror uuid;
BEGIN
  -- The first opt-in can race a new message even when no preference row exists yet.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('slack-inbox-opt-in:' || NEW.company_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM slack_inbox_preferences WHERE company_id = NEW.company_id AND enabled) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'request_thread_messages' THEN
    event_time := coalesce(nullif(current_setting('hindsight_os.legacy_inbox_since', true), '')::timestamptz, event_time);
    SELECT r.recipient_user_id,
      CASE WHEN t.conversation_agent_id = r.owner_agent_id AND r.team_id IS NOT DISTINCT FROM a.team_id
            AND coalesce(t.conversation_user_id, s.user_id) = r.recipient_user_id THEN t.id END
      INTO recipient, conversation FROM request_threads r
      LEFT JOIN tasks t ON t.company_id = r.company_id AND t.id = r.source_task_id
      LEFT JOIN inbox_subjects s ON s.task_id = t.id
      LEFT JOIN agents a ON a.id = r.owner_agent_id AND a.company_id = r.company_id
      WHERE r.id = NEW.thread_id AND r.company_id = NEW.company_id;
    kind := CASE WHEN conversation IS NULL THEN 'thread' ELSE 'task' END;
    conversation := coalesce(conversation, NEW.thread_id);
    IF NEW.sender->>'kind' = 'user' THEN sender_user := (NEW.sender->>'id')::uuid; END IF;
  ELSE
    IF NEW.mail_kind = 'internal' OR NEW.source_trust->>'state' = 'quarantined' THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
      IF OLD.mail_kind IS DISTINCT FROM 'internal' AND OLD.source_trust->>'state' IS DISTINCT FROM 'quarantined' THEN RETURN NEW; END IF;
      event_time := clock_timestamp();
    END IF;
    SELECT coalesce(t.conversation_user_id, s.user_id) INTO recipient FROM tasks t
      LEFT JOIN inbox_subjects s ON s.task_id = t.id
      WHERE t.id = NEW.task_id AND t.company_id = NEW.company_id AND t.conversation_agent_id IS NOT NULL;
    IF recipient IS NULL THEN RETURN NEW; END IF;
    IF NEW.author_kind = 'user' THEN sender_user := NEW.author_id; END IF;
    conversation := NEW.task_id;
    kind := 'task';
  END IF;
  FOR destination IN SELECT * FROM slack_inbox_preferences WHERE company_id = NEW.company_id AND enabled
      AND enabled_at <= event_time AND (recipient IS NULL OR user_id = recipient)
      AND user_id IS DISTINCT FROM sender_user ORDER BY user_id LOOP
    -- Order concurrent producers without contending with a worker saving a Slack receipt.
    PERFORM pg_advisory_xact_lock(hashtextextended(destination.generation::text || kind || conversation::text, 0));
    INSERT INTO slack_inbox_mirrors(id, company_id, user_id, endpoint_id, workspace_id, member_id, dm_id, generation, source_kind, source_id)
      VALUES(gen_random_uuid(), destination.company_id, destination.user_id, destination.endpoint_id, destination.workspace_id,
        destination.member_id, destination.dm_id, destination.generation, kind, conversation)
      ON CONFLICT (generation, source_kind, source_id) DO NOTHING RETURNING id INTO mirror;
    IF mirror IS NULL THEN
      SELECT id INTO STRICT mirror FROM slack_inbox_mirrors
        WHERE generation = destination.generation AND source_kind = kind AND source_id = conversation;
    END IF;
    INSERT INTO slack_inbox_deliveries(id, mirror_id, message_id) VALUES(gen_random_uuid(), mirror, NEW.id)
      ON CONFLICT (mirror_id, message_id) DO NOTHING;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER slack_inbox_request AFTER INSERT ON hindsight_os.request_thread_messages
FOR EACH ROW EXECUTE FUNCTION hindsight_os.capture_slack_inbox_message();
--> statement-breakpoint
CREATE TRIGGER slack_inbox_mail AFTER INSERT OR UPDATE OF source_trust, mail_kind ON hindsight_os.task_comments
FOR EACH ROW EXECUTE FUNCTION hindsight_os.capture_slack_inbox_message();

--> statement-breakpoint
-- Authoring can replace a system placeholder and move the SAME decision onto its new message.
-- Preserve its Slack timestamp and idempotency key, including when Slack's acknowledgement was lost.
CREATE FUNCTION hindsight_os.replace_slack_inbox_prompt() RETURNS trigger
LANGUAGE plpgsql SET search_path = hindsight_os, pg_catalog AS $$
DECLARE
  previous slack_inbox_deliveries%ROWTYPE;
BEGIN
  FOR previous IN SELECT d.* FROM slack_inbox_deliveries d
      JOIN slack_inbox_mirrors m ON m.id = d.mirror_id
      JOIN slack_inbox_preferences p ON p.generation = m.generation AND p.enabled
      WHERE d.message_id = OLD.message_id AND d.state <> 'skipped'
      ORDER BY d.id FOR UPDATE OF d LOOP
    DELETE FROM slack_inbox_deliveries WHERE mirror_id = previous.mirror_id AND message_id = NEW.message_id;
    UPDATE slack_inbox_deliveries SET message_id = NEW.message_id,
      state = CASE WHEN slack_ts IS NULL THEN state ELSE 'updating' END,
      next_at = CASE WHEN state = 'sending' THEN next_at ELSE now() END
      WHERE id = previous.id;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER slack_inbox_replace_prompt AFTER UPDATE OF message_id ON hindsight_os.request_thread_attempts
FOR EACH ROW WHEN (OLD.message_id IS DISTINCT FROM NEW.message_id) EXECUTE FUNCTION hindsight_os.replace_slack_inbox_prompt();

--> statement-breakpoint
CREATE FUNCTION hindsight_os.serialize_slack_inbox_opt_in() RETURNS trigger
LANGUAGE plpgsql SET search_path = hindsight_os, pg_catalog AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('slack-inbox-opt-in:' || NEW.company_id::text, 0));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER slack_inbox_opt_in_boundary BEFORE INSERT OR UPDATE OF enabled, generation ON hindsight_os.slack_inbox_preferences
FOR EACH ROW EXECUTE FUNCTION hindsight_os.serialize_slack_inbox_opt_in();
