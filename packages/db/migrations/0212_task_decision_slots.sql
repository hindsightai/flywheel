CREATE TABLE "hindsight_os"."request_decision_deliveries" (
	"company_id" uuid NOT NULL,
	"delivery_key" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"interaction_id" uuid NOT NULL,
	"attempt_id" uuid,
	"fingerprint" text NOT NULL,
	"cover_edit" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_decision_deliveries_company_id_delivery_key_pk" PRIMARY KEY("company_id","delivery_key")
);

--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_decision_deliveries" ADD CONSTRAINT "request_decision_deliveries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hindsight_os"."request_decision_deliveries" ADD CONSTRAINT "request_delivery_thread_fk" FOREIGN KEY ("company_id","thread_id") REFERENCES "hindsight_os"."request_threads"("company_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- An agent-authored ad hoc decision belongs to one task slot. Retain independently
-- addressable legacy conversations when their source gives no unique answer.
WITH candidates AS (
  SELECT DISTINCT t.company_id, t.id AS thread_id,
    concat(t.source_task_id, ':', t.team_id, ':', t.recipient_user_id, ':', i.payload->>'checkpoint', ':',
      i.payload #>> '{reviewScope,artifactId}', ':', i.payload->>'independentPurpose', ':', coalesce(i.payload->>'decisionScope', 'direction')) AS slot
  FROM hindsight_os.request_threads t
  JOIN hindsight_os.task_interactions i ON i.company_id = t.company_id AND i.task_id = t.source_task_id
    AND i.kind = 'approve' AND i.requested_by_agent_id = t.owner_agent_id
  JOIN hindsight_os.request_thread_sources s ON s.company_id = t.company_id AND s.thread_id = t.id
    AND s.source_kind = 'interaction' AND s.source_id = i.id::text
  WHERE i.payload->'effect' IS NULL AND i.payload->'ruleId' IS NULL
    AND EXISTS (SELECT 1 FROM hindsight_os.request_thread_messages m WHERE m.thread_id = t.id AND m.sender->>'kind' = 'agent')
), unambiguous AS (
  SELECT company_id, slot, min(thread_id::text)::uuid AS thread_id
  FROM candidates GROUP BY company_id, slot HAVING count(*) = 1
)
INSERT INTO hindsight_os.request_thread_sources (company_id, thread_id, source_kind, source_id)
SELECT company_id, thread_id, 'task_decision', slot FROM unambiguous
ON CONFLICT DO NOTHING;
