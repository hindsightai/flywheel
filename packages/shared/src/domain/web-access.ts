/**
 * Reading the web is a switch on an agent, not an account on the Connectors page.
 *
 * `request_access` is the only door an agent has for "I cannot do this and you can let me", so agents use it for
 * web reading too. The inbox then offered the one answer it has for an account ask: open the connector catalogue.
 * Composio, Arcade and Zapier cannot grant `WebSearch` and `WebFetch`. Observed on Harbourline Safety: the Chief
 * asked to read three public UK safety sites, the Boss pressed Connect it, and the button took him to a
 * marketplace of fifteen hundred entries, none of which answered the ask. The company stood still for five hours.
 *
 * So the inbox reads the ask and picks the door. An ask that names web reading is answered on the asking agent's
 * own harness switch, which is where `webAccess` actually lives.
 *
 * The signal is the words, because the words are what the asker wrote. `request_access` carries no field for the
 * kind of thing being asked for, and inventing one would still leave every ask already in the table unreadable.
 * The list below is narrow on purpose: each phrase names reading pages or searching, and none of them names an
 * account. "Web analytics", "Google Search Console" and the like hold none of them and stay account asks.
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

/**
 * Does this ask want to read the web, rather than to hold an account?
 *
 * The account line is what the asker named the thing, so it decides. The purpose is read as well, because an ask
 * can name the sites in its account line ("RNLI, RLSS and British Canoeing") and say what it needs underneath.
 */
export function asksToReadTheWeb(ask: { account: string; purpose: string }): boolean {
  const text = `${ask.account}\n${ask.purpose}`.toLowerCase();
  return WEB_READING_PHRASES.some((phrase) => text.includes(phrase));
}
