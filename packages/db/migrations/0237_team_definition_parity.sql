CREATE TYPE "flywheel"."measure_better" AS ENUM('higher', 'lower');--> statement-breakpoint
ALTER TABLE "flywheel"."measures" ADD COLUMN "better" "flywheel"."measure_better" DEFAULT 'higher' NOT NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."routines" ADD COLUMN "owner_role" text;--> statement-breakpoint
-- Frozen pre-package defaults. A pinned revision always wins, even an empty one.
CREATE TEMP TABLE parity_definitions ON COMMIT DROP AS
SELECT f.id, f.solution_key, i.sources, coalesce(v.definition->'solution', legacy) AS def
FROM flywheel.business_functions f
LEFT JOIN flywheel.package_installations i ON i.business_function_id=f.id
LEFT JOIN flywheel.package_installation_revisions v ON v.id=i.active_revision_id AND v.installation_id=i.id
LEFT JOIN jsonb_array_elements($legacy$[
{"key":"run-a-youtube-channel","reports":[{"key":"video-views","better":"higher"},{"key":"average-percentage-viewed","better":"higher"},{"key":"video-likes","better":"higher"},{"key":"video-comments","better":"higher"},{"key":"channel-daily-views","better":"higher"}],"routines":[{"name":"Results review","ownerRole":"producer","key":"results-review"},{"name":"Studio reading","ownerRole":"publisher","key":"studio-reading"}],"produces":[{"key":"short-video","fields":[{"name":"duration-seconds","choice":true,"identity":false},{"name":"hook","choice":true,"identity":false},{"name":"topic","choice":true,"identity":false},{"name":"thumbnail-style","choice":true,"identity":false},{"name":"narrator-voice","choice":true,"identity":false},{"name":"look","choice":true,"identity":false},{"name":"music","choice":true,"identity":false},{"name":"story-format","choice":true,"identity":false},{"name":"editor-model","choice":true,"identity":false}]}]},
{"key":"automate-seo-strategy","reports":[{"key":"clicks-from-search","better":"higher"},{"key":"non-brand-clicks-from-search","better":"higher"},{"key":"average-position-in-search","better":"lower"},{"key":"articles-published","better":"higher"}],"routines":[{"name":"Search Console reading","ownerRole":"editor","key":"search-console-reading"},{"name":"Results review","ownerRole":"editor","key":"results-review"}],"produces":[{"key":"article","fields":[{"name":"search-term","choice":false,"identity":true},{"name":"page-kind","choice":true,"identity":false}]}]},
{"key":"get-recommended-in-ai-tools","reports":[{"key":"questions-that-cite-us","better":"higher"},{"key":"source-pages-published","better":"higher"}],"routines":[{"name":"Citation check","ownerRole":"researcher","key":"citation-check"},{"name":"Citation reading","ownerRole":"ai-lead","key":"citation-reading"},{"name":"Weekly review","ownerRole":"ai-lead","key":"weekly-review"}],"produces":[]},
{"key":"publish-long-form-content","reports":[{"key":"long-form-pieces-published","better":"higher"},{"key":"visits-to-long-form-pages","better":"higher"}],"routines":[{"name":"Topic research","ownerRole":"content-lead","key":"topic-research"},{"name":"Google Analytics reading","ownerRole":"content-lead","key":"analytics-reading"},{"name":"Weekly review","ownerRole":"content-lead","key":"weekly-review"}],"produces":[{"key":"long-form-piece","fields":[{"name":"format","choice":true,"identity":false}]}]},
{"key":"distribute-content-on-social","reports":[{"key":"social-posts-published","better":"higher"}],"routines":[{"name":"Daily schedule","ownerRole":"distribution-lead","key":"daily-schedule"},{"name":"Weekly review","ownerRole":"distribution-lead","key":"weekly-review"}],"produces":[{"key":"social-post","fields":[{"name":"channel","choice":true,"identity":false}]}]},
{"key":"turn-visitors-into-customers","reports":[{"key":"visitor-conversion-rate","better":"higher"},{"key":"conversions","better":"higher"},{"key":"tests-decided","better":"higher"}],"routines":[{"name":"Daily numbers","ownerRole":"analyst","key":"daily-numbers"},{"name":"Weekly test plan","ownerRole":"analyst","key":"weekly-test-plan"},{"name":"Weekly test record","ownerRole":"analyst","key":"weekly-test-record"}],"produces":[]},
{"key":"book-qualified-meetings","reports":[{"key":"meetings-booked","better":"higher"},{"key":"leads-approved-with-no-change","better":"higher"},{"key":"days-from-first-contact-to-a-meeting","better":"lower"},{"key":"qualified-pipeline","better":"higher"}],"routines":[{"name":"Find leads","ownerRole":"researcher","key":"find-leads"},{"name":"First message run","ownerRole":"representative","key":"first-message-run"},{"name":"Reply and chase","ownerRole":"representative","key":"reply-and-chase"},{"name":"Calendar reading","ownerRole":"representative","key":"calendar-reading"},{"name":"Weekly review","ownerRole":"representative","key":"weekly-review"}],"produces":[]},
{"key":"run-social-media","reports":[{"key":"posts-published","better":"higher"},{"key":"posts-approved-with-no-change","better":"higher"},{"key":"days-from-idea-to-published-post","better":"lower"}],"routines":[{"name":"Weekly review","ownerRole":"planner","key":"weekly-review"},{"name":"Comment sweep","ownerRole":"publisher","key":"comment-sweep"}],"produces":[]},
{"key":"write-and-send-the-newsletter","reports":[{"key":"issues-sent","better":"higher"},{"key":"issues-approved-with-no-change","better":"higher"},{"key":"days-from-plan-to-sent","better":"lower"},{"key":"open-rate","better":"higher"}],"routines":[{"name":"Send day","ownerRole":"editor","key":"send-day"},{"name":"Weekly review","ownerRole":"editor","key":"weekly-review"}],"produces":[]},
{"key":"answer-support-tickets","reports":[{"key":"tickets-opened","better":"higher"},{"key":"tickets-resolved","better":"higher"},{"key":"tickets-approved-with-no-change","better":"higher"},{"key":"days-to-resolve-a-ticket","better":"lower"}],"routines":[{"name":"Watch the help desk","ownerRole":"triager","key":"watch-the-help-desk"},{"name":"Answer run","ownerRole":"responder","key":"answer-run"},{"name":"Help desk reading","ownerRole":"lead","key":"help-desk-reading"},{"name":"Weekly topics","ownerRole":"lead","key":"weekly-topics"}],"produces":[]},
{"key":"keep-documentation-up-to-date","reports":[{"key":"open-documentation-issues","better":"lower"},{"key":"pages-published","better":"higher"},{"key":"days-from-flag-to-published-page","better":"lower"}],"routines":[{"name":"Watch the releases","ownerRole":"watcher","key":"watch-the-releases"},{"name":"Issue sweep","ownerRole":"lead","key":"issue-sweep"},{"name":"Weekly order","ownerRole":"lead","key":"weekly-order"},{"name":"Stale page sweep","ownerRole":"lead","key":"stale-page-sweep"}],"produces":[]},
{"key":"process-vendor-invoices","reports":[{"key":"bills-awaiting-payment","better":"lower"},{"key":"invoices-approved-with-no-change","better":"higher"},{"key":"days-from-receipt-to-approval","better":"lower"},{"key":"amount-approved-this-month","better":"higher"}],"routines":[{"name":"Read new invoices","ownerRole":"clerk","key":"read-new-invoices"},{"name":"Match run","ownerRole":"clerk","key":"match-run"},{"name":"Approval run","ownerRole":"controller","key":"approval-run"},{"name":"Ledger reading","ownerRole":"controller","key":"ledger-reading"},{"name":"Weekly payment run","ownerRole":"clerk","key":"weekly-payment-run"}],"produces":[]},
{"key":"order-to-cash","reports":[{"key":"invoices-approved-with-no-change","better":"higher"},{"key":"days-from-deal-creation-to-closure","better":"lower"},{"key":"amount-outstanding","better":"lower"},{"key":"cash-received","better":"higher"}],"routines":[{"name":"Watch for closed deals","ownerRole":"crm-watcher","key":"watch-for-closed-deals"},{"name":"First invoice run","ownerRole":"collector","key":"first-invoice-run"},{"name":"Daily chase","ownerRole":"collector","key":"daily-chase"},{"name":"Weekly debt review","ownerRole":"collector","key":"weekly-debt-review"}],"produces":[]},
{"key":"screen-and-schedule-job-applicants","reports":[{"key":"interviews-on-the-calendar","better":"higher"},{"key":"applicants-screened","better":"higher"},{"key":"days-from-application-to-a-scheduled-interview","better":"lower"}],"routines":[{"name":"Read new applications","ownerRole":"screener","key":"read-new-applications"},{"name":"Screening run","ownerRole":"screener","key":"screening-run"},{"name":"Scheduling run","ownerRole":"coordinator","key":"scheduling-run"},{"name":"Calendar reading","ownerRole":"coordinator","key":"calendar-reading"},{"name":"Weekly bar review","ownerRole":"recruiter","key":"weekly-bar-review"}],"produces":[]},
{"key":"onboard-new-employees","reports":[{"key":"new-hires-ready-on-day-one","better":"higher"},{"key":"days-from-accepted-offer-to-ready","better":"lower"},{"key":"steps-approved-with-no-change","better":"higher"}],"routines":[{"name":"Daily checklist run","ownerRole":"coordinator","key":"daily-checklist-run"},{"name":"Seven day check","ownerRole":"lead","key":"seven-day-check"},{"name":"First week ask","ownerRole":"lead","key":"first-week-ask"},{"name":"Weekly review","ownerRole":"lead","key":"weekly-review"}],"produces":[]},
{"key":"watch-competitors","reports":[{"key":"battlecards-published","better":"higher"}],"routines":[{"name":"Watch the competitors","ownerRole":"watcher","key":"watch-the-competitors"},{"name":"Weekly order","ownerRole":"analyst","key":"weekly-order"},{"name":"Stale card sweep","ownerRole":"analyst","key":"stale-card-sweep"},{"name":"Weekly review","ownerRole":"analyst","key":"weekly-review"}],"produces":[{"key":"battlecard","fields":[{"name":"competitor","choice":false,"identity":true}]}]},
{"key":"look-for-investment-opportunities","reports":[{"key":"opportunities-screened","better":"higher"},{"key":"days-from-found-to-decided","better":"lower"},{"key":"amount-committed","better":"higher"}],"routines":[{"name":"Scouting run","ownerRole":"scout","key":"scouting-run"},{"name":"Screening run","ownerRole":"analyst","key":"screening-run"},{"name":"Memo run","ownerRole":"analyst","key":"memo-run"},{"name":"Weekly review","ownerRole":"principal","key":"weekly-review"}],"produces":[]}]$legacy$::jsonb) legacy ON legacy->>'key'=f.solution_key;
--> statement-breakpoint
-- Match measureKeyOf, including imported reports without explicit keys.
CREATE TEMP TABLE parity_reports ON COMMIT DROP AS
WITH reports AS (
  SELECT d.id, item, n, rtrim(left(trim(both '-' from regexp_replace(
    lower(regexp_replace(normalize(item->>'name', NFKD), U&'[\0300-\036f]', '', 'g') COLLATE "C"),
    '[^a-z0-9]+', '-', 'g')), 64), '-') AS slug
  FROM parity_definitions d, jsonb_array_elements(def->'reports') WITH ORDINALITY AS r(item,n)
)
SELECT id, item->>'better' AS better,
  coalesce(item->>'key', CASE WHEN length(slug)>=2 THEN slug ELSE 'measure-'||n END) AS key
