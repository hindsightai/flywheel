import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import { isPublicAddress } from "../mcp/destination";
import { findReportResources, reportAt } from "./browser-report-evidence";
import type { Logger } from "../log";
import { relayWsUrl, type BrowserEndpoint, type BrowserLauncher, type LaunchedBrowser } from "./browser-launcher";
import type { CdpConnect, CdpConnection } from "./cdp";

/**
 * A browser this instance runs itself: one Chromium per session, driven over CDP, with a live view the person
 * watches as a screencast and takes over with their own mouse and keyboard.
 *
 * What the agent gets is a page it can read and act on without a hosted agent in the loop (D5: no LLM here):
 * a snapshot is the accessibility tree with a short ref on every element that can be acted on, and a click or
 * a type names that ref. What the person gets is the same browser, live, through the task's Browser tab.
 *
 * Where the process runs is the launcher's business: a Chromium on this machine, or one behind a relay. Everything
 * here is in memory; the session row in the database is what survives, and a row whose process is gone is closed
 * by the sweep. A replica that holds the row but not the handle attaches to the endpoint the row kept.
 */
export interface LocalBrowserHostDeps {
  log: Logger;
  /**
   * This machine's own launcher: the Chromium found here, or the relay (D1). Absent where neither exists; the host
   * still runs, because a browser in an ssh or sandbox environment is driven from here too. Every `open` names
   * the launcher it means (D2); this one is what the `Local` environment is answered with, and whose profiles are
   * the instance's.
   */
  launcher?: BrowserLauncher | undefined;
  connect: CdpConnect;
  /** Tests only: let the agent be sent to a loopback address, so a live check can serve its own page. */
  allowPrivateUrls?: boolean | undefined;
  /** Tests only: the addresses a host name resolves to, in place of DNS. */
  resolveHost?: ((host: string) => Promise<string[]>) | undefined;
}

export interface PageSnapshot {
  url: string;
  title: string;
  /** The accessibility tree, one line per element, refs on what can be acted on. */
  tree: string;
  /** A file dialog the page opened and nobody answered yet. `browser_upload` answers it. */
  fileChooser?: boolean | undefined;
}
export interface ScreencastFrame {
  /** Base64 JPEG. */
  data: string;
  width: number;
  height: number;
}
/** What a saved login is made of: cookies (HttpOnly included) and localStorage per origin. Never logged, never in a thread. */
export interface StorageState {
  cookies: Array<Record<string, unknown>>;
  origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }>;
}
export interface BrowserIdentityInput {
  device: { userAgent: string; width: number; height: number; timezone: string; locale: string };
  /** http(s)://[user:pass@]host:port or socks5://host:port; credentials are answered to the proxy's challenge, never put on the command line. */
  proxyUrl?: string | undefined;
  state?: StorageState | undefined;
}
export type InputEvent =
  | { type: "mouse"; kind: "down" | "up" | "move"; x: number; y: number; button?: "left" | "right" | "middle" | undefined; clickCount?: number | undefined }
  | { type: "wheel"; x: number; y: number; deltaX: number; deltaY: number }
  | { type: "key"; kind: "down" | "up"; key: string; code: string; modifiers?: number | undefined }
  | { type: "text"; text: string };

/** The modifier bits of CDP's Input.dispatchKeyEvent. */
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const;
/** The editing command each Control or Meta shortcut runs. */
const EDIT_COMMANDS: Record<string, string> = { a: "selectAll", c: "copy", x: "cut", v: "paste", z: "undo", y: "redo" };
const VIRTUAL_KEYS: Record<string, number> = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46, Home: 36, End: 35, PageUp: 33, PageDown: 34, " ": 32, Shift: 16, Control: 17, Alt: 18, Meta: 91 };
const KEY_TEXT: Record<string, string> = { Enter: "\r", Tab: "\t", " ": " " };
/** CDP's `buttons` mask: which buttons are down while this event happens, which is what makes a drag a drag. */
const BUTTON_BITS: Record<string, number> = { left: 1, right: 2, middle: 4, none: 0 };
const SNAPSHOT_MAX_LINES = 400;
const PAGE_TEXT_MAX = 20_000;
const NAVIGATE_TIMEOUT_MS = 15_000;
/** How long a watched page may send nothing before its screencast is started again, in case it has died. */
const QUIET_FRAME_MS = 3_000;
/**
 * The most often a frame is sent to whoever is watching.
 *
 * A page being typed into repaints about fifty times a second, and each frame is around 60KB of base64. Sending
 * every one of them gave the tab three megabytes a second to parse, which ate the main thread until the person's
 * own keystrokes stopped being handled. Ten a second is a live picture; the frames in between are already out of
 * date by the time they would arrive.
 */
const FRAME_EVERY_MS = 100;

/**
 * The agent may only be sent to the public web: no loopback, no link-local, no private ranges, no file or chrome
 * scheme. An address in any spelling counts, so `[::ffff:127.0.0.1]` is loopback too. A name is checked here only
 * by its text. `isPublicDestination` resolves it.
 */
export function assertPublicHttpUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("That is not a URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https pages can be opened");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("That address is inside this machine, not on the web");
  if (ipaddr.isValid(host) && !isPublicAddress(host)) throw new Error("That address is on a private network, not on the web");
  return url;
}

const RESOLVED_FOR_MS = 30_000;
const resolved = new Map<string, { publicOnly: boolean; until: number }>();

/**
 * Whether every address a page's host resolves to is on the public web. A name that does not resolve here passes:
 * Chromium then fails to load it, or a proxy resolves it. The answer is kept for 30 seconds, because a page asks for
 * many files from one host.
 */
export async function isPublicDestination(url: URL, resolve: (host: string) => Promise<string[]> = resolveAll): Promise<boolean> {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (ipaddr.isValid(host)) return isPublicAddress(host);
  const known = resolved.get(host);
  if (known && known.until > Date.now()) return known.publicOnly;
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    return true;
  }
  const publicOnly = addresses.every(isPublicAddress);
  resolved.set(host, { publicOnly, until: Date.now() + RESOLVED_FOR_MS });
  return publicOnly;
}

