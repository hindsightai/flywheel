import { z } from "zod";

/**
 * The connector kinds: a curated list of the jobs a tool does, and the tools that do each job.
 *
 * A catalog slot names a kind, so the setup task can offer every tool of the kind. A tool is named by its catalogue
 * identity. A tool can be in two kinds. A tool in no kind is in "Other". These kinds do not replace the
 * catalogue's `categories`: the connector browse filter keeps reading those.
 *
 * `kinds.test.ts` fails when a kind names an identity that is not in `catalogue.json`.
 */
export const CONNECTOR_KIND_KEYS = [
  "web-analytics", "product-analytics", "search-performance", "keyword-research",
  "search-results", "website", "docs-and-wiki", "file-storage", "team-chat",
  "email", "email-marketing", "calendar", "scheduling", "crm", "help-desk", "accounting", "bank", "payments", "code",
  "issue-tracking", "social-networks", "video-hosting", "voice", "applicant-tracking", "market-data", "ai-assistants",
] as const;
export const ConnectorKindKey = z.enum(CONNECTOR_KIND_KEYS);
export type ConnectorKindKey = z.infer<typeof ConnectorKindKey>;

/** The label of the tools in no kind. */
export const OTHER_KIND_LABEL = "Other";

export interface ConnectorKindTool {
  /** The catalogue identity: `googleanalytics`, not the slug `google-analytics`. */
  identity: string;
  /** The name a screen shows. */
  name: string;
}

export interface ConnectorKind {
  key: ConnectorKindKey;
  /** At the start of a line: "Web analytics". */
  label: string;
  /** Inside a sentence: "Connect web analytics". An acronym keeps its capitals. */
  phrase: string;
  /** One sentence on the job. */
  job: string;
  tools: readonly ConnectorKindTool[];
  /** The tool to suggest when a catalog slot names none. One of `tools`. */
  recommended?: string;
  /**
   * A way that is already on this machine and costs nothing: the media install puts it there. It comes before
   * `tools`, which are the paid choices. It is a command an agent runs, so it is no connection.
   */
  onThisMachine?: { name: string; command: string; job: string };
}

const tool = (identity: string, name: string): ConnectorKindTool => ({ identity, name });

