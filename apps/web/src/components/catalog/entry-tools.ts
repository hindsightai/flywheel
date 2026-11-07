/**
 * The tools a card shows, by entry. The first tool leads the card. It is the tool that is distinctive to that entry,
 * so Gmail never leads. A second tool sits smaller over the corner of the first.
 *
 * Each tool is the `suggested` tool of one of the entry's connections. Three entries have a connection with no
 * suggested tool: social posting, the site where work is published, and where applications arrive. For those, the
 * card shows a tool from that connection's kind in `connectors/kinds.ts`. Marks that are not legible at 40px, such
 * as Mercury, are left out. The logos come from `public/brands`, so the catalog loads no image from another host.
 *
 * An entry with no tool here gets a mark the product draws on the same plate.
 */
export type EntryTool = { slug: string; name: string };

const TOOLS_OF_ENTRY: Record<string, readonly EntryTool[]> = {
  "run-a-youtube-channel": [{ slug: "youtube", name: "YouTube" }],
  "automate-seo-strategy": [{ slug: "googlesearchconsole", name: "Google Search Console" }],
  "get-recommended-in-ai-tools": [{ slug: "openai", name: "ChatGPT" }],
  "publish-long-form-content": [{ slug: "googleanalytics", name: "Google Analytics" }],
  "distribute-content-on-social": [
    { slug: "wordpresscom", name: "WordPress.com" },
    { slug: "linkedin", name: "LinkedIn" },
  ],
  "run-social-media": [
    { slug: "twitter", name: "X" },
    { slug: "linkedin", name: "LinkedIn" },
  ],
  "turn-visitors-into-customers": [{ slug: "posthog", name: "PostHog" }],
  "book-qualified-meetings": [
    { slug: "calendly", name: "Calendly" },
    { slug: "gmail", name: "Gmail" },
  ],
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
  "order-to-cash": [{ slug: "hubspot", name: "HubSpot" }],
  "screen-and-schedule-job-applicants": [
    { slug: "greenhouse", name: "Greenhouse" },
    { slug: "googlecalendar", name: "Google Calendar" },
  ],
  "onboard-new-employees": [
    { slug: "googlecalendar", name: "Google Calendar" },
    { slug: "gmail", name: "Gmail" },
  ],
};

export const toolsOfEntry = (key: string): readonly EntryTool[] => TOOLS_OF_ENTRY[key] ?? [];
