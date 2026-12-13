/**
 * How a client asks for the browser this instance runs itself.
 *
 * The browser is a catalogue entry like any other service, so a company gets one by connecting it. The access
 * card does that for a company that has none, and it needs the identity and the method by name. Both live here
 * rather than in the page: the server's catalogue test asserts the entry still answers to them, so a rename of
 * the catalogue entry fails a test instead of giving the Boss a button that answers 404.
 */
export const LOCAL_BROWSER_IDENTITY = "hindsightbrowser";

/** Its one method. No account, no key: the instance opens a browser and the agent drives it. */
export const LOCAL_BROWSER_METHOD = "open";

/**
 * The tool names of the hosted browser (Browser Use). The server builds its tool list from these names, and the
 * default permission of each one is in `tool-permission.ts`. Add a tool here first.
 */
export const HOSTED_BROWSER_TOOL_NAMES = ["browser_start", "browser_status", "browser_continue", "browser_cancel", "browser_end", "browser_sessions", "browser_profiles"] as const;
export type HostedBrowserToolName = (typeof HOSTED_BROWSER_TOOL_NAMES)[number];

/** The tool names of the browser that this instance runs (Hindsight Browser). The same rules apply as above. */
export const LOCAL_BROWSER_TOOL_NAMES = [
  "browser_start", "browser_status", "browser_navigate", "browser_click", "browser_deliver_revision", "browser_upload", "browser_type", "browser_press",
  "browser_scroll", "browser_read", "browser_screenshot", "browser_end", "browser_sessions", "browser_profiles",
] as const;
export type LocalBrowserToolName = (typeof LOCAL_BROWSER_TOOL_NAMES)[number];