export const CONNECTOR_KINDS: readonly ConnectorKind[] = [
  { key: "web-analytics", label: "Web analytics", phrase: "web analytics", job: "Counts the visits to a site and where they come from.", tools: [tool("googleanalytics", "Google Analytics"), tool("plausibleanalytics", "Plausible Analytics"), tool("simpleanalytics", "Simple Analytics"), tool("posthog", "PostHog")] },
  { key: "product-analytics", label: "Product analytics", phrase: "product analytics", job: "Counts what people do inside a product.", tools: [tool("posthog", "PostHog"), tool("amplitude", "Amplitude"), tool("mixpanel", "Mixpanel"), tool("segment", "Segment")] },
  { key: "search-performance", label: "Search performance", phrase: "search performance", job: "Reads the clicks and the position of a site in search.", tools: [tool("googlesearchconsole", "Google Search Console"), tool("bingwebmastertools", "Bing Webmaster Tools")] },
  { key: "keyword-research", label: "Keyword research", phrase: "keyword research", job: "Gives the searches, the difficulty and the competitors of a term.", tools: [tool("semrush", "Semrush"), tool("ahrefs", "Ahrefs"), tool("dataforseo", "DataForSEO"), tool("moz", "Moz")] },
  { key: "search-results", label: "Search results", phrase: "search results", job: "Gives the results a search engine shows for a term.", tools: [tool("serpapi", "SerpApi"), tool("dataforseo", "DataForSEO"), tool("serper", "Serper")] },
  { key: "website", label: "Website and CMS", phrase: "website and CMS", job: "Holds and publishes the pages of a site.", tools: [tool("webflow", "Webflow"), tool("wordpresscom", "WordPress.com"), tool("wix", "Wix"), tool("contentful", "Contentful"), tool("sanity", "Sanity"), tool("shopify", "Shopify")] },
  { key: "docs-and-wiki", label: "Docs and wiki", phrase: "docs and wiki", job: "Holds the documents people read and edit together.", tools: [tool("notion", "Notion"), tool("confluence", "Confluence"), tool("googledocs", "Google Docs"), tool("coda", "Coda"), tool("outline", "Outline"), tool("sharepoint", "SharePoint")] },
  { key: "file-storage", label: "File storage", phrase: "file storage", job: "Holds files and folders.", tools: [tool("googledrive", "Google Drive"), tool("dropbox", "Dropbox"), tool("box", "Box"), tool("onedrive", "OneDrive"), tool("sharepoint", "SharePoint")] },
  { key: "team-chat", label: "Team chat", phrase: "team chat", job: "Carries the messages people send each other at work.", tools: [tool("slack", "Slack"), tool("teams", "Microsoft Teams"), tool("discord", "Discord"), tool("telegram", "Telegram")] },
  { key: "email", label: "Email", phrase: "email", job: "Sends and receives email.", tools: [tool("gmail", "Gmail"), tool("outlook", "Outlook"), tool("zohomail", "Zoho Mail")] },
  { key: "email-marketing", label: "Email marketing", phrase: "email marketing", job: "Sends email to a list and counts the opens.", tools: [tool("mailchimp", "Mailchimp"), tool("klaviyo", "Klaviyo"), tool("kit", "Kit"), tool("brevo", "Brevo"), tool("beehiiv", "Beehiiv"), tool("activecampaign", "ActiveCampaign"), tool("customerio", "Customer.io"), tool("sendgrid", "SendGrid")] },
  { key: "calendar", label: "Calendar", phrase: "calendar", job: "Holds meetings and free times.", tools: [tool("googlecalendar", "Google Calendar"), tool("outlook", "Outlook")] },
  { key: "scheduling", label: "Scheduling", phrase: "scheduling", job: "Lets a person outside book a time.", tools: [tool("calendly", "Calendly"), tool("cal", "Cal.com")] },
  { key: "crm", label: "CRM", phrase: "CRM", job: "Holds the people and the deals the organization sells to.", tools: [tool("hubspot", "HubSpot"), tool("salesforce", "Salesforce"), tool("pipedrive", "Pipedrive"), tool("attio", "Attio"), tool("close", "Close"), tool("zoho", "Zoho CRM")] },
  { key: "help-desk", label: "Help desk", phrase: "help desk", job: "Holds the tickets customers open and the replies.", tools: [tool("intercom", "Intercom"), tool("zendesk", "Zendesk"), tool("freshdesk", "Freshdesk"), tool("helpscout", "Help Scout"), tool("gorgias", "Gorgias"), tool("zohodesk", "Zoho Desk")] },
  { key: "accounting", label: "Accounting", phrase: "accounting", job: "Holds the invoices, the bills and the books.", tools: [tool("xero", "Xero"), tool("quickbooks", "QuickBooks"), tool("freshbooks", "FreshBooks"), tool("netsuite", "NetSuite"), tool("zohobooks", "Zoho Books")] },
  { key: "bank", label: "Bank", phrase: "bank", job: "Shows the money that comes in and goes out.", tools: [tool("mercury", "Mercury"), tool("plaid", "Plaid"), tool("brex", "Brex"), tool("ramp", "Ramp"), tool("wise", "Wise")] },
  { key: "payments", label: "Payments", phrase: "payments", job: "Takes payments from customers.", tools: [tool("stripe", "Stripe"), tool("paypal", "PayPal"), tool("square", "Square")] },
  { key: "code", label: "Code", phrase: "code", job: "Holds the code, the changes and the releases.", tools: [tool("github", "GitHub"), tool("gitlab", "GitLab"), tool("bitbucket", "Bitbucket")] },
  { key: "issue-tracking", label: "Issue tracking", phrase: "issue tracking", job: "Holds the issues and the work on them.", tools: [tool("linear", "Linear"), tool("jira", "Jira"), tool("asana", "Asana"), tool("clickup", "ClickUp"), tool("trello", "Trello"), tool("mondaycom", "monday.com"), tool("github", "GitHub")] },
  { key: "social-networks", label: "Social networks", phrase: "social networks", job: "Publishes posts and reads the replies.", tools: [tool("twitter", "X"), tool("linkedin", "LinkedIn"), tool("facebook", "Facebook"), tool("instagram", "Instagram"), tool("tiktok", "TikTok"), tool("reddit", "Reddit"), tool("pinterest", "Pinterest")] },
  { key: "video-hosting", label: "Video hosting", phrase: "video hosting", job: "Publishes videos and counts the views.", tools: [tool("youtube", "YouTube"), tool("vimeo", "Vimeo"), tool("wistia", "Wistia")] },
  {
    key: "voice",
    label: "Narration voice",
    phrase: "narration voice",
    job: "Reads a script aloud for a video.",
    onThisMachine: { name: "Kokoro voice on this machine", command: "flywheel-say", job: "Reads a script aloud at no cost. The media install puts it on this machine, and it needs no account." },
    tools: [tool("elevenlabs", "ElevenLabs"), tool("gemini", "Gemini"), tool("openai", "OpenAI"), tool("googlecloudtexttospeech", "Google Cloud Text-to-Speech")],
    recommended: "elevenlabs",
  },
  { key: "applicant-tracking", label: "Applicant tracking", phrase: "applicant tracking", job: "Holds the job applications and where each one stands.", tools: [tool("greenhouse", "Greenhouse"), tool("lever", "Lever"), tool("ashby", "Ashby"), tool("workable", "Workable"), tool("bamboohr", "BambooHR")] },
  { key: "market-data", label: "Market data", phrase: "market data", job: "Gives filings, prices and records about businesses.", tools: [tool("secedgar", "SEC EDGAR"), tool("alphavantage", "Alpha Vantage"), tool("polygon", "Polygon"), tool("finnhub", "Finnhub")] },
  { key: "ai-assistants", label: "AI assistants", phrase: "AI assistants", job: "Answers the questions a person asks in a browser.", tools: [tool("chatgpt", "ChatGPT"), tool("perplexity", "Perplexity")] },
];

const BY_KEY = new Map(CONNECTOR_KINDS.map((kind) => [kind.key as string, kind]));

/** The kind with this key, or null. */
export function findKind(key: string): ConnectorKind | null {
  return BY_KEY.get(key) ?? null;
}

/** Every kind that lists this tool, in list order. Empty for a tool in "Other". */
export function kindsOf(identity: string): ConnectorKind[] {
  return CONNECTOR_KINDS.filter((kind) => kind.tools.some((entry) => entry.identity === identity));
}

/** The name a screen shows for a tool of any kind, or null for a tool in no kind. */
export function kindToolName(identity: string): string | null {
  for (const kind of CONNECTOR_KINDS) for (const entry of kind.tools) if (entry.identity === identity) return entry.name;
  return null;
}
