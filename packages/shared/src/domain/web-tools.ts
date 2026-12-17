/**
 * The web tools: web search and web fetch. Every agent has them. The boss sets each one on the Tools page to Allow
 * or Off, for every team or for one team. A tool with no setting is Allow.
 *
 * A web tool runs inside the agent's own runtime. The server never sees the call, so it cannot hold one for a card.
 * That is why a web tool has no "Ask me first".
 */
export const WEB_TOOLS = ["web_search", "web_fetch"] as const;
export type WebTool = (typeof WEB_TOOLS)[number];

/** The settings a web tool takes. */
export const WEB_TOOL_PERMISSIONS = ["allow", "off"] as const;
export type WebToolPermission = (typeof WEB_TOOL_PERMISSIONS)[number];

/** The setting of a web tool that no row decides. */
export const WEB_TOOL_DEFAULT: WebToolPermission = "allow";

/** Which web tools one agent has on a run. */
export type WebToolAccess = Record<WebTool, boolean>;

/** One stored setting. A null team means every team of the organization. */
export interface WebToolRow {
  businessFunctionId: string | null;
  toolName: string;
  permission: string;
}

/**
 * The row that decides one web tool for one team, or null when the default decides. The team's row wins over the
 * row for every team. A null team reads only the row for every team.
 */
export function decidingWebToolRow<Row extends WebToolRow>(tool: WebTool, functionId: string | null, rows: readonly Row[]): Row | null {
  const own = rows.filter((row) => row.toolName === tool);
  return (functionId === null ? undefined : own.find((row) => row.businessFunctionId === functionId)) ?? own.find((row) => row.businessFunctionId === null) ?? null;
}

/** Which web tools an agent of one team has, from the stored rows. */
export function webToolAccess(functionId: string | null, rows: readonly WebToolRow[]): WebToolAccess {
  const allowed = (tool: WebTool) => (decidingWebToolRow(tool, functionId, rows)?.permission ?? WEB_TOOL_DEFAULT) === "allow";
  return { web_search: allowed("web_search"), web_fetch: allowed("web_fetch") };
}

/**
 * `request_access` asks the boss for an account. An agent also used it to ask for web search, and no account
 * answers that ask. So the server reads the words of an ask and refuses one that asks to read the web.
 *
 * The list is narrow on purpose: each phrase is about reading pages or searching, and none is an account.
 * "Web analytics", "Google Search Console" and the like hold none of them and stay account asks.
 */
const WEB_READING_PHRASES = [
  "web page reading",
  "web page read",
  "web pages",
  "web page",
  "web search",
  "web access",
  "web fetch",
  "webfetch",
  "websearch",
  "page fetch",
  "fetch pages",
  "fetch a page",
  "read the web",
  "reading the web",
  "browse the web",
  "browsing the web",
  "search the web",
  "searching the web",
] as const;

/** True when an ask wants to read the web. It reads the account line and the purpose. */
export function asksToReadTheWeb(ask: { account: string; purpose: string }): boolean {
  const text = `${ask.account}\n${ask.purpose}`.toLowerCase();
  return WEB_READING_PHRASES.some((phrase) => text.includes(phrase));
}