async function resolveAll(host: string): Promise<string[]> {
  return (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
}

/**
 * Whether the browser may send one request. Chromium asks for every request: the page, each redirect, each file
 * and each call a script makes. A public page that redirects to this computer, or a script that calls it, is
 * refused here.
 */
export async function requestAllowed(raw: string, resolve: (host: string) => Promise<string[]> = resolveAll): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === "file:") return false;
  if (url.protocol !== "http:" && url.protocol !== "https:") return true;
  try {
    assertPublicHttpUrl(raw);
  } catch {
    return false;
  }
  return isPublicDestination(url, resolve);
}

export interface AxNode {
  nodeId: string;
  ignored?: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  value?: { value?: unknown };
  childIds?: string[];
  backendDOMNodeId?: number;
  properties?: Array<{ name: string; value: { value?: unknown } }>;
}
const ACTIONABLE = new Set(["link", "button", "textbox", "searchbox", "combobox", "checkbox", "radio", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "option", "switch", "slider", "spinbutton", "listbox", "textarea"]);
const SKIP = new Set(["none", "generic", "InlineTextBox", "LineBreak", "presentation"]);

/** The tree as lines: `- role "name" [ref=e3]`, two spaces per depth, refs on what can be acted on. */
export function renderAxTree(nodes: AxNode[]): { tree: string; refs: Map<string, number> } {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const refs = new Map<string, number>();
  const lines: string[] = [];
  let next = 1;
  const visit = (node: AxNode, depth: number) => {
    if (lines.length >= SNAPSHOT_MAX_LINES) return;
    const role = String(node.role?.value ?? "");
    const name = typeof node.name?.value === "string" ? node.name.value.trim() : "";
    const value = typeof node.value?.value === "string" ? node.value.value.trim() : "";
    const skip = node.ignored || SKIP.has(role) || (!name && !ACTIONABLE.has(role) && role !== "StaticText" && role !== "heading");
    let childDepth = depth;
    if (!skip && (name || ACTIONABLE.has(role) || role === "StaticText")) {
      let line = `${"  ".repeat(depth)}- ${role === "StaticText" ? "text" : role}`;
      if (name) line += ` "${name.slice(0, 120)}"`;
      if (value) line += ` value="${value.slice(0, 80)}"`;
      if (ACTIONABLE.has(role) && node.backendDOMNodeId !== undefined) {
        const ref = `e${next++}`;
        refs.set(ref, node.backendDOMNodeId);
        line += ` [ref=${ref}]`;
      }
      const states = (node.properties ?? []).filter((p) => ["checked", "disabled", "expanded", "selected", "focused", "required"].includes(p.name) && p.value.value !== false && p.value.value !== "false").map((p) => (p.value.value === true || p.value.value === "true" ? p.name : `${p.name}=${String(p.value.value)}`));
      if (states.length) line += ` (${states.join(", ")})`;
      lines.push(line);
      childDepth = depth + 1;
    }
    for (const id of node.childIds ?? []) {
      const child = byId.get(id);
      if (child) visit(child, childDepth);
    }
  };
  const root = nodes.find((n) => !nodes.some((m) => m.childIds?.includes(n.nodeId)));
  if (root) visit(root, 0);
  if (lines.length >= SNAPSHOT_MAX_LINES) lines.push("… (more on the page; scroll or read the text)");
  return { tree: lines.join("\n"), refs };
}

type Call = <T = Record<string, unknown>>(method: string, params?: Record<string, unknown>) => Promise<T>;

/** A cookie as `Network.getAllCookies` answers it, less the fields `Network.setCookies` refuses. */
function settable(cookies: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return cookies.map((c) => {
    const { size: _size, session: _session, priority: _priority, sourceScheme: _ss, sourcePort: _sp, partitionKey: _pk, partitionKeyOpaque: _pko, ...rest } = c;
    return rest;
  });
}

/** Cookies go in directly; localStorage needs its origin loaded, so each one is visited once and written through the page. */
async function importState(call: Call, state: StorageState): Promise<void> {
  if (state.cookies.length) await call("Network.setCookies", { cookies: settable(state.cookies) });
  for (const entry of state.origins) {
    if (entry.localStorage.length === 0) continue;
    await call("Page.navigate", { url: entry.origin });
    await new Promise((r) => setTimeout(r, 500));
    const script = `(() => { try { for (const [k, v] of ${JSON.stringify(entry.localStorage.map((i) => [i.name, i.value]))}) localStorage.setItem(k, v); } catch {} })()`;
    await call("Runtime.evaluate", { expression: script, returnByValue: true }).catch(() => undefined);
  }
}

export interface LocalBrowserSession {
  id: string;
  /**
   * Whether this process launched the browser or attached to one another replica launched (D4). An attached
   * handle does not own the browser's life: letting go of it is a detach, and only `end` is a close.
   */
  mode: "open" | "attach";
  navigate(url: string): Promise<PageSnapshot>;
  snapshot(): Promise<PageSnapshot>;
  text(): Promise<string>;
  readResource?(): Promise<{ text: string; canonical: string; status: number; url: string; reportResources?: string[] }>;
  readField(selector: string, origin: string): Promise<string | null>;
  click(target: { ref: string } | { x: number; y: number }): Promise<PageSnapshot>;
  type(text: string, options?: { ref?: string | undefined; submit?: boolean | undefined; clear?: boolean | undefined }): Promise<PageSnapshot>;
  press(key: string): Promise<PageSnapshot>;
  /**
   * Put files into the page, as a person picks them in a file dialog. With a ref, the element is a file input, or
   * a button that opens the dialog. Without one, the dialog the page already opened is answered. Each path is a
   * file on the machine where the browser runs; Chrome reads it from there.
   */
  upload(paths: string[], target?: { ref: string } | undefined): Promise<PageSnapshot>;
  scroll(deltaY: number): Promise<PageSnapshot>;
  screenshot(): Promise<{ data: string; mimeType: "image/jpeg" }>;
  resize(width: number, height: number, mobile: boolean): Promise<void>;
  /** The storage state for these origins, for saving a login. */
  exportState(origins: string[]): Promise<StorageState>;
  /** Every cookie the browser holds, on every site: what the organization's cookie jar is saved from. */
  cookies(): Promise<Array<Record<string, unknown>>>;
  /** The current page's origin, so a login can be saved without the person typing it. */
  currentOrigin(): Promise<string | null>;
  /** The browser's own user agent, with the headless mark removed: what a saved login's device starts from. */
  userAgent(): Promise<string>;
  /** Frames for as long as the subscriber stays; the screencast runs while anybody watches. */
  watch(onFrame: (frame: ScreencastFrame) => void): () => void;
  input(events: InputEvent[]): Promise<void>;
  /**
   * Let go of the handle. For a browser this process launched that is the browser's end; for one it attached to
   * it is a detach — the socket closes and the browser, which another replica may be driving, stays.
   */
  close(): Promise<void>;
  /** The browser's end, whichever process launched it: the deliberate close path and nothing else calls this. */
  end(keepProcess?: boolean): Promise<void>;
  detach(): void;
}

