ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "setup_slot_key" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "setup_tool_identity" text;
--> statement-breakpoint
-- A connect task that predates the slot key gets it from the title it was written with.
UPDATE "hindsight_os"."tasks" AS t SET "setup_slot_key" = m.slot_key
  FROM "hindsight_os"."business_functions" AS f,
  (VALUES
    ('run-a-youtube-channel', 'Connect Google', 'google'),
    ('automate-seo-strategy', 'Connect Search Console', 'search-console'),
    ('automate-seo-strategy', 'Pick where your pages are published', 'site'),
    ('get-recommended-in-ai-tools', 'Connect ChatGPT', 'chatgpt'),
    ('get-recommended-in-ai-tools', 'Pick where your pages are published', 'site'),
    ('publish-long-form-content', 'Connect Google Analytics', 'google-analytics'),
    ('publish-long-form-content', 'Pick where your pages are published', 'site'),
    ('publish-long-form-content', 'Pick where your videos are published', 'video-host'),
    ('distribute-content-on-social', 'Pick where you post', 'social-accounts'),
    ('distribute-content-on-social', 'Pick where your work is published', 'published-work'),
    ('turn-visitors-into-customers', 'Connect PostHog', 'product-analytics'),
    ('turn-visitors-into-customers', 'Pick where your pages are published', 'site'),
    ('book-qualified-meetings', 'Connect Gmail', 'email'),
    ('book-qualified-meetings', 'Connect Calendly', 'booking'),
    ('book-qualified-meetings', 'Pick where your leads live', 'crm'),
    ('run-social-media', 'Pick where you post', 'social-accounts'),
    ('run-social-media', 'Connect Google Drive', 'file-store'),
    ('write-and-send-the-newsletter', 'Connect Mailchimp', 'sender'),
    ('answer-support-tickets', 'Connect Intercom', 'help-desk'),
    ('answer-support-tickets', 'Connect Gmail', 'email'),
    ('keep-documentation-up-to-date', 'Connect GitHub', 'code'),
    ('keep-documentation-up-to-date', 'Pick where your documentation is published', 'docs-site'),
    ('process-vendor-invoices', 'Connect Xero', 'accounting'),
    ('process-vendor-invoices', 'Connect Gmail', 'invoice-inbox'),
    ('process-vendor-invoices', 'Pick where the money leaves', 'bank'),
    ('order-to-cash', 'Connect HubSpot', 'crm'),
    ('order-to-cash', 'Connect Gmail', 'email'),
    ('order-to-cash', 'Connect Mercury', 'bank'),
    ('order-to-cash', 'Pick where invoices are filed', 'accounting'),
    ('screen-and-schedule-job-applicants', 'Connect Google Calendar', 'calendar'),
    ('screen-and-schedule-job-applicants', 'Connect Gmail', 'email'),
    ('screen-and-schedule-job-applicants', 'Pick where applications arrive', 'applicant-tracking'),
    ('onboard-new-employees', 'Connect Gmail', 'email'),
    ('onboard-new-employees', 'Connect Google Calendar', 'calendar'),
    ('onboard-new-employees', 'Connect Google Drive', 'documents'),
    ('watch-competitors', 'Connect Slack', 'where-sellers-read'),
    ('watch-competitors', 'Connect Notion', 'card-store'),
    ('look-for-investment-opportunities', 'Connect Notion', 'memo-store'),
    ('look-for-investment-opportunities', 'Connect Gmail', 'email'),
    ('look-for-investment-opportunities', 'Pick where funding records come from', 'data-source')
  ) AS m(solution_key, title, slot_key)
  WHERE f."id" = t."business_function_id" AND f."solution_key" = m.solution_key AND t."title" = m.title AND t."setup_slot_key" IS NULL;
