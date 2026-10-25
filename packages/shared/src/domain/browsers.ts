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