export interface OpenOptions {
  /** A persisted session can reconnect or have tabs on another worker after this socket drops. */
  retainOnDisconnect?: boolean;
  profileId?: string | undefined;
  width: number;
  height: number;
  identity?: BrowserIdentityInput | undefined;
  /**
   * The organization's cookie jar: every cookie its browsers held when they last saved. It goes in after the
   * login's own state, so a browser starts signed in to every site any earlier browser was signed in to.
   */
  cookies?: Array<Record<string, unknown>> | undefined;
  /** The kept profile already holds its own cookies and storage. Nothing is copied into it: copies are older than what it has. */
  warmProfile?: boolean | undefined;
  /**
   * The company's egress proxy (D6), for a browser opened with no saved login or with one that carries no proxy
   * of its own; a login's own proxy wins, because the site tied that login to that address. The same shape as a
   * login's: credentials, if any, are answered to the proxy's challenge and never put on a command line.
   */
  proxyUrl?: string | undefined;
  /** Where this session's browser starts, or started: the environment's launcher (D2). Always named, never assumed. */
  launcher: BrowserLauncher;
}

export function createLocalBrowserHost(deps: LocalBrowserHostDeps) {
  const sessions = new Map<string, LocalBrowserSession>();
  const endpoints = new Map<string, BrowserEndpoint>();
  /**
   * One browser per kept profile, as a person has one browser with many tabs. On 2026-11-19 the person signed in
   * to Google in the sign-in browser of a connection. The Publisher's browser opened two minutes later in another
   * profile, because Chrome locks a profile to one process, and showed the person signed out. Now a second
   * session of the profile is a new tab in the browser that already runs it. The browser ends with its last tab.
   */
  const shared = new Map<string, { launched: LaunchedBrowser; tabs: Set<string> }>();
  const launching = new Map<string, Promise<LaunchedBrowser>>();

  /** A handle on a shared browser for one session: its kill lets go of the tab, and the last one ends the browser. */
  const tabOf = (profileId: string, id: string): LaunchedBrowser => {
    const browser = shared.get(profileId)!;
    browser.tabs.add(id);
    return {
      endpoint: browser.launched.endpoint,
      kill: async () => {
        browser.tabs.delete(id);
        if (browser.tabs.size > 0) return;
        if (shared.get(profileId) === browser) shared.delete(profileId);
        await browser.launched.kill();
      },
    };
  };
  function forgetTab(id: string) {
    for (const [profile, browser] of shared) {
      if (browser.tabs.delete(id) && browser.tabs.size === 0) shared.delete(profile);
    }
  }
  /** Whether other sessions still have tabs in this session's browser. Their tabs must outlive this one. */
  const othersIn = (id: string): boolean => [...shared.values()].some((browser) => browser.tabs.has(id) && browser.tabs.size > 1);

  // A saved login's device is the browser's size: the site fingerprints it, and the window must match the login's.
  const sized = (options: OpenOptions) => (options.identity ? { ...options, width: options.identity.device.width, height: options.identity.device.height } : options);
  const proxyOf = (options: OpenOptions) => {
    const url = options.identity?.proxyUrl ?? options.proxyUrl;
    return url ? new URL(url) : null;
  };

  async function open(id: string, input: OpenOptions): Promise<LocalBrowserSession> {
    if (sessions.has(id)) return sessions.get(id)!;
    const options = sized(input);
    const proxy = proxyOf(options);
    if (input.profileId && shared.has(input.profileId)) {
      // The browser already holds the profile's sign-ins, so nothing is copied in.
      return drive(id, tabOf(input.profileId, id), { ...options, warmProfile: true }, "open");
    }
    const launch = () => input.launcher.launch({ sessionId: id, width: options.width, height: options.height, proxyServer: proxy ? `${proxy.protocol}//${proxy.host}` : undefined, profileId: options.profileId });
    const profile = input.profileId;
    if (!profile) return drive(id, await launch(), options, "open");
    let pending = launching.get(profile);
    const warm = Boolean(pending);
    if (!pending) {
      pending = launch();
      launching.set(profile, pending);
    }
    try {
      const launched = await pending;
      if (!shared.has(profile)) shared.set(profile, { launched, tabs: new Set() });
      return await drive(id, tabOf(profile, id), warm || launched.warmProfile ? { ...options, warmProfile: true } : options, "open");
    } finally {
      if (launching.get(profile) === pending) launching.delete(profile);
    }
  }

  /**
   * The same session over a browser another replica launched (D4): everything `open` does past the launch, on
   * the page that browser already has rather than a new one, and without the login's state, which that browser
   * already holds — importing it again would navigate the page out from under whoever is on it.
   */
  async function attach(id: string, endpoint: BrowserEndpoint, input: OpenOptions): Promise<LocalBrowserSession> {
    if (sessions.has(id)) return sessions.get(id)!;
    if (!input.launcher.reattach) throw new Error(`A browser started by the ${input.launcher.kind} launcher is reachable only from the process that started it`);
    return drive(id, input.launcher.reattach(endpoint), sized(input), "attach");
  }

  type DriveMode = "open" | "attach" | "target";

  async function drive(id: string, launched: LaunchedBrowser, options: OpenOptions, mode: DriveMode): Promise<LocalBrowserSession> {
    let cdp: CdpConnection | undefined;
    let target: string | undefined;
    try {
      cdp = await deps.connect(relayWsUrl(launched.endpoint));
      target = mode === "attach" ? launched.endpoint.targetId : (await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" })).targetId;
      if (!target) throw new Error("The browser's endpoint names no page to attach to");
      return await drivePage(id, launched, options, mode, cdp, target);
    } catch (err) {
      if (cdp && target && mode !== "attach") await cdp.send("Target.closeTarget", { targetId: target }).catch(() => undefined);
      cdp?.close();
      if (mode === "open") await launched.kill().catch(() => undefined);
      throw err;
    }
  }

  async function drivePage(id: string, launched: LaunchedBrowser, options: OpenOptions, mode: DriveMode, cdp: CdpConnection, firstTarget: string): Promise<LocalBrowserSession> {
    const proxy = proxyOf(options);
    /** The page everybody is looking at: the first one, or the newest popup it opened. Every handler below reads these two. */
    let targetId: string = firstTarget;
    let sessionId: string;
    try {
      ({ sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true }));
    } catch (err) {
      if (mode !== "attach") throw err;
      // The page this session was on is gone (closed by the person, or the browser restarted under the same
      // address). Said plainly, with no attempt to pick another page out from under whoever is driving it.
      throw new Error(`The browser no longer has the page this session was on: ${err instanceof Error ? err.message : String(err)}`);
    }
    const call = <T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}) => cdp.send<T>(method, params, sessionId);
    /** What every page this session shows is given before anybody sees it. */
    const preparePage = async (): Promise<void> => {
      await call("Page.enable");
      await call("Runtime.enable");
      await call("DOM.enable");
      await call("DOMStorage.enable").catch(() => undefined);
      await call("Accessibility.enable");
      await call("Emulation.setDeviceMetricsOverride", { width: options.width, height: options.height, deviceScaleFactor: 1, mobile: false });
      /*
       * What the browser says it is.
       *
       * A headless Chromium announces itself as `HeadlessChrome` and its brand list has no Google Chrome in it.
       * Sites that care read both, and a person trying to sign in to their own Google account is told "this
       * browser or app may not be secure" and stopped. The browser is a real Chromium driven by a real person, so
       * it says Chrome and carries the brands Chrome carries. `--disable-blink-features=AutomationControlled`
       * (see `chromium.ts`) is the other half: without it `navigator.webdriver` is true and the answer is the same.
       */
      /*
       * No passkey prompt, and no dialog that cannot be answered.
       *
       * A passkey is a thing the person's own device holds. This browser has none, so a site that offers one puts
       * up a prompt the person cannot satisfy, drawn by the browser rather than the page: it does not appear in
       * the live view, and while it is up Chromium swallows every click, so "Try another way" cannot be pressed
       * either. Telling the site there is no authenticator makes it offer a password instead, which is a thing
       * the person can actually give.
       */
      await call("Page.addScriptToEvaluateOnNewDocument", {
        source: `(() => {
          const credentials = navigator.credentials;
          if (credentials) {
            for (const name of ["get", "create"]) {
              const original = credentials[name] && credentials[name].bind(credentials);
              if (!original) continue;
              credentials[name] = (options) => (options && options.publicKey ? Promise.reject(new DOMException("No authenticator is available here", "NotAllowedError")) : original(options));
            }
          }
          if (window.PublicKeyCredential) {
            window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(false);
            window.PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
          }
        })();`,
      }).catch(() => undefined);

      await call("Page.setInterceptFileChooserDialog", { enabled: true }).catch(() => undefined);
      await deviceOverrides();
      if (proxyAuth || guardRequests) await call("Fetch.enable", { handleAuthRequests: proxyAuth, patterns: [{ urlPattern: "*" }] });
    };
    /*
     * An alert, a confirm or a prompt stops the page until somebody answers it, and nobody can: the live view
     * shows the page, not the browser's own furniture. So they are answered here. A `beforeunload` is accepted,
     * because the navigation it is asking about was asked for; everything else is dismissed.
     */
    cdp.on("Page.javascriptDialogOpening", (event) => {
      if (event.sessionId !== sessionId) return;
      const dialog = event.params as { type?: string };
      void call("Page.handleJavaScriptDialog", { accept: dialog.type === "beforeunload" }).catch(() => undefined);
    });
    /*
     * A file dialog is the operating system's, and a browser with no screen never shows it: on 2026-11-19 the
     * Publisher clicked Select files in YouTube Studio, nothing happened, and it asked the person to upload the
     * video by hand. Paperclip's browser answers the dialog with a path through Playwright, which calls
     * `DOM.setFileInputFiles`. This browser does the same: the dialog is caught, and `upload` answers it.
     */
    let chooser: { backendNodeId: number } | null = null;
    const choosers = new Set<(found: { backendNodeId: number }) => void>();
    cdp.on("Page.fileChooserOpened", (event) => {
      if (event.sessionId !== sessionId) return;
      const opened = { backendNodeId: Number((event.params as { backendNodeId?: number }).backendNodeId) };
      chooser = opened;
      for (const waiter of choosers) waiter(opened);
    });

    const headful = async (userAgent: string, locale: string): Promise<void> => {
      const version = /Chrome\/(\d+)/.exec(userAgent)?.[1] ?? "137";
      await call("Emulation.setUserAgentOverride", {
        userAgent: userAgent.replace(/HeadlessChrome/g, "Chrome"),
        acceptLanguage: locale,
        platform: userAgent.includes("Macintosh") ? "MacIntel" : userAgent.includes("Windows") ? "Win32" : "Linux x86_64",
        userAgentMetadata: {
          brands: [
            { brand: "Chromium", version },
            { brand: "Google Chrome", version },
            { brand: "Not/A)Brand", version: "24" },
          ],
          fullVersion: `${version}.0.0.0`,
          platform: userAgent.includes("Macintosh") ? "macOS" : userAgent.includes("Windows") ? "Windows" : "Linux",
          platformVersion: "",
          architecture: "arm",
          model: "",
          mobile: false,
        },
      }).catch(() => undefined);
    };
    const deviceOverrides = async (): Promise<void> => {
      if (!options.identity) {
        // A browser that does not answer for its own version gets no override; the default is a working browser.
        const said = await cdp.send<{ userAgent?: string }>("Browser.getVersion").catch(() => ({}) as { userAgent?: string });
        if (said.userAgent) await headful(said.userAgent, "en-US,en");
        return;
      }
      // The same device every time: the site fingerprints it, and a login made on one must be used on the same one.
      const d = options.identity.device;
      await headful(d.userAgent, d.locale);
      await call("Emulation.setTimezoneOverride", { timezoneId: d.timezone }).catch(() => undefined);
      await call("Emulation.setLocaleOverride", { locale: d.locale }).catch(() => undefined);
    };
    const proxyAuth = Boolean(proxy && (proxy.username || proxy.password));
    // Every request the page makes is checked, so a redirect or a script cannot reach this computer or a private network.
    const guardRequests = !deps.allowPrivateUrls;
    // Listening before Fetch.enable, so no paused request is missed and left hanging.
    if (proxyAuth || guardRequests) {
      cdp.on("Fetch.requestPaused", (event) => {
        if (event.sessionId !== sessionId) return;
        const p = event.params as { requestId: string; request: { url: string } };
        void (async () => {
          if (!guardRequests || (await requestAllowed(p.request.url, deps.resolveHost))) await call("Fetch.continueRequest", { requestId: p.requestId });
          else await call("Fetch.failRequest", { requestId: p.requestId, errorReason: "AddressUnreachable" });
        })().catch(() => undefined);
      });
    }
    await preparePage();
    const seed = mode === "open" && !options.warmProfile;
    if (options.identity?.state && seed) await importState(call, options.identity.state);
    if (options.cookies?.length && seed) {
      // One cookie the browser refuses fails the whole call; then each goes in alone, and only the bad one is lost.
      await call("Network.setCookies", { cookies: settable(options.cookies) }).catch(async () => {
        for (const cookie of settable(options.cookies!)) await call("Network.setCookies", { cookies: [cookie] }).catch(() => undefined);
      });
    }
    // The proxy's credentials, whether the login's or the company's (D6): answered when the proxy asks, over the
    // session, so they are never an argument. Outside the identity block because a company proxy applies to a
    // browser with no login at all.
    if (proxy && proxyAuth) {
      cdp.on("Fetch.authRequired", (event) => {
        if (event.sessionId !== sessionId) return;
        const p = event.params as { requestId: string; authChallenge: { source: string } };
        // A URL's userinfo is percent-encoded by the parser, so it is decoded back for the proxy; a stray `%`
        // in a hand-written address would make that decode throw, inside an event handler nothing catches,
        // and it is sent as written instead.
        const plain = (part: string) => {
          try {
            return decodeURIComponent(part);
          } catch {
            return part;
          }
        };
        const response = p.authChallenge.source === "Proxy" ? { response: "ProvideCredentials", username: plain(proxy.username), password: plain(proxy.password) } : { response: "Default" };
        void call("Fetch.continueWithAuth", { requestId: p.requestId, authChallengeResponse: response }).catch(() => undefined);
      });
    }
    let refs = new Map<string, number>();
    const watchers = new Set<(frame: ScreencastFrame) => void>();
    let casting = false;
    let closed = false;

    /** The last frame seen, so a watcher that joins a page which is not repainting still gets to see it. */
    let lastFrame: ScreencastFrame | null = null;
    let lastFrameAt = 0;

    /** The newest frame that has not gone out yet, and the timer that will send it. */
    let pendingFrame: ScreencastFrame | null = null;
    let sending: ReturnType<typeof setTimeout> | null = null;
    const deliver = () => {
      sending = null;
      const frame = pendingFrame;
      pendingFrame = null;
      if (!frame) return;
      lastFrame = frame;
      for (const w of watchers) w(frame);
    };

    /**
     * The page is laid out at the size that is actually captured.
     *
     * Chromium draws the page at one size and streams the window's content area, which is shorter: a page of
     * 1280x800 arrives as a frame of 1280x661. The live view then shows the top five sixths of the page and
     * scales the person's clicks by the frame, so every click lands a fifth of the way too high and a button
     * near the bottom — Next, Try another way — can be neither seen nor pressed. Telling the page to be the
     * size of the picture makes the two the same thing, and a click lands where it was aimed.
     */
    let viewportMatched = false;
    const matchViewport = (width: number, height: number): void => {
      if (viewportMatched || width === 0 || height === 0) return;
      viewportMatched = true;
      if (width === options.width && height === options.height) return;
      void call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }).catch(() => undefined);
    };

    cdp.on("Page.screencastFrame", (event) => {
      if (event.sessionId !== sessionId) return;
      const p = event.params as { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } };
      matchViewport(p.metadata.deviceWidth, p.metadata.deviceHeight);
      // Acknowledged at once, whatever happens next: Chromium stops sending frames until the last one is taken.
      void call("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => undefined);
      lastFrameAt = Date.now();
      pendingFrame = { data: p.data, width: p.metadata.deviceWidth, height: p.metadata.deviceHeight };
      if (!sending) sending = setTimeout(deliver, FRAME_EVERY_MS);
    });

    /**
     * The page as it was last painted, for a watcher that has just arrived.
     *
     * Only ever a frame the screencast produced. A screenshot taken alongside it is a second source of
     * pictures, and the two do not agree on the size of the page: Chromium casts the content area and reports
     * the whole window, so a view fed by both flips between two sizes and the page appears to flash between a
     * desktop and a phone. Starting the cast is what produces the first frame, which is a tenth of a second.
     */
    const currentFrame = (): ScreencastFrame | null => lastFrame;

    const settle = (ms = 300) => new Promise<void>((r) => setTimeout(r, ms));
    const loaded = () =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          off();
          resolve();
        }, NAVIGATE_TIMEOUT_MS);
        const off = cdp.on("Page.loadEventFired", (event) => {
          if (event.sessionId !== sessionId) return;
          clearTimeout(timer);
          off();
          resolve();
        });
      });

    const snapshot = async (): Promise<PageSnapshot> => {
      const [{ nodes }, info] = await Promise.all([
        call<{ nodes: AxNode[] }>("Accessibility.getFullAXTree"),
        call<{ result: { value?: unknown } }>("Runtime.evaluate", { expression: "JSON.stringify({ url: location.href, title: document.title })", returnByValue: true }),
      ]);
      const rendered = renderAxTree(nodes);
      refs = rendered.refs;
      const page = (() => {
        try {
          return JSON.parse(String(info.result.value ?? "{}")) as { url?: string; title?: string };
        } catch {
          return {};
        }
      })();
      return { url: page.url ?? "about:blank", title: page.title ?? "", tree: rendered.tree, ...(chooser ? { fileChooser: true } : {}) };
    };
    const centerOf = async (ref: string): Promise<{ x: number; y: number }> => {
      const backendNodeId = refs.get(ref);
      if (backendNodeId === undefined) throw new Error(`No element on the page has ref ${ref}; take a fresh snapshot with browser_status`);
      await call("DOM.scrollIntoViewIfNeeded", { backendNodeId }).catch(() => undefined);
      const { model } = await call<{ model: { content: number[] } }>("DOM.getBoxModel", { backendNodeId });
      const q = model.content;
      return { x: (q[0]! + q[2]! + q[4]! + q[6]!) / 4, y: (q[1]! + q[3]! + q[5]! + q[7]!) / 4 };
    };
    const clickAt = async (x: number, y: number) => {
      await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
      await call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    };
    const keyEvent = async (type: "keyDown" | "keyUp", key: string, code: string, modifiers = 0, commands: readonly string[] = []) => {
      // A key pressed with Control or Meta types no text: it is a shortcut.
      const text = type === "keyDown" && (modifiers & (MODIFIERS.Control | MODIFIERS.Meta)) === 0 ? (KEY_TEXT[key] ?? (key.length === 1 ? key : undefined)) : undefined;
      await call("Input.dispatchKeyEvent", { type, key, code, modifiers, ...(VIRTUAL_KEYS[key] !== undefined ? { windowsVirtualKeyCode: VIRTUAL_KEYS[key], nativeVirtualKeyCode: VIRTUAL_KEYS[key] } : {}), ...(text ? { text, unmodifiedText: text } : {}), ...(type === "keyDown" && commands.length ? { commands } : {}) });
    };
    /** One key or a combination such as Control+a or Shift+Home, pressed and released. */
    const pressKeys = async (combo: string) => {
      const parts = combo.length > 1 && combo.includes("+") ? combo.split("+") : [combo];
      const key = parts.pop()!;
      let modifiers = 0;
      for (const part of parts) {
        const bit = MODIFIERS[part as keyof typeof MODIFIERS];
        if (bit === undefined) throw new Error(`${part} is not a modifier. Use Control, Meta, Alt or Shift`);
        modifiers |= bit;
      }
      const code = key === " " ? "Space" : key.length === 1 ? `Key${key.toUpperCase()}` : key;
      // Chrome with no screen runs no editing shortcut from a key event alone, so the event names the command too.
      const command = modifiers & (MODIFIERS.Control | MODIFIERS.Meta) ? EDIT_COMMANDS[key.toLowerCase()] : undefined;
      await keyEvent("keyDown", key, code, modifiers, command ? [command] : []);
      await keyEvent("keyUp", key, code, modifiers);
    };

    /** Drop the handle without touching the browser: the socket closes, the maps forget, nothing is killed. */
    const detach = (): void => {
      if (closed) return;
      closed = true;
      sessions.delete(id);
      endpoints.delete(id);
      forgetTab(id);
      cdp.close();
    };
    /** The browser's end: ask it to close, drop the socket, and kill what launched it (a process, or a relay session). */
    const end = async (keepProcess = false): Promise<void> => {
      if (closed) return;
      closed = true;
      sessions.delete(id);
      endpoints.delete(id);
      try {
        // A browser that other sessions use loses only this session's tab.
        if (keepProcess || othersIn(id)) await Promise.all(shown.map((targetId) => cdp.send("Target.closeTarget", { targetId }).catch(() => undefined)));
        else await Promise.race([cdp.send("Browser.close"), settle(2000)]);
      } catch {
        // The process is killed below either way.
      }
      cdp.close();
      if (keepProcess) forgetTab(id);
      else await launched.kill();
    };

    const session: LocalBrowserSession = {
      id,
      mode: mode === "target" ? "attach" : mode,
      async navigate(url) {
        const target = deps.allowPrivateUrls ? new URL(url) : assertPublicHttpUrl(url);
        if (!deps.allowPrivateUrls && !(await isPublicDestination(target, deps.resolveHost))) throw new Error("That address is on a private network, not on the web");
        const done = loaded();
        await call("Page.navigate", { url: target.href });
        await done;
        await settle();
        return snapshot();
      },
      snapshot,
      async readField(selector, origin) {
        const expression = `(() => {
          if (location.origin !== ${JSON.stringify(origin)}) return null;
          const nodes = document.querySelectorAll(${JSON.stringify(selector)});
          if (nodes.length !== 1) return null;
          const node = nodes[0];
          return node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : node.innerText;
        })()`;
        const { result } = await call<{ result: { value?: unknown } }>("Runtime.evaluate", { expression, returnByValue: true });
        return typeof result.value === "string" ? result.value : null;
      },
      async readResource() {
        const expression = `({
          text: (document.body?.innerText ?? "").slice(0, ${PAGE_TEXT_MAX}),
          url: location.href,
          canonical: document.querySelector('head link[rel="canonical"]')?.href ?? "",
          status: performance.getEntriesByType("navigation")[0]?.responseStatus ?? 0
        })`;
        const { result } = await call<{ result: { value: { text: string; url: string; canonical: string; status: number } } }>(
          "Runtime.evaluate", { expression, returnByValue: true });
        const page = result.value;
        const report = reportAt(page.url);
        if (report && page.status >= 200 && page.status < 300) {
          const readSession = sessionId;
          type FrameTree = { frameTree: { frame: { id: string; loaderId: string; url: string; urlFragment?: string } } };
          const frame = async () => (await call<FrameTree>("Page.getFrameTree")).frameTree.frame;
          const before = await frame();
          if (before.url + (before.urlFragment ?? "") === page.url) {
            const { nodes } = await call<{ nodes: AxNode[] }>("Accessibility.getFullAXTree", { frameId: before.id });
            const after = await frame();
            if (sessionId === readSession && before.id === after.id && before.loaderId === after.loaderId &&
              after.url + (after.urlFragment ?? "") === page.url) {
              return { ...page, reportResources: findReportResources(page.url, nodes, report) };
            }
          }
        }
        return page;
      },
      async text() {
        const { result } = await call<{ result: { value?: unknown } }>("Runtime.evaluate", { expression: "document.body ? document.body.innerText : ''", returnByValue: true });
        return String(result.value ?? "").slice(0, PAGE_TEXT_MAX);
      },
      async click(target) {
        const at = "ref" in target ? await centerOf(target.ref) : target;
        await clickAt(at.x, at.y);
        await settle(500);
        return snapshot();
      },
      async type(text, options = {}) {
        if (options.ref) {
          const at = await centerOf(options.ref);
          await clickAt(at.x, at.y);
          await settle(100);
        }
        if (options.clear) {
          await pressKeys("Control+a");
          await pressKeys("Backspace");
        }
        await call("Input.insertText", { text });
        if (options.submit) {
          await keyEvent("keyDown", "Enter", "Enter");
          await keyEvent("keyUp", "Enter", "Enter");
          await settle(800);
        } else await settle(200);
        return snapshot();
      },
      async upload(paths, target) {
        let input = target ? null : chooser;
        if (target) {
          const backendNodeId = refs.get(target.ref);
          if (backendNodeId === undefined) throw new Error(`No element on the page has ref ${target.ref}; take a fresh snapshot with browser_status`);
          const { node } = await call<{ node: { nodeName?: string; attributes?: string[] } }>("DOM.describeNode", { backendNodeId });
          const attributes = node.attributes ?? [];
          const typeAt = attributes.indexOf("type");
          const fileInput = node.nodeName === "INPUT" && typeAt >= 0 && attributes[typeAt + 1] === "file";
          if (fileInput) input = { backendNodeId };
          else {
            // A button that opens the dialog: click it and take the dialog it opens.
            chooser = null;
            const opened = new Promise<{ backendNodeId: number } | null>((resolve) => {
              const waiter = (found: { backendNodeId: number }) => {
                choosers.delete(waiter);
                resolve(found);
              };
              choosers.add(waiter);
              setTimeout(() => {
                choosers.delete(waiter);
                resolve(null);
              }, 5000);
            });
            const at = await centerOf(target.ref);
            await clickAt(at.x, at.y);
            input = await opened;
            if (!input) throw new Error(`Clicking ${target.ref} opened no file dialog. Give the ref of the button that opens it, or of the file input`);
          }
        }
        if (!input) throw new Error("No file dialog is open. Give the ref of the button that opens it, or of the file input");
        await call("DOM.setFileInputFiles", { files: paths, backendNodeId: input.backendNodeId });
        chooser = null;
        await settle(1000);
        return snapshot();
      },
      async press(key) {
        await pressKeys(key);
        await settle(400);
        return snapshot();
      },
      async scroll(deltaY) {
        await call("Input.dispatchMouseEvent", { type: "mouseWheel", x: options.width / 2, y: options.height / 2, deltaX: 0, deltaY });
        await settle(300);
        return snapshot();
      },
      async screenshot() {
        const { data } = await call<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 70 });
        return { data, mimeType: "image/jpeg" };
      },
      async resize(width, height, mobile) {
        await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
      },
      async exportState(origins) {
        const hosts = origins.map((o) => new URL(o).hostname.toLowerCase());
        const { cookies } = await call<{ cookies: Array<Record<string, unknown>> }>("Network.getAllCookies");
        const kept = cookies.filter((c) => {
          const domain = String(c.domain ?? "").toLowerCase().replace(/^\./, "");
          return hosts.some((h) => h === domain || h.endsWith(`.${domain}`) || domain.endsWith(`.${h}`));
        });
        const stores: StorageState["origins"] = [];
        for (const origin of origins) {
          const securityOrigin = new URL(origin).origin;
          try {
            const { entries } = await call<{ entries: Array<[string, string]> }>("DOMStorage.getDOMStorageItems", { storageId: { securityOrigin, isLocalStorage: true } });
            if (entries.length) stores.push({ origin: securityOrigin, localStorage: entries.map(([name, value]) => ({ name, value })) });
          } catch {
            // An origin never visited has no storage area; nothing to keep.
          }
        }
        return { cookies: kept, origins: stores };
      },
      async cookies() {
        const { cookies } = await call<{ cookies?: Array<Record<string, unknown>> }>("Network.getAllCookies");
        return cookies ?? [];
      },
      async userAgent() {
        const { userAgent } = await cdp.send<{ userAgent?: string }>("Browser.getVersion");
        return (userAgent ?? "").replace(/HeadlessChrome/g, "Chrome");
      },
      async currentOrigin() {
        const { result } = await call<{ result: { value?: unknown } }>("Runtime.evaluate", { expression: "location.origin", returnByValue: true });
        const value = String(result.value ?? "");
        return /^https?:\/\//.test(value) ? value : null;
      },
      watch(onFrame) {
        watchers.add(onFrame);
        // Whoever joins sees the page at once, rather than waiting for it to repaint.
        const held = currentFrame();
        if (held) onFrame(held);
        if (!casting) {
          casting = true;
          void call("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1920, maxHeight: 1200, everyNthFrame: 1 }).catch((err: Error) => deps.log.warn("screencast could not start", { sessionId: id, message: err.message }));
        }
        /*
         * The screencast is not something to depend on alone.
         *
         * Chromium sends frames only while the page paints, and it stops sending altogether if an
         * acknowledgement is lost. The second of those leaves a viewer looking at a picture that is no longer
         * true, typing into a page that appears dead. So a cast that has gone quiet for a while is started
         * again, which costs one frame and keeps every frame coming from the one source: a screenshot taken
         * alongside the cast is a second source, and two sources that differ by a pixel make the view flash.
         */
        const heartbeat = setInterval(() => {
          if (!casting || Date.now() - lastFrameAt < QUIET_FRAME_MS) return;
          void call("Page.stopScreencast")
            .then(() => call("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1920, maxHeight: 1200, everyNthFrame: 1 }))
            .catch(() => undefined);
        }, QUIET_FRAME_MS);
        return () => {
          clearInterval(heartbeat);
          watchers.delete(onFrame);
          if (watchers.size === 0 && casting) {
            casting = false;
            void call("Page.stopScreencast").catch(() => undefined);
          }
        };
      },
      /**
       * The person's mouse and keyboard, sent and not waited for.
       *
       * Chromium answers an input command only once the page has handled it, and a page can take most of a
       * second to do that, or never answer at all. Waiting for each one put the person's own typing behind a
       * renderer that was busy: every event timed out after thirty seconds, each one queued behind the last,
       * and the browser stopped taking keys and clicks alike. Nobody needs that answer. The events go out on
       * the one socket in the order they were made, which is the only thing that matters, and a failure is
       * logged rather than waited for.
       */
      async input(events) {
        for (const e of events) {
          const sent =
            e.type === "mouse"
              ? call("Input.dispatchMouseEvent", {
                  type: e.kind === "down" ? "mousePressed" : e.kind === "up" ? "mouseReleased" : "mouseMoved",
                  x: e.x,
                  y: e.y,
                  // A move carries the button only while one is held: that is a drag, and a move that said "none"
                  // in the middle of a click told the page the button had come up elsewhere, so the click was lost.
                  button: e.kind === "move" ? (e.button ?? "none") : (e.button ?? "left"),
                  buttons: e.kind === "up" ? 0 : BUTTON_BITS[e.button ?? (e.kind === "down" ? "left" : "none")] ?? 0,
                  clickCount: e.kind === "move" ? 0 : (e.clickCount ?? 1),
                })
              : e.type === "wheel"
                ? call("Input.dispatchMouseEvent", { type: "mouseWheel", x: e.x, y: e.y, deltaX: e.deltaX, deltaY: e.deltaY })
                : e.type === "key"
                  ? keyEvent(e.kind === "down" ? "keyDown" : "keyUp", e.key, e.code, e.modifiers ?? 0)
                  : call("Input.insertText", { text: e.text });
          void sent.catch((err: unknown) => deps.log.debug("a browser did not take an input event", { sessionId: id, message: err instanceof Error ? err.message : String(err) }));
        }
      },
      // An attached handle lets go; only the one that launched the browser ends it by letting go.
      close: mode === "open" ? end : async () => detach(),
      end,
      detach,
    };
    /*
     * A popup is the page.
     *
     * On 2026-11-19 Google asked "Verify it's you" in YouTube Studio. Its Next button opened the sign-in in a new
     * window. The live view stayed on Studio, so the person pressed Next and nothing seemed to happen. Now a page
     * that another page opens becomes the page everybody sees and drives. When it closes, the page that opened
     * it comes back.
     */
    const shown: string[] = [firstTarget];
    const show = async (next: string): Promise<void> => {
      const before = sessionId;
      const attached = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId: next, flatten: true });
      targetId = next;
      sessionId = attached.sessionId;
      refs = new Map();
      chooser = null;
      viewportMatched = false;
      await preparePage().catch((err: Error) => deps.log.warn("a page the browser opened could not be prepared", { sessionId: id, message: err.message }));
      if (casting) void call("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1920, maxHeight: 1200, everyNthFrame: 1 }).catch(() => undefined);
      endpoints.set(id, { ...launched.endpoint, targetId });
      void cdp.send("Target.detachFromTarget", { sessionId: before }).catch(() => undefined);
    };
    // Turning discovery on reports every page already open before it answers. Those are not new, and none is followed.
    const known = new Set<string>();
    let discovering = true;
    cdp.on("Target.targetCreated", async (event) => {
      if (event.sessionId) return;
      const info = (event.params as { targetInfo?: { targetId: string; type: string; openerId?: string } }).targetInfo;
      if (!info) return;
      if (discovering) {
        known.add(info.targetId);
        return;
      }
      if (info.type !== "page" || known.has(info.targetId) || shown.includes(info.targetId)) return;
      known.add(info.targetId);
      // A page another page of a shared browser opened belongs to the session that shows that page.
      if (info.openerId && !shown.includes(info.openerId)) return;
      if (!info.openerId) return;
      shown.push(info.targetId);
      void show(info.targetId).catch((err: Error) => deps.log.warn("a page the browser opened could not be shown", { sessionId: id, message: err.message }));
    });
    cdp.on("Target.targetDestroyed", (event) => {
      if (event.sessionId) return;
      const gone = String((event.params as { targetId?: string }).targetId ?? "");
      const at = shown.indexOf(gone);
      if (at <= 0) return;
      shown.splice(at, 1);
      const back = shown.at(-1);
      if (gone === targetId && back) void show(back).catch(() => undefined);
    });
    await cdp.send("Target.setDiscoverTargets", { discover: true }).catch(() => undefined);
    discovering = false;

    cdp.onClose(() => {
      if (closed) return;
      closed = true;
      sessions.delete(id);
      endpoints.delete(id);
      forgetTab(id);
      if (mode !== "open" || options.retainOnDisconnect) {
        // This replica's socket, not the browser: whoever launched it, or the row and the vault, still has it.
        deps.log.info("the socket to a browser this process attached to closed; the browser stays", { sessionId: id });
        return;
      }
      void launched.kill().catch(() => undefined);
      deps.log.warn("the browser went away", { sessionId: id });
    });
    sessions.set(id, session);
    // The page's id rides the endpoint (D4), so a replica attaches to this page and not to a guess.
    endpoints.set(id, { ...launched.endpoint, targetId });
    return session;
  }

  return {
    open,
    attach,
    openTarget(id: string, endpoint: BrowserEndpoint, options: OpenOptions) {
      if (!options.launcher.reattach) throw new Error("The browser endpoint cannot be attached");
      const launched = options.launcher.reattach(endpoint);
      return drive(id, launched, { ...sized(options), warmProfile: true }, "target");
    },
    /** This machine's own launcher, for the `Local` environment to be answered with; null where it has none. */
    launcher: deps.launcher ?? null,
    get(id: string): LocalBrowserSession | null {
      return sessions.get(id) ?? null;
    },
    /** Where the session's browser is reachable, for the row to keep; null once it is closed or never opened here. */
    endpointOf(id: string): BrowserEndpoint | null {
      return endpoints.get(id) ?? null;
    },
    /** Whether a browser of this process runs in the kept profile now. A new session of it is a tab in that browser. */
    runs(profileId: string): boolean {
      return shared.has(profileId);
    },
    /** The kept profiles where this instance's own browsers run: the launcher's, since only it knows where that is. */
    async profiles(): Promise<string[]> {
      return deps.launcher?.profiles ? deps.launcher.profiles() : [];
    },
    detachAll(): void {
      for (const session of sessions.values()) session.detach();
    },
    /** Shutdown: what this process launched is ended; what it merely attached to is let go of and keeps running. */
    async closeAll(): Promise<void> {
      await Promise.all([...sessions.values()].map((s) => (s.mode === "open" ? s.end() : s.close()).catch(() => undefined)));
    },
  };
}
export type LocalBrowserHost = ReturnType<typeof createLocalBrowserHost>;