FROM reports;
--> statement-breakpoint
UPDATE flywheel.measures m SET better='lower' FROM parity_reports r
WHERE m.business_function_id=r.id AND m.key=r.key AND r.better='lower';
--> statement-breakpoint
DO $$
DECLARE unmatched record;
BEGIN
  FOR unmatched IN SELECT m.business_function_id, array_agg(m.key ORDER BY m.key) AS keys
    FROM flywheel.measures m LEFT JOIN parity_reports r ON m.business_function_id=r.id AND m.key=r.key
    WHERE r.id IS NULL GROUP BY m.business_function_id
  LOOP RAISE NOTICE 'Function % retained higher for unmatched measures %', unmatched.business_function_id, unmatched.keys; END LOOP;
END $$;
--> statement-breakpoint
-- Only pre-package installs need the original display name. Never bind ambiguous names.
WITH candidates AS (
  SELECT r.id, item->>'ownerRole' AS role,
    count(*) over (partition by d.id,item->>'key') AS matches,
    count(*) over (partition by r.id) AS roles
  FROM parity_definitions d JOIN flywheel.routines r ON r.business_function_id=d.id,
    jsonb_array_elements(d.def->'routines') item
  WHERE r.kept_key IS NULL AND CASE WHEN d.sources IS NULL THEN r.name=item->>'name'
    ELSE r.id::text=d.sources->'routines'->>(item->>'key') END
)
UPDATE flywheel.routines r SET owner_role=c.role FROM candidates c
WHERE r.id=c.id AND c.matches=1 AND c.roles=1;
--> statement-breakpoint
-- Unresolved unowned routines could not run before this upgrade. Require explicit re-enablement.
DO $$
DECLARE paused uuid;
BEGIN
  FOR paused IN UPDATE flywheel.routines r SET enabled=false
    FROM parity_definitions d WHERE r.business_function_id=d.id AND d.solution_key<>''
    AND r.agent_id IS NULL AND r.owner_role IS NULL AND r.enabled RETURNING r.id
  LOOP RAISE NOTICE 'Paused previously blocked routine % without verified owner metadata', paused; END LOOP;
END $$;
--> statement-breakpoint
-- Fill absent flags only on original types. Explicit false and later edits are authoritative.
WITH original AS (
  SELECT d.id,t FROM parity_definitions d,
    jsonb_array_elements((d.def->'produces') || jsonb_build_array(d.def->'tracks')) t
), restored AS (
  SELECT dt.id, jsonb_agg(
    jsonb_strip_nulls(jsonb_build_object('choice',src->'choice','identity',src->'identity')) || field
    ORDER BY n) AS fields
  FROM flywheel.deliverable_types dt JOIN original o ON o.id=dt.business_function_id AND o.t->>'key'=dt.key
  CROSS JOIN LATERAL jsonb_array_elements(dt.fields) WITH ORDINALITY f(field,n)
  LEFT JOIN LATERAL jsonb_array_elements(o.t->'fields') src ON src->>'name'=field->>'name'
  WHERE dt.active_version=1
  GROUP BY dt.id
)
UPDATE flywheel.deliverable_types dt SET fields=r.fields FROM restored r
WHERE dt.id=r.id AND dt.fields IS DISTINCT FROM r.fields;
