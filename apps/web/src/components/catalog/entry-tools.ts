/**
 * The tools a card shows, by entry: the tool each entry suggests for its first connection, then a second one it
 * also reads. The logos come from `public/brands`, so the catalog loads no image from another host.
 *
 * An entry that names no tool shows no logo. Its card draws a plain mark in the same tile, so every card keeps
 * one shape.
 */
export type EntryTool = { slug: string; name: string };

const TOOLS_OF_ENTRY: Record<string, readonly EntryTool[]> = {
  "run-a-youtube-channel": [{ slug: "youtube", name: "YouTube" }],
  "automate-seo-strategy": [
    { slug: "googlesearchconsole", name: "Google Search Console" },
    { slug: "googleanalytics", name: "Google Analytics" },
  ],
  "get-recommended-in-ai-tools": [
    { slug: "openai", name: "ChatGPT" },
    { slug: "perplexityai", name: "Perplexity" },
  ],
  "publish-long-form-content": [{ slug: "googleanalytics", name: "Google Analytics" }],
  "distribute-content-on-social": [
    { slug: "linkedin", name: "LinkedIn" },
    { slug: "buffer", name: "Buffer" },
  ],
  "turn-visitors-into-customers": [{ slug: "posthog", name: "PostHog" }],
  "book-qualified-meetings": [
    { slug: "gmail", name: "Gmail" },
    { slug: "calendly", name: "Calendly" },
  ],
  "run-social-media": [{ slug: "linkedin", name: "LinkedIn" }],
  "write-and-send-the-newsletter": [{ slug: "mailchimp", name: "Mailchimp" }],
  "answer-support-tickets": [
    { slug: "intercom", name: "Intercom" },
    { slug: "gmail", name: "Gmail" },
  ],
  "keep-documentation-up-to-date": [{ slug: "github", name: "GitHub" }],
  "process-vendor-invoices": [
    { slug: "xero", name: "Xero" },
    { slug: "gmail", name: "Gmail" },
  ],
  "order-to-cash": [
    { slug: "hubspot", name: "HubSpot" },
    { slug: "mercury", name: "Mercury" },
  ],
  "screen-and-schedule-job-applicants": [
    { slug: "googlecalendar", name: "Google Calendar" },
    { slug: "gmail", name: "Gmail" },
  ],
  "onboard-new-employees": [
    { slug: "gmail", name: "Gmail" },
    { slug: "googlecalendar", name: "Google Calendar" },
  ],
};

export const toolsOfEntry = (key: string): readonly EntryTool[] => TOOLS_OF_ENTRY[key] ?? [];
