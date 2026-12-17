import { browserVerificationScope } from "./browser-verification-scope";
import { browserDelivery } from "./browser-delivery";
import { findAgent } from "../repos/agents";
import { browserReadObservation } from "./access-observations";
import { grantedClaims } from "./trust";
import { probeBrowserProfiles } from "./browser-processes";
import type { WakeService } from "./wakes";
import { hostname } from "node:os";
import { BrowserCapacityWait, registerBrowserWait, wakeBrowserWaiters, reservedBrowserProfiles, consumeBrowserWait } from "./browser-capacity";
import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { and, asc, desc, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { agents, businessFunctions, routineRuns, routines, evidenceTypeVersions, finalStagePolicies, deliverableTypes, browserIdentities, browserInstances, browserRuns, browserSessions, browserSettings, environmentLeases, newId, runs, taskActivity, tasks, toolConnections, type Database, type Executor } from "@hindsightai/db";
import { BROWSER_IDLE_MS, BROWSER_VIEWPORT_PRESETS, HOSTED_BROWSER_TOOL_NAMES, LOCAL_BROWSER_TOOL_NAMES, type HostedBrowserToolName, type LocalBrowserToolName, type BrowserControl, type CompanyBrowserEgress, type BrowserDevice, type BrowserIdentity, type BrowserIdentityCreate, type BrowserIdentityPatch, type BrowserInputEvent, type BrowserProvider, type BrowserRunStatus, type BrowserSaveLogin, type BrowserSessionStatus, type BrowserSettings, type BrowserSignIn, type BrowserView, type BrowserViewer, type BrowserViewportPreset, type CompanyBrowser, type BrowserOpen, type TaskBrowser } from "@hindsightai/shared";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { McpSession, McpToolDescriptor } from "../mcp/client";
import { findCompanyById, lockCompany, settingsOf, updateCompany } from "../repos/companies";
import { mailVisibleTo } from "../repos/mail-recipient";
import { recordBrowserSignIn } from "../repos/request-threads";
import { insertActivity } from "../repos/task-activity";
import type { ToolConnectionRow } from "../repos/tool-connections";
import { BrowserUseError, cdpUrlOf, costCap, createBrowserUseClient, sanitizeProviderText, viewerUrlOf, type BrowserUseClient, type BrowserUseRequest } from "./browser-use-cloud";
import { createDesktopStreams, sendDesktopInput, type DesktopRelay } from "./browser-desktop";
import { createRelayLauncher, ProfileInUseError, type BrowserEndpoint, type BrowserLauncher, type RelayFetch } from "./browser-launcher";
import { recordRuntimeFault } from "../repos/runs";
import { browserScopeOfCaller, browserScopeOfTask, hostedProfileScope, loginInScope, resolveBrowserProfile } from "../repos/browser-scope";
import { assertPublicHttpUrl } from "./browser-local";
import type { BrowserIdentityInput, LocalBrowserHost, LocalBrowserSession, OpenOptions, PageSnapshot, ScreencastFrame, StorageState } from "./browser-local";
import { messageOf, type EnvironmentService } from "./environments";
import type { TaskService } from "./tasks";
import type { CostService } from "./costs";
import type { SecretsService } from "./secrets";
import type { ApprovedUpload, PublishFileGuard } from "./publish-file";
import type { SlotCaller } from "./tool-runtime";

/**
 * Browsers: a browser an agent drives on a task, which a person can watch and take over.
 *
 * Part 1 of the initiative Chris called one of the most important features for both versions: Browser Use
 * Cloud. The connection holds the key; the agent gets seven tools through the same
 * catalogue, profile and policy as every other connection's (`browser_start`, `browser_status`,
 * `browser_continue`, `browser_cancel`, `browser_end`, `browser_sessions`, `browser_profiles`); the
 * provider's hosted agent drives a hosted Chrome; and the task's Browser tab shows the live view, where the
 * person can click, type and sign in while the agent carries on.
 *
 * Three rules hold throughout:
 *   - The live-view URL carries a viewer credential. It is answered to the tab that asked and kept in that
 *     tab's memory; it is never stored, logged, or put in a thread. The agent is told it may not ask for it.
 *   - A browser nobody is watching closes after ten minutes idle. Presence from the tab renews that; "Keep
 *     open" waives it; the provider's own lifetime is never extended from here.
 *   - What a run costs is learned from the provider and written to the cost ledger as it is learned, so the
 *     budget that caps the company's spend caps this too, and the cap travels into the provider as the most
 *     one run may cost.
 */
export interface BrowserServiceDeps {
  distributed?: boolean | undefined;
  ticketKey?: string | null | undefined;
  db: Database;
  log: Logger;
  costs: Pick<CostService, "create">;
  /** The connection's key for the profile list, and the vault a saved login's state and proxy live in. */
  secrets: Pick<SecretsService, "resolveForTool" | "put" | "readValue" | "remove">;
  /** For the company's sign-in task, where a person signs an identity in through the live view. */
  tasks?: Pick<TaskService, "createWithin"> | undefined;
  /** How requests reach Browser Use Cloud; a test is the provider. */
  request: BrowserUseRequest;
  /** A CDP command against a hosted browser, for resizing. Injected so a test need not open a socket. */
  cdp?: ((url: URL, method: string, params: Record<string, unknown>) => Promise<unknown>) | undefined;
  apiBaseUrl?: string | undefined;
  /** Part 2: the host that drives a self-hosted browser over CDP. Absent only in tests that never open one. */
  local?: LocalBrowserHost | undefined;
  /**
   * Where a browser runs (D2) and the lease it runs under (D3): the agent's environment, or the company's default
   * for a person's own flows. Every open goes through `acquireForBrowser` and every close through
   * `releaseForBrowser`, so there is no branch on the driver anywhere in this file.
   */
  environments: Pick<EnvironmentService, "acquireForBrowser" | "releaseForBrowser" | "browserLeaseStatus" | "renewBrowserLease">;
  /** MYORGA-818: which files an upload puts into the page. Absent: the paths as given. */
  publishFile?: PublishFileGuard | undefined;
  /**
   * The instance relay's bearer token (D4): what a replica reaches a browser behind `FLYWHEEL_BROWSER_RELAY_URL` with
   * when the row's endpoint names no token of its own. A pod's relay token travels in the endpoint instead.
   */
  relayToken?: string | undefined;
  /** How a replica's relay launcher makes its requests; a test records them. Defaults to `fetch`. */
  relayFetch?: RelayFetch | undefined;
  /** Where the web reaches this server's API, for the self-hosted live view's address. */
  apiPrefix?: string | undefined;
  /**
   * Where a browser can reach this server, for the live socket.
   *
   * The web app proxies ordinary calls through its own origin, and a proxy of that kind cannot carry a socket
   * upgrade. So the live view is told the server's own address and connects to it directly. Unset means the
   * server is served from the page's origin, and a path is enough.
   */
  publicUrl?: string | undefined;
  wakes: Pick<WakeService, "enqueue">;
}

/** Part E, Task E5: what an agent reads when a person's watched browser holds the profile. */
export const PERSON_HOLDS_PROFILE = "The boss has this browser open now. Wait for the boss to close it.";
/** Part E, Task E5: what an agent reads when a process the server could not free holds the profile. */
const FOREIGN_BROWSER_HOST = "This browser runs on another host. Route this request to its host or use a browser relay for access across hosts.";

export const PROFILE_HELD = "Another process holds this browser profile. The server records this fault. Do not ask the boss.";

/** A tab that pinged within this time watches the browser. The web pings once a minute. */
const WATCH_MS = 3 * 60_000;
/** A browser with no stored watch time counts as watched for this long after the server starts. */
const UNKNOWN_WATCH_MS = 10 * 60_000;
/** A browser nobody used for this long is idle, and a start at the limit may close it. */
const IDLE_FOR_LIMIT_MS = 2 * 60_000;


/** The organization's browser limit is reached. Thrown inside the start's transaction and caught outside it. */
class AtTheLimit extends Error {
  constructor(readonly profileId: string, message: string) { super(message); }
}

/**
 * How often a person's sign-in browser saves its login and looks for a finished sign-in. A restart kills the browser before a close can save it.
 * On 2026-11-18 a person signed in to Google, the server updated, and the sign-in was lost.
 */
const SIGN_IN_SAVE_MS = 15_000;

type SessionRow = typeof browserSessions.$inferSelect;
type RunRow = typeof browserRuns.$inferSelect;
type InstanceRow = typeof browserInstances.$inferSelect;

const LIVE: BrowserSessionStatus[] = ["starting", "running", "idle", "stopping"];
const TERMINAL_RUN: BrowserRunStatus[] = ["completed", "failed", "cancelled"];
const POLL_MS = 5000;
/**
 * How long a `starting` self-hosted row is left alone by the sweep. The row is written before the browser is
 * launched (so its lease has a session to point at), and the sweep reads "no handle" as "gone" — which, for a
 * launch still in flight, it is not. A row still `starting` after this is a process that died mid-open.
 *
 * Ten minutes, because the longest a launch can legitimately take is a sandbox provider's startup budget — the
 * Kubernetes default is 120 seconds and an operator can set it higher — plus the relay's own 20 seconds for
 * Chromium, and a grace shorter than the budget would have the sweep close a browser that is still on its way.
 * A launch that lands after the sweep gave up finds its row closed and its lease released, and ends itself.
 */
const STARTING_GRACE_MS = 10 * 60_000;
/** The header the direct-connect method binds the key at; what `credentials` carries into a session. */
const KEY_HEADER = "headers.X-Browser-Use-API-Key";

/** The self-hosted connection's address: not a server, a marker the direct-connect card writes. */
export const LOCAL_BROWSER_URL = "flywheel://browser";
/**
 * Which browser a connection is, read from the one field that says so.
 *
 * Module scope and exported, because it is the answer to "is this the company's browser?" and that question is
 * asked outside this service too — P10b's access requests resolve the browser door with it, and a second copy of
 * the two URLs would be a second place to forget one. Null for a connection that is not a browser at all.
 */
export function providerOf(row: Pick<ToolConnectionRow, "config">): BrowserProvider | null {
  const url = String(row.config.url ?? "");
  if (url.startsWith("https://api.browser-use.com")) return "browser_use_cloud";
  if (url === LOCAL_BROWSER_URL) return "self_hosted";
  return null;
}
/** Which browser one connection is, by its id. Null for a connection that is not a browser, or that is gone. */
export async function providerOfConnection(db: Executor, companyId: string, connectionId: string): Promise<BrowserProvider | null> {
  const [row] = await db.select({ config: toolConnections.config }).from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId))).limit(1);
  return row ? providerOf(row) : null;
}
/** One URL as its origin, or null for text that is not a URL. Two origins are compared through this. */
export function originOrNull(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
const Ref = z.string().regex(/^e\d{1,4}$/, "a ref looks like e12");
const LocalStartArgs = z.object({ url: z.string().url().optional(), identityId: z.string().min(1).max(200).optional(), profileId: z.string().min(1).max(200).optional() });
/** Landing on one of these after loading an identity's check URL means the login has lapsed. */
const REQUEST_SIGN_IN = "Use request_access with the service origin, the account, what you saw in seenInBrowser, and a message explaining why the boss should sign in. This adds a Sign in action to the inbox message.";
const REFER_SIGN_IN = "Block the task for the team lead with needsPerson false. Include the site, account and reason so the lead can send the sign-in request.";
const BROWSER_SIGN_IN_HANDOFF = `If the work requires signing in: ${REQUEST_SIGN_IN} If request_access is unavailable: ${REFER_SIGN_IN}`;

const SIGN_IN_URL_PATTERNS = [/accounts\.google\.com/i, /\/login\b/i, /\/signin\b/i, /\/sign-in\b/i, /\/i\/flow\/login/i, /login\.microsoftonline\.com/i, /\/accounts\/login/i, /\/auth\//i, /\/checkpoint\//i, /\/oauth\//i];
/**
 * A control that only a signed-in page shows: the account button, the avatar, Sign out. The name must start
 * with it, so a video called "How to log out" is not one.
 */
const ACCOUNT_SHOWN = /- (?:link|button|img|menuitem) "(?:(?:sign out|log out|logout|your account|account menu|google account|manage your google account|switch account|your profile|view profile|avatar)\b[^"]*|account|my account)"/i;
const SIGN_IN_OFFERED = /- (?:link|button) "(?:sign in|log in|login|sign up or log in)"/i;
/** The page asks for a sign-in: a sign-in address, or a Sign in link or button near the top. */
function asksToSignIn(url: string, tree: string): boolean {
  return SIGN_IN_URL_PATTERNS.some((p) => p.test(url)) || SIGN_IN_OFFERED.test(tree.split("\n").slice(0, 80).join("\n"));
}
/**
 * Did the login hold? The URL the page is on, then the page: signed in only when the page shows an account.
 *
 * On 2026-11-24 the sign-in browser said "You are signed in to YouTube Channel. You are done." over a blank page.
 * youtube.com then showed a Sign in button. A page with no Sign in button counted as signed in, and so did a
 * "Create" button. A blank page, a page still loading and a page with its Sign in button further down show no
 * account, so none of them is signed in now.
 */
export function judge(url: string, tree: string): { status: "signed_in" | "needs_sign_in" | "unknown"; detail: string } {
  if (SIGN_IN_URL_PATTERNS.some((p) => p.test(url))) return { status: "needs_sign_in", detail: `Landed on a sign-in page: ${new URL(url).hostname}` };
  if (ACCOUNT_SHOWN.test(tree.split("\n").slice(0, 80).join("\n"))) return { status: "signed_in", detail: "The page shows an account" };
  if (asksToSignIn(url, tree)) return { status: "needs_sign_in", detail: "The page offers a sign-in and nothing of an account" };
  return { status: "unknown", detail: "The page shows nothing of an account" };
}
/** The last two labels of a host: studio.youtube.com and www.youtube.com are one site. */
const siteOf = (host: string) => host.split(".").slice(-2).join(".");
/**
 * The page asks for a sign-in to this login's site: the site itself shows a Sign in, or a sign-in page will
 * go back to the site after. A blank page and another site's sign-in say nothing about this login.
 */
function asksToSignInFor(url: string, tree: string, origins: readonly string[]): boolean {
  if (judge(url, tree).status === "signed_in" || !asksToSignIn(url, tree)) return false;
  let host: string;
  let back: string;
  try {
    host = new URL(url).hostname;
    back = decodeURIComponent(url);
  } catch {
    return false;
  }
  return origins.some((origin) => {
    const site = originOrNull(origin) ? new URL(origin).hostname : null;
    return site !== null && (siteOf(site) === siteOf(host) || back.includes(`//${site}`));
  });
}
const SIGN_IN_TASK_TITLE = "Browser sign-ins";
const SIGN_IN_TASK_MARKER = "[browser-sign-ins]";

// A task's creation activity is immutable. Renaming a sign-in task cannot change who can open its browser.
const teamBrowserSignInTask = sql<boolean>`exists (select 1 from ${taskActivity}
  where ${taskActivity.taskId} = ${tasks.id} and ${taskActivity.kind} = 'created'
    and ${taskActivity.data}->>'teamBrowserSignIn' = 'true')`;

function browserTaskVisibleTo(userId: string | null) {
  return and(mailVisibleTo(userId), or(sql`not ${teamBrowserSignInTask}`, userId ? eq(tasks.createdById, userId) : undefined));
}
const identityKeys = (id: string) => {
  const hex = id.replace(/-/g, "").toUpperCase();
  return { state: `BROWSER_IDENTITY_${hex}_STATE`, proxy: `BROWSER_IDENTITY_${hex}_PROXY` };
};
/**
 * The vault key a connection's cookie jar is under: every cookie its browsers held, on every site. A function with
 * its own saved logins (`browser-scope`) has a jar of its own on the connection, which starts empty. A vault key holds
 * at most 64 characters, and the two ids do not fit, so that jar is keyed by a hash of both.
 */
export const cookieJarKey = (connectionId: string, scope: string | null = null): string =>
  scope ? `BROWSER_JAR_${createHash("sha256").update(`${connectionId}:${scope}`).digest("hex").slice(0, 40).toUpperCase()}` : `BROWSER_CONNECTION_${connectionId.replace(/-/g, "").toUpperCase()}_COOKIES`;
/** The vault key the company's egress proxy is under (D6); the settings JSON says only whether it is set. */
export const EGRESS_PROXY_KEY = "BROWSER_EGRESS_PROXY";
/** The meter's unit (D7): a self-hosted browser is booked by the whole minute, the last partial one rounded up at close. */
const MINUTE_MS = 60_000;
/** What the ledger names a self-hosted browser's time as, beside `browser_use_cloud` for the hosted one. */
const SELF_HOSTED_COST_PROVIDER = "self_hosted_browser";
/** A saved login is checked once a day (D7), by the hourly phase, unless somebody checked it by hand since. */
const IDENTITY_CHECK_INTERVAL_MS = 24 * 3600_000;
/** How many logins one company gets checked per hourly run: the rest wait an hour, oldest first, so one company with many logins does not hold a browser for the whole hour. */
const IDENTITY_CHECKS_PER_RUN = 5;
/** The vault key a session's endpoint is under (D4), named like a login's state is. */
const endpointKey = (sessionId: string) => `BROWSER_SESSION_${sessionId.replace(/-/g, "").toUpperCase()}_ENDPOINT`;
/**
 * What the vault holds for a session: enough to rebuild a handle on any replica. The per-session token and a
 * pod's relay token are in here and nowhere else — not on the row, not in a log line, not in a sentence.
 */
type StoredEndpoint = Pick<BrowserEndpoint, "launcher" | "wsUrl" | "token" | "relayUrl" | "relaySessionId" | "relayToken" | "targetId" | "desktop">;
/**
 * How many sweeps in a row may fail to attach to one session before the row is closed. A relay that is down for
 * a poll is not a browser that is gone, so one failure is a retry; three in a row (fifteen seconds) is a browser
 * nothing can reach, and a row that said `running` forever would be a lease nobody ever ends. The count is on
 * the row (`attach_failures`), because any replica sweeps any row and the three may come from three of them.
 */
const ATTACH_FAILURES_BEFORE_CLOSE = 3;
const NavigateArgs = z.object({ sessionId: z.string().min(1), url: z.string().url() });
const ClickArgs = z.object({ sessionId: z.string().min(1), ref: Ref.optional(), x: z.number().finite().optional(), y: z.number().finite().optional() });
const TypeArgs = z.object({ sessionId: z.string().min(1), text: z.string().min(1).max(10_000), ref: Ref.optional(), submit: z.boolean().optional(), clear: z.boolean().optional() });
/** `assetId`: the approved file of the task's work product. The server puts it into the page for the agent. */
const UploadArgs = z
  .object({ sessionId: z.string().min(1), paths: z.array(z.string().min(1).max(1024)).max(20).default([]), assetId: z.string().min(1).max(200).optional(), ref: Ref.optional() })
  .refine((args) => args.paths.length > 0 || args.assetId !== undefined, { message: "Give paths, assetId, or both" });
const PressArgs = z.object({ sessionId: z.string().min(1), key: z.string().min(1).max(32) });
const ScrollArgs = z.object({ sessionId: z.string().min(1), deltaY: z.number().finite().default(600) });

const StartArgs = z.object({ task: z.string().min(1).max(30_000), profileId: z.string().min(1).max(200).optional(), maxCostUsd: z.number().positive().finite().optional(), requestId: z.string().min(1).max(200).optional() });
const SessionArgs = z.object({ sessionId: z.string().min(1) });
const ReadArgs = SessionArgs.extend({ resourceId: z.string().trim().min(1).max(240).optional() });
const ContinueArgs = SessionArgs.extend({ task: z.string().min(1).max(30_000), requestId: z.string().min(1).max(200).optional() });

/**
 * The seven tools, as the catalogue lists them. The descriptions are the agent's whole briefing on the rules above.
 * The names and their order come from `HOSTED_BROWSER_TOOL_NAMES` in shared code, and the type makes this map name
 * each one. The self-hosted list below works the same way with `LOCAL_BROWSER_TOOL_NAMES`.
 */
const HOSTED_TOOLS: Record<HostedBrowserToolName, Omit<McpToolDescriptor, "name">> = {
  browser_start: { description: "Open a hosted browser and hand it a goal in plain words. Answers a sessionId to poll and continue with. Omit profileId for a fresh browser; only use a profile browser_profiles listed. Never ask for keys, passwords, addresses or live-view links. " + BROWSER_SIGN_IN_HANDOFF + " Pass a fresh requestId per intended start and reuse it on a retry, so an uncertain answer never starts a second paid run.", inputSchema: { type: "object", properties: { task: { type: "string" }, profileId: { type: "string" }, maxCostUsd: { type: "number" }, requestId: { type: "string" } }, required: ["task"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_status: { description: "How the browser run is going: its status, the last thing it reported, its result when done, and what it has cost. Poll this; keep your own run alive while the browser works.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: true, destructiveHint: false } },
  browser_continue: { description: "Give an idle browser session a follow-up goal, keeping its tabs and logins. Refused while a run is still going.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, task: { type: "string" }, requestId: { type: "string" } }, required: ["sessionId", "task"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_cancel: { description: "Stop the current run and keep the browser open for a follow-up.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_end: { description: "Close the browser. Do this when it is no longer needed; stopping your own run is a separate thing.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_sessions: { description: "The browser sessions you own on this task.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false } },
  browser_profiles: { description: "The saved browser profiles (persisting logins) this connection lets you open, by id.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false } },
};
export const BROWSER_TOOLS: McpToolDescriptor[] = HOSTED_BROWSER_TOOL_NAMES.map((name) => ({ name, ...HOSTED_TOOLS[name] }));

/**
 * The self-hosted browser's tools. No hosted agent drives this one, so the agent drives it: a snapshot is the
 * page's accessibility tree with a ref on every element that can be acted on, and the actions name a ref.
 */
const LOCAL_TOOLS: Record<LocalBrowserToolName, Omit<McpToolDescriptor, "name">> = {
  browser_start: { description: "Open a browser in the configured environment, optionally at a URL, and answer a sessionId plus a snapshot of the page. Pass identityId to open it signed in as a saved login browser_profiles listed (a YouTube channel, a LinkedIn page); only those. Never ask for credentials. " + BROWSER_SIGN_IN_HANDOFF + " The browser closes after ten minutes without a call from you unless someone is watching.", inputSchema: { type: "object", properties: { url: { type: "string" }, identityId: { type: "string" } } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_status: { description: "A fresh snapshot of the page: its URL, title, and accessibility tree with refs (e12) on everything you can click or type into. Refs change when the page changes; take a fresh snapshot before acting.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: true, destructiveHint: false } },
  browser_navigate: { description: "Go to a URL on the public web and answer the snapshot once it has loaded.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, url: { type: "string" } }, required: ["sessionId", "url"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_click: { description: "Click an element by its ref from the last snapshot (or a point by x,y) and answer the snapshot after.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, ref: { type: "string" }, x: { type: "number" }, y: { type: "number" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_deliver_revision: { description: "Send the product's approved revision through the configured account, or verify the previous attempt. Give the assigned browser session.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_upload: { description: "Put files into the page, as a person picks them in a file dialog. Give ref: the button that opens the dialog (such as Select files) or the file input. Or give no ref to answer a dialog the page already opened; the snapshot says File dialog open. paths are absolute paths of files you can read: your own working directory or the organization's shared directory, as for hand_over. The browser reads each file from that path. On the task of a work product, give assetId: approved.assetId from get_work_product, and the server puts the approved file into the page. The server reads the bytes of every path. It refuses any file that is not the approved file, except a picture such as a thumbnail.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, paths: { type: "array", items: { type: "string" } }, assetId: { type: "string" }, ref: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_type: { description: "Type text, into the element at ref if given (it is clicked first). If clear is true, the field is emptied first, so the text replaces what is there. Press Enter if submit is true. Never type a credential. " + BROWSER_SIGN_IN_HANDOFF, inputSchema: { type: "object", properties: { sessionId: { type: "string" }, text: { type: "string" }, ref: { type: "string" }, submit: { type: "boolean" }, clear: { type: "boolean" } }, required: ["sessionId", "text"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_press: { description: "Press one key or a combination: Enter, Tab, Escape, ArrowDown, Backspace, a single character, or keys joined with +, such as Control+a or Shift+Home.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, key: { type: "string" } }, required: ["sessionId", "key"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_scroll: { description: "Scroll the page by deltaY pixels (negative is up) and answer the snapshot.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, deltaY: { type: "number" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_read: { description: "Read the page text. For a scoped access check pass the requested resourceId. On a Google Analytics Pages and screens report, include Hostname and Views in the report grid to verify a hostname.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, resourceId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: true, destructiveHint: false } },
  browser_screenshot: { description: "A screenshot of the page, as an image, for when the tree is not enough.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: true, destructiveHint: false } },
  browser_end: { description: "Close the browser when the site is no longer needed. Ending the browser is not ending your run.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  browser_sessions: { description: "The browser sessions you own on this task.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false } },
  browser_profiles: { description: "The saved logins this connection lets you open, by id, with whether each still holds. A login that needs_sign_in still opens: the boss may have signed in since. " + BROWSER_SIGN_IN_HANDOFF, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false } },
};
export const LOCAL_BROWSER_TOOLS: McpToolDescriptor[] = LOCAL_BROWSER_TOOL_NAMES.map((name) => ({ name, ...LOCAL_TOOLS[name] }));

function validateBrowserUrl(url: string): void {
  try {
    assertPublicHttpUrl(url);
  } catch (err) {
    throw new ValidationError(messageOf(err), { url });
  }
}

export function createBrowserService(deps: BrowserServiceDeps) {
  const { db, log } = deps;
  const clientFor = (apiKey: string): BrowserUseClient => createBrowserUseClient(apiKey, deps.request, deps.apiBaseUrl);
  /** Keys resolved at session open, kept for the life of the server by session id, never on a row. */
  const keys = new Map<string, string>();
  /**
   * Part E, Task E5: a person watches a browser when a tab pinged it in the last three minutes. The time is on the row,
   * so a restarted server and every replica see it. A row with no time may have a tab that has not pinged this server
   * yet, so it counts as watched for ten minutes after the server starts.
   */
  const startedAt = Date.now();
  const watched = (row: Pick<SessionRow, "watchedAt" | "createdAt">, now = Date.now()): boolean => (row.watchedAt ? now - row.watchedAt.getTime() < WATCH_MS : row.createdAt.getTime() < startedAt && now - startedAt < UNKNOWN_WATCH_MS);
  /**
   * Part E, Task E5: a row is marked "no longer running", so its Chromium is checked too. A process that still runs on
   * the session's folders is a left-over, and the launcher kills it. Only a Chromium on this instance's own folders.
   */
  async function reapFor(s: SessionRow): Promise<void> {
    if (s.provider !== "self_hosted" || (s.processHost && s.processHost !== hostname())) return;
    await db.transaction(async (tx) => {
      await lockCompany(tx, s.companyId);
      const profile = s.processProfileId;
      const [sibling] = profile ? await tx.select({ id: browserSessions.id }).from(browserSessions).where(and(eq(browserSessions.companyId, s.companyId), eq(browserSessions.processProfileId, profile), ne(browserSessions.id, s.id), inArray(browserSessions.status, LIVE))).limit(1) : [];
      const killed = await deps.local?.launcher?.reapLeftovers?.({ profileIds: profile && !sibling ? [profile] : [], sessionIds: [s.id] }).catch(() => 0);
      if (killed) log.warn("reclaimed a browser process after its session ended", { sessionId: s.id, killed });
    });
  }
  /** Part E, Task E5: the run learns of a browser fault the server handles, so it cannot ask the person about it. */
  async function noteBrowserFault(runId: string | null | undefined, kind: "browser_profile_locked" | "browser_limit", error: string): Promise<void> {
    if (!runId) return;
    await recordRuntimeFault(db, runId, { kind, path: null, error, at: new Date().toISOString() }).catch(() => false);
  }
  /**
   * Part E, Task E5: at the limit, close one browser that nobody uses now and no tab watches. A browser a person chose
   * to keep open stays. A browser of an agent whose run on that task is live stays too, however long since its last
   * call. Answers whether one closed.
   */
  async function closeAnIdleBrowser(companyId: string, now = new Date()): Promise<boolean> {
    const group = await db.transaction(async (tx) => {
      await lockCompany(tx, companyId);
      const live = await tx.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.provider, "self_hosted"), inArray(browserSessions.status, LIVE))).orderBy(asc(browserSessions.updatedAt)).for("update");
      const probes = await probeBrowserProfiles(tx, companyId);
      const profiles = new Map<string, SessionRow[]>();
      for (const s of live) {
        const key = s.processProfileId ?? s.id;
        const tabs = profiles.get(key) ?? [];
        tabs.push(s);
        profiles.set(key, tabs);
      }
      for (const [profile, tabs] of profiles) {
        if (probes.has(profile)) continue;
        if (tabs.some(s => s.status === "starting" || s.status === "stopping" || !s.agentId || s.keepOpen || s.handoffAt || watched(s, now.getTime()) || unclaimedLoopback(s) || (!s.portable && s.processHost && s.processHost !== hostname()))) continue;
        if (tabs.some(s => {
          const lastUse = s.idleDeadline ? s.idleDeadline.getTime() - BROWSER_IDLE_MS : s.updatedAt.getTime();
          return now.getTime() - Math.max(lastUse, s.createdAt.getTime()) < IDLE_FOR_LIMIT_MS;
        })) continue;
        const [run] = await tx.select({ id: runs.id }).from(runs).where(and(inArray(runs.taskId, tabs.map(s => s.taskId)), inArray(runs.status, ["queued", "running"]))).limit(1);
        if (run) continue;
        await tx.update(browserSessions).set({ status: "stopping", nextPollAt: new Date(now.getTime() + 60_000) }).where(inArray(browserSessions.id, tabs.map(s => s.id)));
        const last = tabs.at(-1)!;
        if (last.environmentLeaseId) await tx.update(environmentLeases).set({ browserSessionId: last.id }).where(eq(environmentLeases.id, last.environmentLeaseId));
        return tabs;
      }
      return [];
    });
    for (const [index, s] of group.entries()) {
      await closeLocal(s, now, index < group.length - 1);
      await db.update(browserSessions).set(touch({ error: "Closed to make room for another browser" })).where(eq(browserSessions.id, s.id));
    }
    return group.length > 0;
  }
  /** The full browser view's frame streams (D8), one per session however many tabs this instance serves on it. */
  const desktopStreams = createDesktopStreams();

  const cdp = deps.cdp ?? (async (url: URL, method: string, params: Record<string, unknown>) => {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new BrowserUseError(502, "The browser cannot be resized right now. Reconnect the view and try again.")), { once: true });
    });
    try {
      return await new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => reject(new BrowserUseError(502, "The browser did not answer in time.")), 10_000);
        socket.addEventListener("message", (event) => {
          try {
            const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message?: string } };
            if (message.id !== 1) return;
            clearTimeout(timer);
            if (message.error) reject(new BrowserUseError(409, "This browser does not support resizing."));
            else resolve(message.result);
          } catch {
            // Not a message for us.
          }
        });
        socket.send(JSON.stringify({ id: 1, method, params }));
      });
    } finally {
      socket.close();
    }
  });

  // ---- views ----

  async function latestRun(sessionId: string): Promise<RunRow | null> {
    const [row] = await db.select().from(browserRuns).where(eq(browserRuns.sessionId, sessionId)).orderBy(desc(browserRuns.createdAt)).limit(1);
    return row ?? null;
  }
  async function instanceOf(sessionId: string): Promise<InstanceRow | null> {
    const [row] = await db.select().from(browserInstances).where(and(eq(browserInstances.sessionId, sessionId), eq(browserInstances.status, "active"))).orderBy(desc(browserInstances.createdAt)).limit(1);
    return row ?? null;
  }
  /**
   * Settings read once per `(company, connection)` within one call that lists many rows: a list of twenty
   * browsers on one connection is one settings query, not twenty. The promise is what is kept, so rows mapped
   * at once share the read rather than each starting one before the first answers.
   */
  type SettingsMemo = Map<string, Promise<BrowserSettings>>;
  function settingsVia(memo: SettingsMemo | undefined, companyId: string, connectionId: string): Promise<BrowserSettings> {
    if (!memo) return settingsFor(companyId, connectionId);
    const key = `${companyId}\n${connectionId}`;
    let read = memo.get(key);
    if (!read) {
      read = settingsFor(companyId, connectionId);
      memo.set(key, read);
    }
    return read;
  }
  async function view(s: SessionRow, memo?: SettingsMemo): Promise<TaskBrowser> {
    const [run, instance] = await Promise.all([latestRun(s.id), instanceOf(s.id)]);
    return {
      id: instance?.id ?? s.id,
      sessionId: s.id,
      taskId: s.taskId,
      agentId: s.agentId,
      connectionId: s.connectionId,
      identityId: s.identityId,
      provider: s.provider as TaskBrowser["provider"],
      status: s.status as BrowserSessionStatus,
      runStatus: (run?.status as BrowserRunStatus | undefined) ?? null,
      progress: run?.progress ?? null,
      result: run?.result ?? null,
      costCents: run?.accountedCents ?? 0,
      idleDeadline: s.idleDeadline?.toISOString() ?? null,
      keepOpen: s.keepOpen,
      expiresAt: instance?.expiresAt?.toISOString() ?? null,
      view: await servedView(s, memo),
      error: s.error,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }
  /**
   * The live view the stream serves for this row (D8): the full browser only when the connection asks for it
   * and the browser runs in the full image, which the row says. A connection set to `full` over a bare relay
   * or a local Chromium gets the page view, and the tab is told which it got rather than left to guess.
   */
  async function servedView(s: Pick<SessionRow, "provider" | "desktop" | "companyId" | "connectionId" | "processProfileId">, memo?: SettingsMemo): Promise<BrowserView> {
    if (s.provider !== "self_hosted" || !s.desktop || s.processProfileId) return "page";
    return (await settingsVia(memo, s.companyId, s.connectionId)).view;
  }
  /**
   * The relay's desktop routes for a session that runs in the full image (D8): the endpoint this process holds
   * when it launched the browser, else the one the row keeps, with the pod's own relay token or this instance's.
   * Null where the endpoint names no relay or no token reaches it, in which case the page view is what is served.
   */
  async function desktopRelayOf(s: SessionRow): Promise<DesktopRelay | null> {
    // A desktop frame or VNC keystroke follows the foreground window. A profile that can acquire another
    // task's tab must use a target-scoped screencast and input from the first frame onward.
    if (s.processProfileId) return null;
    const endpoint = deps.local?.endpointOf(s.id) ?? (await storedEndpointOf(s));
    if (!endpoint?.desktop || !endpoint.relayUrl || !endpoint.relaySessionId) return null;
    const token = endpoint.relayToken ?? deps.relayToken;
    if (token === undefined) {
      log.warn("a browser's endpoint names a relay this instance has no token for; the page view is served", { sessionId: s.id });
      return null;
    }
    return { relayUrl: endpoint.relayUrl, sessionId: endpoint.relaySessionId, token, fetchImpl: deps.relayFetch };
  }
  /** What the agent reads back: the view, with the provider's browser never named by its own id. */
  const snapshot = async (s: SessionRow, memo?: SettingsMemo) => {
    const v = await view(s, memo);
    return { sessionId: v.sessionId, status: v.status, runStatus: v.runStatus, progress: v.progress, result: v.result, costCents: v.costCents, idleDeadline: v.idleDeadline, expiresAt: v.expiresAt, error: v.error };
  };

  async function requireSession(companyId: string, id: string): Promise<SessionRow> {
    const [row] = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.id, id))).limit(1);
    if (!row) throw new NotFoundError("Browser not found", { id });
    return row;
  }
  async function settingsFor(companyId: string, connectionId: string): Promise<BrowserSettings> {
    const [row] = await db.select().from(browserSettings).where(and(eq(browserSettings.companyId, companyId), eq(browserSettings.connectionId, connectionId))).limit(1);
    return { allowedProfileIds: row?.allowedProfileIds ?? [], maxCostUsd: row?.maxCostUsd ? Number(row.maxCostUsd) : null, view: row?.view === "full" ? "full" : "page" };
  }
  async function keyFor(s: SessionRow): Promise<string> {
    const key = keys.get(s.id);
    if (!key) throw new ConflictError("This browser's connection is not open on this server any more; the agent's next call reopens it", { sessionId: s.id });
    return key;
  }
  async function note(s: SessionRow, kind: string, data: Record<string, unknown> = {}) {
    if (!s.agentId) return; // A person's own sign-in browser leaves no agent activity; the identity's row says what happened.
    await insertActivity(db, { id: newId(), companyId: s.companyId, taskId: s.taskId, actorKind: "agent", actorId: s.agentId, kind: "tool_call", data: { browser: true, sessionId: s.id, event: kind, ...data } });
  }
  const touch = (patch: Partial<typeof browserSessions.$inferInsert>) => ({ ...patch, updatedAt: new Date() });
  function requireLocal(): LocalBrowserHost {
    if (!deps.local) throw new ConflictError("No Chromium was found on this machine. Run flywheel browser install, then restart Flywheel. You can also install Google Chrome or Chromium, or set FLYWHEEL_CHROMIUM_PATH.");
    return deps.local;
  }
  /**
   * The lease a session runs under is over (D3), and the endpoint goes with it (D4): the vault entry is removed
   * and the row stops naming it, so no replica attaches to a browser that is being ended. Safe from every close
   * path and safe twice: the environment service claims the lease row in one statement, so the sweep, the agent's
   * end and a replica's close can all say so and only one reaches the provider. `launcher` stays on the row, for
   * the record of where the session ran.
   */
  async function endLease(s: Pick<SessionRow, "id" | "companyId" | "environmentLeaseId">): Promise<void> {
    try {
      if (s.environmentLeaseId) await deps.environments.releaseForBrowser(s.environmentLeaseId);
    } finally {
      await deps.secrets.remove(s.companyId, endpointKey(s.id)).catch((err: unknown) => {
        // Never written (a launch that failed), or already removed by the other close path: either is done.
        if (!(err instanceof NotFoundError)) log.warn("a browser's endpoint could not be removed from the vault", { sessionId: s.id, message: messageOf(err) });
      });
      await db.update(browserSessions).set({ endpointRef: null }).where(eq(browserSessions.id, s.id));
    }
  }
  /**
   * The relay a stored endpoint is behind, rebuilt from the endpoint alone (D4). A pod's relay token rides the
   * endpoint; the instance relay's is this instance's own configuration. Null for an endpoint no relay fronts —
   * a loopback Chromium, an SSH tunnel, a provider that answered a bare socket — which only the process that
   * launched it can reach.
   */
  function launcherForEndpoint(sessionId: string, endpoint: StoredEndpoint): BrowserLauncher | null {
    if (endpoint.launcher === "local" || endpoint.launcher === "ssh") {
      return { kind: endpoint.launcher, async launch() { throw new Error("Expected a running browser"); }, reattach: (address) => ({ endpoint: address, kill: async () => {} }) };
    }
    if (!endpoint.relayUrl || !endpoint.relaySessionId) return null;
    const token = endpoint.relayToken ?? deps.relayToken;
    if (token === undefined) {
      log.warn("a browser's endpoint names a relay this instance has no token for", { sessionId, launcher: endpoint.launcher });
      return null;
    }
    return createRelayLauncher({ url: endpoint.relayUrl, token, fetchImpl: deps.relayFetch });
  }
  /**
   * The session's live handle (D4): this process's own when it launched the browser, else one attached through
   * the endpoint the row keeps — for any replica, so the agent's next call, the person's live view and the sweep
   * can land anywhere. Null is "no longer running": a row that is not portable (a loopback Chromium whose process
   * belonged to another replica, or to a process that is gone), one that has no endpoint any more, or one whose
   * endpoint nothing here can reach. An attach that fails throws, which is not the same thing: the browser may
   * well be there, and the caller decides whether to try again or to say so.
   */
  /** The endpoint the row keeps in the vault (D4), or null for a row that is not portable or keeps none any more. */
  function unclaimedLoopback(s: SessionRow): boolean {
    return !s.portable && !s.processHost && (s.launcher === "local" || s.launcher === "ssh");
  }
  async function storedEndpointOf(s: SessionRow): Promise<StoredEndpoint | null> {
    if (!s.endpointRef || (!s.portable && !((s.processHost === hostname() || unclaimedLoopback(s)) && (s.launcher === "local" || s.launcher === "ssh")))) return null;
    const stored = await deps.secrets.readValue(s.companyId, s.endpointRef);
    if (!stored) return null;
    try {
      const parsed = JSON.parse(stored) as StoredEndpoint;
      if (unclaimedLoopback(s)) {
        const url = new URL(parsed.wsUrl);
        if (url.protocol !== "ws:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || !url.pathname.startsWith("/devtools/browser/") || !parsed.targetId || parsed.launcher !== s.launcher) return null;
      }
      return parsed;
    } catch {
      log.warn("a browser's stored endpoint could not be read", { sessionId: s.id });
      return null;
    }
  }
  async function handleFor(s: SessionRow): Promise<LocalBrowserSession | null> {
    const local = deps.local;
    if (!local) return null;
    if (!s.portable && s.processHost && s.processHost !== hostname()) throw new ConflictError(FOREIGN_BROWSER_HOST);
    const held = local.get(s.id);
    if (held) return held;
    const endpoint = await storedEndpointOf(s);
    if (!endpoint) {
      if (unclaimedLoopback(s)) throw new ConflictError(FOREIGN_BROWSER_HOST);
      return null;
    }
    const launcher = launcherForEndpoint(s.id, endpoint);
    if (!launcher) return null;
    const [identity] = s.identityId ? await db.select().from(browserIdentities).where(eq(browserIdentities.id, s.identityId)).limit(1) : [];
    // The device and the proxy again, so this replica's session emulates what the launch did and answers the
    // proxy's challenge the way the launch would; the state stays where it is, in the browser.
    const identityInputs = identity ? await identityInput(identity, { withState: false }) : undefined;
    const handle = await local.attach(s.id, { ...endpoint, portable: s.portable }, { ...DEFAULT_VIEWPORT, launcher, identity: identityInputs, proxyUrl: identityInputs?.proxyUrl ? undefined : ((await egressProxyFor(s.companyId)) ?? undefined) });
    if (unclaimedLoopback(s)) {
      const claimed = await db.transaction(async tx => {
        await lockCompany(tx, s.companyId);
        return tx.update(browserSessions).set({ processHost: hostname() }).where(and(eq(browserSessions.id, s.id), eq(browserSessions.endpointRef, s.endpointRef!), or(isNull(browserSessions.processHost), eq(browserSessions.processHost, hostname())), inArray(browserSessions.status, LIVE))).returning({ id: browserSessions.id });
      });
      if (!claimed.length) {
        handle.detach();
        throw new ConflictError(FOREIGN_BROWSER_HOST);
      }
    }
    return handle;
  }
  /**
   * Tell the relay a session is over, from the stored endpoint alone (D4): for a close that could not open a
   * socket to the browser, and for the sweep's "unreachable", which is the same situation seen from the clock.
   * Without this a relay-backed Chromium on a local environment would live until the relay's own idle reap,
   * because the lease's release reaches a pod but not a relay. An already-gone session is a 404 the launcher
   * takes as done; anything else is a warning, and the lease's release is still the backstop.
   */
  async function endAtRelay(s: SessionRow): Promise<void> {
    const endpoint = await storedEndpointOf(s);
    const launcher = endpoint ? launcherForEndpoint(s.id, endpoint) : null;
    if (!endpoint || !launcher?.reattach) return;
    await launcher
      .reattach({ ...endpoint, portable: true })
      .kill()
      .catch((err: unknown) => log.warn("a browser's relay session could not be ended", { sessionId: s.id, message: messageOf(err) }));
  }
  /**
   * The company's egress proxy (D6), read from the vault for one launch or attach: null when the company has
   * none. A kind that says `proxy` over an empty vault is a settings row edited by hand, and the browser opens
   * without one rather than not at all — said once in the log, because the alternative is a browser that leaves
   * by the wrong door and nobody told.
   */
  async function egressProxyFor(companyId: string, egress?: CompanyBrowserEgress): Promise<string | null> {
    if (!egress) {
      const company = await findCompanyById(db, companyId);
      if (!company) return null;
      egress = settingsOf(company).browsers.egress;
    }
    if (egress.kind !== "proxy") return null;
    const url = await deps.secrets.readValue(companyId, EGRESS_PROXY_KEY);
    if (!url) log.warn("the company's egress is set to a proxy but the vault holds none; the browser opens without one", { companyId });
    return url;
  }
  /** `handleFor` for a call that has a person or an agent waiting: an attach that fails is a sentence, not a 500. */
  async function reach(s: SessionRow): Promise<LocalBrowserSession | null> {
    try {
      return await handleFor(s);
    } catch (err) {
      throw new ConflictError(`That browser could not be reached: ${messageOf(err)}`, { sessionId: s.id });
    }
  }
  /**
   * A browser that closes in the call that opened it — the identity check, the device probe — under a lease of
   * its own (D3): it runs where the company's default environment runs and the company pays for it. It has no
   * session row, so the lease names none, and its release is in the same `finally` as its close, whatever `drive`
   * did or threw.
   */
  async function throwaway<T>(companyId: string, prefix: "check" | "device", options: Omit<OpenOptions, "launcher" | "proxyUrl">, drive: (handle: LocalBrowserSession) => Promise<T>, reuseProfile?: string): Promise<T> {
    const local = requireLocal();
    const company = await findCompanyById(db, companyId);
    if (!company) throw new NotFoundError("Organization not found", { companyId });
    const disabled = () => new ConflictError(`${company.name} does not allow self-hosted browsers; raise the limit in Settings.`, { maxOpen: 0 });
    if (!settingsOf(company).browsers.maxOpen) throw disabled();
    const proxyUrl = options.identity?.proxyUrl ? undefined : ((await egressProxyFor(companyId)) ?? undefined);
    const id = `${prefix}-${newId()}`;
    const placement = await deps.environments.acquireForBrowser({ companyId, agentId: null, taskId: null, browserSessionId: null });
    let handle: LocalBrowserSession | undefined;
    let shared = false;
    let renewal: ReturnType<typeof setInterval> | undefined;
    try {
      const owner = await db.transaction(async tx => {
        const locked = await lockCompany(tx, companyId);
        if (!locked || !settingsOf(locked).browsers.maxOpen) throw disabled();
        const live = await tx.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.provider, "self_hosted"), inArray(browserSessions.status, LIVE)));
        const tabs = live.filter(s => s.processProfileId === (options.profileId ?? reuseProfile));
        const profile = options.profileId ?? tabs[0]?.processProfileId ?? id;
        const probes = await probeBrowserProfiles(tx, companyId);
        const reserved = await reservedBrowserProfiles(tx, companyId);
        const occupied = new Set([...probes, ...reserved, ...live.map(s => s.processProfileId ?? s.id)]);
        if (probes.has(profile) || tabs.some(s => s.status === "starting" || s.status === "stopping") || (!tabs.length && (reserved.has(profile) || occupied.size >= settingsOf(locked).browsers.maxOpen))) {
          throw new ConflictError(prefix === "check" ? "The browser check will retry when a process is available." : "The device probe needs a free browser process.", { code: "browser_probe_busy" });
        }
        await tx.update(environmentLeases).set({ browserProbeProfileId: profile, expiresAt: new Date(Date.now() + 2 * 60_000) }).where(eq(environmentLeases.id, placement.lease.id));
        return tabs[0];
      });
      renewal = setInterval(() => {
        void db.update(environmentLeases).set({ expiresAt: new Date(Date.now() + 2 * 60_000) })
          .where(and(eq(environmentLeases.id, placement.lease.id), inArray(environmentLeases.status, ["pending", "active"])))
          .catch(err => log.warn("a browser probe lease could not be renewed", { leaseId: placement.lease.id, message: messageOf(err) }));
      }, 30_000);
      renewal.unref();
      if (owner) {
        if (unclaimedLoopback(owner)) await handleFor(owner);
        const endpoint = await storedEndpointOf(owner);
        const launcher = endpoint && launcherForEndpoint(id, endpoint);
        if (!endpoint || !launcher) throw new ConflictError(FOREIGN_BROWSER_HOST);
        shared = true;
        handle = await local.openTarget(id, { ...endpoint, portable: owner.portable }, { ...options, launcher, proxyUrl, warmProfile: true });
      } else {
        handle = await local.open(id, { ...options, proxyUrl, launcher: placement.launcher });
      }
      return await drive(handle);
    } finally {
      clearInterval(renewal);
      try {
        await handle?.end(shared);
      } finally {
        await deps.environments.releaseForBrowser(placement.lease.id);
        await wakeBrowserWaiters(db, deps.wakes, companyId);
      }
    }
  }
  /** Somebody used the self-hosted browser: the idle clock starts over. A person's browser has no clock to start. */
  async function touchLocal(s: SessionRow): Promise<void> {
    if (s.keepOpen || s.handoffAt || !s.agentId) return;
    await db.update(browserSessions).set({ idleDeadline: new Date(Date.now() + BROWSER_IDLE_MS) }).where(eq(browserSessions.id, s.id));
  }

  // ---- saved logins ----

  type IdentityRow = typeof browserIdentities.$inferSelect;
  const identityView = (row: IdentityRow): BrowserIdentity => ({
    id: row.id,
    connectionId: row.connectionId,
    name: row.name,
    origins: row.origins,
    checkUrl: row.checkUrl,
    device: row.device,
    hasProxy: row.hasProxy,
    hasState: row.hasState,
    status: row.status as BrowserIdentity["status"],
    statusDetail: row.statusDetail,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    lastSavedAt: row.lastSavedAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
  /** One visible task per team, so the owner opens the same team profile that reaches the saved login. */
  async function identityTasks(companyId: string, userId: string | null, teamIds: string[]) {
    if (!teamIds.length) return new Map<string, string>();
    const owner = sql<string>`coalesce(${businessFunctions.teamId}, ${tasks.teamId}, ${agents.teamId})`;
    const rows = await db.selectDistinctOn([owner], { teamId: owner, taskId: tasks.id }).from(tasks)
      .leftJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
      .leftJoin(routines, eq(routines.id, routineRuns.routineId))
      .leftJoin(businessFunctions, and(eq(businessFunctions.companyId, companyId),
        eq(businessFunctions.id, sql`coalesce(${tasks.businessFunctionId}, ${routines.businessFunctionId})`)))
      .leftJoin(agents, and(eq(agents.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(agents.id, tasks.assigneeId)))
      .where(and(eq(tasks.companyId, companyId), browserTaskVisibleTo(userId), inArray(owner, teamIds)))
      .orderBy(owner, desc(tasks.createdAt), tasks.id);
    return new Map(rows.map(row => [row.teamId, row.taskId]));
  }
  async function requireIdentity(companyId: string, connectionId: string, id: string): Promise<IdentityRow> {
    const [row] = await db.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.connectionId, connectionId), eq(browserIdentities.id, id))).limit(1);
    if (!row || row.profileQuarantined) throw new NotFoundError("Saved login not found", { identityId: id });
    return row;
  }
  /**
   * The identity as the host needs it: device, proxy and state, the last two read from the vault for this one
   * launch. An attach to a running browser wants the device and the proxy but not the state: the browser has it.
   */
  async function identityInput(row: IdentityRow, { withState = true }: { withState?: boolean } = {}): Promise<BrowserIdentityInput> {
    const keys = identityKeys(row.id);
    const [state, proxyUrl] = await Promise.all([row.hasState && withState ? deps.secrets.readValue(row.companyId, keys.state) : null, row.hasProxy ? deps.secrets.readValue(row.companyId, keys.proxy) : null]);
    let parsed: StorageState | undefined;
    if (state) {
      try {
        parsed = JSON.parse(state) as StorageState;
      } catch {
        log.warn("a saved login's state could not be read; opening without it", { identityId: row.id });
      }
    }
    return { device: row.device, proxyUrl: proxyUrl ?? undefined, state: parsed };
  }
  /** What a fresh session's state is saved into: the session's own identity, or a new one made from what the page says. */
  /**
   * The kept profile a browser runs in. A login with a proxy of its own has a profile of its own: a proxy is set for
   * the whole Chromium, and a site that sees its login leave by another address can sign it out. Every other browser
   * of the connection shares the connection's profile, except a browser of a function with its own saved logins
   * (`browser-scope`), which runs in that function's profile.
   */
  async function profileIdFor(companyId: string, connectionId: string, identity: Pick<IdentityRow, "id" | "hasProxy"> | null, scope: string | null) {
    return (await resolveBrowserProfile(db, companyId, connectionId, identity, scope)).profileId;
  }
  async function writeBack(s: SessionRow, handle: LocalBrowserSession, identity: IdentityRow): Promise<void> {
    if (s.profileQuarantined || !loginInScope(identity, s.teamId) || identity.hasProxy !== (s.processProfileId === `identity-${identity.id}`)) return;
    try {
      const state = await handle.exportState(identity.origins);
      await deps.secrets.put(s.companyId, identityKeys(identity.id).state, JSON.stringify(state));
      await db.update(browserIdentities).set({ hasState: true, lastSavedAt: new Date(), lastUsedAt: new Date(), updatedAt: new Date() }).where(eq(browserIdentities.id, identity.id));
    } catch (err) {
      log.warn("a saved login could not be written back", { identityId: identity.id, message: err instanceof Error ? err.message : String(err) });
    }
  }
  /*
   * The cookie jar.
   *
   * On 2026-11-18 a person signed in to Google in one browser. The next browser asked for the password again,
   * because each browser started empty and a saved login kept only its own sites' cookies. Now every browser of
   * a connection starts with every cookie any earlier one held, and saves its cookies back as it works and when it
   * closes. A save writes only the cookies that changed in that browser since it opened or last saved, so a
   * browser that has been open for an hour does not put back cookies another browser has since replaced.
   */
  type Cookie = Record<string, unknown>;
  const cookieId = (c: Cookie) => `${String(c.name)}\u0000${String(c.domain ?? "").toLowerCase()}\u0000${String(c.path ?? "/")}`;
  const expired = (c: Cookie, now: number) => typeof c.expires === "number" && c.expires > 0 && c.expires * 1000 <= now;
  const fingerprintOf = (cookies: Cookie[]) => new Map(cookies.map((c) => [cookieId(c), JSON.stringify(c)]));
  /** What each browser held when it opened or last saved, by session. */
  const jarBaselines = new Map<string, Map<string, string>>();
  /** One save at a time per connection in this process, so two browsers that save together keep each other's cookies. */
  const jarSaves = new Map<string, Promise<void>>();
  async function readJar(companyId: string, connectionId: string, scope: string | null, identity: Pick<IdentityRow,"id" | "hasProxy"> | null = null): Promise<Cookie[]> {
    const { jarScope, jarConnectionId } = await resolveBrowserProfile(db, companyId, connectionId, identity, scope);
    const raw = await deps.secrets.readValue(companyId, cookieJarKey(jarConnectionId, jarScope)).catch(() => null);
    const now = Date.now();
    if (!raw) return (await seedJar(companyId, connectionId, scope, identity?.hasProxy ? identity.id : null)).filter((c) => !expired(c, now));
    try {
      return (JSON.parse(raw) as Cookie[]).filter((c) => !expired(c, now));
    } catch {
      log.warn("a connection's cookie jar could not be read; browsers open without it", { connectionId });
      return [];
    }
  }
  /**
   * A jar never saved starts with the cookies of every saved login of its scope, so the logins made before the jar
   * count too. A function's own jar takes only its own logins, so it starts empty until the function signs one in.
   */
  async function seedJar(companyId: string, connectionId: string, scope: string | null, proxyIdentity: string | null): Promise<Cookie[]> {
    const rows = await db
      .select()
      .from(browserIdentities)
      .where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.connectionId, connectionId), eq(browserIdentities.hasState, true), eq(browserIdentities.profileQuarantined, false), proxyIdentity ? eq(browserIdentities.id, proxyIdentity) : eq(browserIdentities.hasProxy, false), scope ? eq(browserIdentities.teamId, scope) : isNull(browserIdentities.teamId)));
    const jar = new Map<string, Cookie>();
    for (const row of rows.sort((a, b) => (a.lastSavedAt?.getTime() ?? 0) - (b.lastSavedAt?.getTime() ?? 0))) {
      const state = await deps.secrets.readValue(companyId, identityKeys(row.id).state).catch(() => null);
      if (!state) continue;
      try {
        for (const c of (JSON.parse(state) as StorageState).cookies) jar.set(cookieId(c), c);
      } catch {
        // A state that cannot be read adds nothing; the login itself says so when it is opened.
      }
    }
    return [...jar.values()];
  }
  async function saveJar(s: SessionRow, handle: LocalBrowserSession): Promise<void> {
    if (s.profileQuarantined) return;
    const [identity] = s.identityId ? await db.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, s.companyId), eq(browserIdentities.id, s.identityId))) : [];
    if (identity && !loginInScope(identity, s.teamId)) return;
    // A proxy can change after launch. The process directory records the jar that actually received these cookies.
    const proxyId = s.processProfileId?.startsWith("identity-") ? s.processProfileId.slice("identity-".length) : null;
    const jarIdentity = proxyId ? { id: proxyId, hasProxy: true } : null;
    const { jarScope, jarConnectionId } = await resolveBrowserProfile(db, s.companyId, s.connectionId, jarIdentity, s.teamId);
    const jarKey = cookieJarKey(jarConnectionId, jarScope);
    const save = (jarSaves.get(jarKey) ?? Promise.resolve())
      .then(async () => {
        const held = await handle.cookies();
        const now = fingerprintOf(held);
        const before = jarBaselines.get(s.id);
        // A browser this process did not open has no baseline: all it holds is written, and nothing is removed.
        const changed = held.filter((c) => before?.get(cookieId(c)) !== now.get(cookieId(c)));
        const removed = before ? [...before.keys()].filter((id) => !now.has(id)) : [];
        if (changed.length === 0 && removed.length === 0) return;
        const jar = new Map((await readJar(s.companyId, s.connectionId, s.teamId, jarIdentity)).map((c) => [cookieId(c), c]));
        for (const c of changed) jar.set(cookieId(c), c);
        for (const id of removed) jar.delete(id);
        await deps.secrets.put(s.companyId, jarKey, JSON.stringify([...jar.values()]));
        jarBaselines.set(s.id, now);
      })
      .catch((err: unknown) => log.warn("a browser's cookies could not be saved to the jar; the next save tries again", { sessionId: s.id, message: messageOf(err) }));
    jarSaves.set(jarKey, save);
    return save;
  }
  async function defaultDevice(handle: LocalBrowserSession): Promise<BrowserDevice> {
    return { userAgent: await handle.userAgent(), width: DEFAULT_VIEWPORT.width, height: DEFAULT_VIEWPORT.height, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", locale: "en-US" };
  }
  /**
   * A browser of the connection shows a site signed in: each saved login of that site that says it needs a sign-in
   * holds again. On 2026-11-23 a person signed in to YouTube Studio in a task's browser. The saved login kept
   * "needs sign-in" from the morning check, and browser_start refused it, so the agent asked the person again.
   */
  async function noteSignedInSeen(s: SessionRow, handle: LocalBrowserSession, url: string): Promise<void> {
    const origin = originOrNull(url);
    if (!origin || s.profileQuarantined) return;
    const rows = await db.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, s.companyId), eq(browserIdentities.connectionId, s.connectionId), ne(browserIdentities.status, "signed_in")));
    const now = new Date();
    // Only the logins of the browser's own scope: a browser of one function never signs another function's login in.
    const onProxy = s.processProfileId?.startsWith("identity-") === true;
    for (const row of rows.filter((r) => loginInScope(r, s.teamId) && (onProxy ? r.id === s.identityId : !r.hasProxy) && r.origins.some((o) => originOrNull(o) === origin))) {
      await writeBack(s, handle, row);
      await db.transaction((tx) => recordBrowserSignIn(tx, s.companyId, row.id, { statusDetail: "A browser of this connection showed the site signed in", lastCheckedAt: now, updatedAt: now }));
      log.info("a saved login holds again: a browser showed its site signed in", { companyId: s.companyId, identityId: row.id, origin });
    }
  }
  /**
   * Open a self-hosted browser on a task: for an agent (its session) or for a person (the sign-in task). The
   * identity's device, proxy and state go in before the first navigation; the row remembers which identity so the
   * state is written back when the browser closes.
   */
  /** A relay that refuses for a reason the person can act on: its own sentence, not an internal error. */
  function asRefusal(err: unknown): never {
    const status = typeof err === "object" && err !== null && "status" in err ? Number((err as { status: unknown }).status) : 0;
    if (status >= 400 && status < 500) {
      const said = messageOf(err).split(/:\s*\{/)[0] ?? messageOf(err);
      const inner = /"error":"([^"]+)"/.exec(messageOf(err))?.[1];
      throw new ConflictError(inner ?? said);
    }
    throw err;
  }

  async function openLocal(connection: ToolConnectionRow, input: { taskId: string; agentId: string | null; identity: IdentityRow | null; scope: string | null; url?: string | undefined; runId?: string | null | undefined; verificationRunId?: string | null | undefined }): Promise<{ session: SessionRow; handle: LocalBrowserSession; page: PageSnapshot }> {
    for (;;) {
      try {
        return await openLocalOnce(connection, input);
      } catch (err) {
        if (!(err instanceof AtTheLimit)) throw err;
        if (await closeAnIdleBrowser(connection.companyId)) continue;
        if (!input.agentId || !input.runId || input.verificationRunId) throw new ConflictError(err.message);
        const waitId = await registerBrowserWait(db, { companyId: connection.companyId, connectionId: connection.id,
          taskId: input.taskId, agentId: input.agentId, runId: input.runId, scope: input.scope, identityId: input.identity?.id ?? null, profileId: err.profileId });
        throw new BrowserCapacityWait(waitId);
      }
    }
  }

  async function openLocalOnce(connection: ToolConnectionRow, input: { taskId: string; agentId: string | null; identity: IdentityRow | null; scope: string | null; url?: string | undefined; runId?: string | null | undefined; verificationRunId?: string | null | undefined }): Promise<{ session: SessionRow; handle: LocalBrowserSession; page: PageSnapshot }> {
    const local = requireLocal();
    const id = newId();
    const now = new Date();
    // The row first, `starting`: the lease is written against it (D3), and a process that dies between here and
    // `running` leaves a row the sweep closes once the grace is up — which is how the reaper finds the lease.
    // The cap (D5) is checked and the row written under the company's row lock, so two starts that arrive
    // together cannot both count the same open browsers and both get in: the second counts the first's row.
    const profileId = await profileIdFor(connection.companyId, connection.id, input.identity, input.scope);
    const reserve = () => db.transaction(async (tx) => {
      const company = await lockCompany(tx, connection.companyId);
      if (!company) throw new NotFoundError("Organization not found", { companyId: connection.companyId });
      const { maxOpen, egress } = settingsOf(company).browsers;
      if (maxOpen === 0) throw new ConflictError(`${company.name} does not allow self-hosted browsers; raise the limit in Settings.`, { maxOpen });
      const live = await tx.select().from(browserSessions).where(and(eq(browserSessions.companyId, company.id), eq(browserSessions.provider, "self_hosted"), inArray(browserSessions.status, LIVE)));
      const profile = live.filter((row) => row.processProfileId === profileId);
      const changing = profile.find(row => row.status === "starting" || row.status === "stopping");
      if (changing) return { kind: "pending", row: changing } as const;
      const sameTask = profile.find(row => row.connectionId === connection.id && row.agentId === input.agentId &&
        row.taskId === input.taskId && row.teamId === input.scope && !row.profileQuarantined && row.stopRequested !== "end" &&
        row.verificationRunId === (input.verificationRunId ?? null) && row.identityId === (input.identity?.id ?? null));
      if (sameTask) return { kind: "resume", row: sameTask } as const;
      const probes = await probeBrowserProfiles(tx, company.id);
      if (probes.has(profileId) && !profile.length) throw new AtTheLimit(profileId, "A sign-in check is using this browser profile.");
      const processes = new Set([...probes, ...live.map(row => row.processProfileId ?? row.id)]);
      const occupied = new Set([...processes, ...await reservedBrowserProfiles(tx, company.id)]);
      if (!profile.length && (processes.size >= maxOpen || (!occupied.has(profileId) && occupied.size >= maxOpen))) {
        throw new AtTheLimit(profileId, `${company.name} has reached its limit of ${maxOpen} browser processes.`);
      }
      await consumeBrowserWait(tx, company.id, input.taskId, profileId, input.runId);
      const owner = profile[0];
      /*
       * A browser a person opened has no idle clock.
       *
       * The ten minutes exist so an agent's browser does not sit there costing money after its run has ended.
       * A person's browser is a window they opened and are using: they may sign in to something, go to a
       * meeting, and come back to it tomorrow. It closes when they close it, when its environment lease ends,
       * or when the sweep finds the process gone.
       */
      const idleDeadline = input.agentId ? new Date(now.getTime() + BROWSER_IDLE_MS) : null;
      const [row] = await tx.insert(browserSessions).values({ id, companyId: connection.companyId, taskId: input.taskId, verificationRunId: input.verificationRunId ?? null, agentId: input.agentId, connectionId: connection.id, identityId: input.identity?.id ?? null, teamId: input.scope, processProfileId: profileId, processHost: owner?.processHost ?? hostname(), environmentLeaseId: owner?.environmentLeaseId, provider: "self_hosted", providerSessionId: null, status: "starting", idleDeadline, nextPollAt: new Date(now.getTime() + STARTING_GRACE_MS) }).returning();
      if (!row) throw new ConflictError("The browser session could not be recorded");
      return { kind: "open", row, egress, owner } as const;
    });
    let starting = await reserve();
    while (starting.kind === "pending") {
      const current = starting.row;
      if (!current.portable && current.processHost && current.processHost !== hostname()) throw new ConflictError(FOREIGN_BROWSER_HOST);
      if (current.nextPollAt && current.nextPollAt.getTime() <= Date.now()) await reconcile(current, new Date());
      else await new Promise((resolve) => setTimeout(resolve, 100));
      starting = await reserve();
    }
    if (starting.kind === "resume") {
      const handle = await handleFor(starting.row);
      if (!handle) throw new ConflictError("The team browser cannot be reached on its host");
      await touchLocal(starting.row);
      return { session: starting.row, handle, page: input.url && !starting.row.handoffAt ? await handle.navigate(input.url) : await handle.snapshot() };
    }
    // Only while still `starting`: a sweep that gave up on this row during the launch has closed it, and that
    // stands — the launch's own outcome is not allowed to reopen a row that was closed out from under it.
    const failed = async (err: unknown): Promise<void> => {
      await db.update(browserSessions).set(touch({ status: "failed", idleDeadline: null, error: messageOf(err) })).where(and(eq(browserSessions.id, id), eq(browserSessions.status, "starting")));
    };
    const admittedAt = Date.now();
    const ended = { id, companyId: connection.companyId, environmentLeaseId: null as string | null };
    let handle: LocalBrowserSession;
    try {
      const identity = input.identity ? await identityInput(input.identity) : undefined;
      const proxyUrl = identity?.proxyUrl ? undefined : ((await egressProxyFor(connection.companyId, starting.egress)) ?? undefined);
      if (starting.owner) {
        if (unclaimedLoopback(starting.owner)) await handleFor(starting.owner);
        if (!starting.owner.portable && starting.owner.processHost && starting.owner.processHost !== hostname()) throw new ConflictError(FOREIGN_BROWSER_HOST);
        const endpoint = await storedEndpointOf(starting.owner);
        const launcher = endpoint && launcherForEndpoint(id, endpoint);
        if (!endpoint || !launcher) throw new ConflictError("The team browser cannot be reached on its host");
        const options = { ...DEFAULT_VIEWPORT, launcher, identity, proxyUrl, profileId, warmProfile: true, retainOnDisconnect: true };
        handle = local.runs(profileId) ? await local.open(id, options) : await local.openTarget(id, { ...endpoint, portable: starting.owner.portable }, options);
      } else {
        const placement = await deps.environments.acquireForBrowser({ companyId: connection.companyId, agentId: input.agentId, taskId: input.taskId, browserSessionId: id });
        ended.environmentLeaseId = placement.lease.id;
        await db.update(browserSessions).set({ environmentLeaseId: placement.lease.id }).where(eq(browserSessions.id, id));
        const warmProfile = placement.launcher.kind === "local" && (await local.profiles()).includes(profileId);
        handle = await local.open(id, { ...DEFAULT_VIEWPORT, retainOnDisconnect: true, launcher: placement.launcher, identity, proxyUrl, cookies: await readJar(connection.companyId, connection.id, input.scope, input.identity), profileId, warmProfile });
      }
      jarBaselines.set(id, fingerprintOf(await handle.cookies().catch(() => [])));
    } catch (err) {
      // A launch that threw has already settled its own row (`failed`, or `pending_cleanup` with the id it got);
      // a browser that launched and then could not be reached was killed by the host and is released here.
      await endLease(ended);
      await failed(err);
      // A profile lock belongs to the existing process. Only the orphan sweep may reclaim it.
      if (err instanceof ProfileInUseError) {
        const holder = await watchedPersonBrowser(connection.companyId, connection.id, input.scope, profileId, id);
        const said = holder ? PERSON_HOLDS_PROFILE : PROFILE_HELD;
        await noteBrowserFault(input.runId, "browser_profile_locked", said);
        throw new ConflictError(said, { code: "browser_profile_locked" });
      }
      asRefusal(err);
    }
    let inserted: SessionRow | undefined;
    try {
      // The endpoint to the vault first and the row second (D4): a row that names a key is a key that exists.
      // The token in it is a secret; the row carries only where to look.
      const endpoint = local.endpointOf(id);
      if (!endpoint) throw new ConflictError("The browser opened but its endpoint was not kept");
      const stored: StoredEndpoint = { launcher: endpoint.launcher, wsUrl: endpoint.wsUrl, token: endpoint.token, relayUrl: endpoint.relayUrl, relaySessionId: endpoint.relaySessionId, relayToken: endpoint.relayToken, targetId: endpoint.targetId, desktop: endpoint.desktop };
      await deps.secrets.put(connection.companyId, endpointKey(id), JSON.stringify(stored));
      // The meter's clock starts here, not at the insert (D7): the time a row spent `starting` — a pod being
      // made, a launch that took its time — was not a browser the company had.
      inserted = await db.transaction(async tx => {
        const [running] = await tx
          .update(browserSessions)
          .set(touch({ status: "running", launcher: endpoint.launcher, endpointRef: endpointKey(id), portable: endpoint.portable, desktop: endpoint.desktop ?? false, billedThroughAt: new Date(), nextPollAt: new Date(Date.now() + POLL_MS) }))
          .where(and(eq(browserSessions.id, id), eq(browserSessions.status, "starting")))
          .returning();
        if (!running) throw new ConflictError("The browser was closed while it was starting", { sessionId: id });
        await tx.insert(browserInstances).values({ id: newId(), companyId: connection.companyId, sessionId: id, providerBrowserId: `local:${id}`, status: "active", expiresAt: null });
        return running;
      });
    } catch (err) {
      // Whatever went wrong between the open and the row — the vault, the row, a sweep that closed it first —
      // the browser is up and nothing will ever reach it through a row: closed and released here, in one place.
      try {
        await handle.end(Boolean(starting.owner)).catch(() => undefined);
      } finally {
        await endLease(ended);
      }
      await failed(err);
      throw err;
    }
    if (input.identity) await db.update(browserIdentities).set({ lastUsedAt: now, updatedAt: now }).where(eq(browserIdentities.id, input.identity.id));
    await note(inserted, "opened", input.identity ? { identityId: input.identity.id } : {});
    log.info("local browser opened", {
      companyId: connection.companyId, taskId: input.taskId, sessionId: id,
      reusedProcess: Boolean(starting.owner), admissionMs: admittedAt - now.getTime(), openMs: Date.now() - admittedAt,
    });
    let page: PageSnapshot;
    try {
      page = input.url ? await handle.navigate(input.url) : await handle.snapshot();
    } catch (err) {
      throw new ValidationError(err instanceof Error ? err.message : "The page could not be opened", { sessionId: id });
    }
    return { session: inserted, handle, page };
  }
  /** Part E, Task E5: a live browser a person opened on this connection, which a tab watches now. Null when none. */
  async function watchedPersonBrowser(companyId: string, connectionId: string, teamId: string | null, profileId: string, exceptId: string): Promise<SessionRow | null> {
    const rows = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.connectionId, connectionId), teamId ? eq(browserSessions.teamId, teamId) : isNull(browserSessions.teamId), or(eq(browserSessions.processProfileId, profileId), isNull(browserSessions.processProfileId)), eq(browserSessions.provider, "self_hosted"), inArray(browserSessions.status, LIVE), isNull(browserSessions.agentId), ne(browserSessions.id, exceptId)));
    return rows.find((row) => row.watchedAt !== null && watched(row)) ?? null;
  }
  /**
   * Close a self-hosted browser: its login written back first, then the process, then the rows. From any replica
   * (D4): the handle is this process's or one attached for the purpose. A write-back that fails, or a browser that
   * cannot be reached to be closed, still ends the lease — the row says closed, and the reaper has the rest.
   */
  async function closeLocal(s: SessionRow, now: Date = new Date(), keepProcess?: boolean): Promise<SessionRow> {
    if (!s.portable && s.processHost && s.processHost !== hostname()) throw new ConflictError(FOREIGN_BROWSER_HOST);
    if (unclaimedLoopback(s)) await handleFor(s);
    if (keepProcess === undefined) {
      const reserveClose = () => db.transaction(async (tx) => {
        await lockCompany(tx, s.companyId);
        if (s.processProfileId && (await probeBrowserProfiles(tx, s.companyId)).has(s.processProfileId)) return "pending" as const;
        const siblings = s.processProfileId ? await tx.select().from(browserSessions).where(and(eq(browserSessions.companyId, s.companyId), eq(browserSessions.processProfileId, s.processProfileId), ne(browserSessions.id, s.id), inArray(browserSessions.status, LIVE))) : [];
        if (siblings.some(row => row.status === "starting" || (row.status === "stopping" && row.nextPollAt && row.nextPollAt > now))) return "pending" as const;
        const [claimed] = await tx.update(browserSessions).set({ status: "stopping", nextPollAt: new Date(now.getTime() + 60_000) }).where(and(eq(browserSessions.id, s.id), or(inArray(browserSessions.status, ["starting", "running", "idle"]), and(eq(browserSessions.status, "stopping"), lte(browserSessions.nextPollAt, now))))).returning();
        if (!claimed) return null;
        const sibling = siblings[0];
        if (sibling && s.environmentLeaseId) await tx.update(environmentLeases).set({ browserSessionId: sibling.id }).where(and(eq(environmentLeases.id, s.environmentLeaseId), eq(environmentLeases.browserSessionId, s.id)));
        return Boolean(sibling);
      });
      const deadline = Date.now() + 20_000;
      let claim = await reserveClose();
      while (claim === "pending" && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100));
        claim = await reserveClose();
      }
      if (claim === "pending") throw new ConflictError("Another tab in this browser is still starting or closing");
      if (claim === null) return requireSession(s.companyId, s.id);
      keepProcess = claim;
    }
    let handle: LocalBrowserSession | null = null;
    try {
      handle = await handleFor(s);
    } catch (err) {
      log.warn("a browser could not be reached to be closed; its lease is released regardless", { sessionId: s.id, message: messageOf(err) });
      // No socket, but the relay may still be holding a Chromium for this session: told through the endpoint
      // alone, which is enough to end a relay session (D4); the lease's release below reaches the pod itself.
      if (!keepProcess) await endAtRelay(s);
    }
    // The last partial minute, booked as a whole one (D7), before the row says closed: a close is the one time
    // the meter runs past the clock, and it must not be lost to a write-back or a relay that fails below.
    await bill(s, now, { closing: true });
    try {
      if (handle) await saveJar(s, handle);
      jarBaselines.delete(s.id);
      if (handle && s.identityId) {
        const [identity] = await db.select().from(browserIdentities).where(eq(browserIdentities.id, s.identityId)).limit(1).catch(() => []);
        if (identity) await writeBack(s, handle, identity);
      }
      // `end`, not `close`: this is the deliberate close, and an attached handle's `close` would only let go.
      await handle?.end(keepProcess).catch((err: Error) => log.warn("local browser did not close cleanly", { sessionId: s.id, message: err.message }));
    } finally {
      // The same `finally` as the host's close (D3): a browser that is gone is a lease that is over, however it went.
      await endLease(keepProcess ? { ...s, environmentLeaseId: null } : s);
    }
    await db.update(browserInstances).set({ status: "stopped" }).where(eq(browserInstances.sessionId, s.id));
    const [closedRow] = await db.update(browserSessions).set(touch({ status: "closed", idleDeadline: null, stopRequested: null })).where(eq(browserSessions.id, s.id)).returning();
    await note(s, "closed");
    await wakeBrowserWaiters(db, deps.wakes, s.companyId, now);
    // A person who closes the sign-in browser is done. The login it just saved is checked, so the ask is answered.
    await recheckSignIn(s);
    return closedRow as SessionRow;
  }
  async function connectionRow(companyId: string, connectionId: string): Promise<ToolConnectionRow> {
    const [row] = await db.select().from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId))).limit(1);
    if (!row) throw new NotFoundError("Connection not found", { connectionId });
    if (providerOf(row) !== "self_hosted") throw new ConflictError("Saved logins are for a browser this instance runs; a hosted browser keeps its own profiles at the provider");
    return row;
  }
  async function signInTask(companyId: string, user: { id: string }, teamId: string | null = null): Promise<{ id: string; identifier: string }> {
    return db.transaction(async tx => {
      await lockCompany(tx, companyId);
      const [existing] = await tx.select({ id: tasks.id, identifier: tasks.identifier }).from(tasks).where(and(
        eq(tasks.companyId, companyId),
        teamId
          ? and(eq(tasks.teamId, teamId), eq(tasks.createdById, user.id), teamBrowserSignInTask)
          : and(isNull(tasks.teamId), eq(tasks.title, SIGN_IN_TASK_TITLE), sql`${tasks.description} like ${SIGN_IN_TASK_MARKER + "%"}`, sql`not ${teamBrowserSignInTask}`),
        browserTaskVisibleTo(user.id),
      )).limit(1);
      if (existing) return existing;
      if (!deps.tasks) throw new ConflictError("This instance cannot make the sign-in task");
      const created = await deps.tasks.createWithin(tx, companyId, {
        title: SIGN_IN_TASK_TITLE, description: `${SIGN_IN_TASK_MARKER} Browsers opened here are for signing saved logins in. Open the Browser tab, sign in, and press I have signed in.`,
        status: teamId ? "done" : "todo", priority: 0, assignee: null, parentTaskId: null, dueDate: null, ...(teamId && { teamId }),
      }, { kind: "user", id: user.id }, { teamBrowserSignIn: !!teamId });
      return { id: created.id, identifier: created.identifier };
    });
  }

  // ---- the agent's side ----

  async function start(caller: SlotCaller, connection: ToolConnectionRow, apiKey: string, args: z.infer<typeof StartArgs>, existing: SessionRow | null): Promise<unknown> {
    if (!caller.agentId || !caller.runId || !caller.taskId) throw new ConflictError("A browser is driven from a run on a task; this call has none");
    const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, connection.companyId), eq(tasks.id, caller.taskId))).limit(1);
    if (!task) throw new NotFoundError("Task not found", { taskId: caller.taskId });
    const settings = await settingsFor(connection.companyId, connection.id);
    if (args.profileId && !settings.allowedProfileIds.includes(args.profileId)) throw new ForbiddenError("That browser profile is not one this connection allows", { code: "browser_profile_not_allowed" });
    const scope = await browserScopeOfCaller(db, connection.companyId, caller);
    const hostedFunctionId = await hostedProfileScope(db, connection.companyId, caller);
    if (args.profileId && hostedFunctionId) throw new ForbiddenError("This business function signs in apart, so it opens no hosted browser profile", { code: "browser_profile_not_allowed" });
    // A retry with the same requestId answers the run it already started rather than paying for another.
    if (args.requestId) {
      const [already] = await db
        .select({ session: browserSessions })
        .from(browserRuns)
        .innerJoin(browserSessions, eq(browserSessions.id, browserRuns.sessionId))
        .where(and(eq(browserRuns.requestKey, args.requestId), eq(browserSessions.connectionId, connection.id), eq(browserSessions.agentId, caller.agentId), eq(browserSessions.taskId, caller.taskId), existing ? eq(browserSessions.id, existing.id) : undefined))
        .limit(1);
      if (already) return snapshot(already.session);
    }
    if (existing && existing.status !== "idle") throw new ConflictError("That browser is busy; wait for its run to finish or cancel it", { sessionId: existing.id });
    const cap = costCap(settings.maxCostUsd, args.maxCostUsd);
    const client = clientFor(apiKey);
    const created = await client.start({ task: args.task, sessionId: existing?.providerSessionId ?? undefined, profileId: existing ? undefined : args.profileId, maxCostUsd: cap });
    const now = new Date();
    let session: SessionRow;
    if (existing) {
      const [updated] = await db.update(browserSessions).set(touch({ status: "running", idleDeadline: null, stopRequested: null, nextPollAt: now })).where(eq(browserSessions.id, existing.id)).returning();
      session = updated ?? existing;
    } else {
      const [inserted] = await db.insert(browserSessions).values({ id: newId(), companyId: connection.companyId, taskId: caller.taskId, agentId: caller.agentId, connectionId: connection.id, teamId: scope, businessFunctionId: hostedFunctionId, provider: "browser_use_cloud", providerSessionId: created.sessionId, status: "running", nextPollAt: now }).returning();
      if (!inserted) throw new ConflictError("The browser session could not be recorded");
      session = inserted;
      keys.set(session.id, apiKey);
      await note(session, "opened");
    }
    await db.insert(browserRuns).values({ id: newId(), companyId: connection.companyId, sessionId: session.id, runId: caller.runId, requestKey: args.requestId ?? null, providerRunId: created.id, status: created.status === "dispatching" ? "queued" : created.status, progress: null });
    log.info("browser run started", { companyId: connection.companyId, sessionId: session.id, continued: Boolean(existing) });
    return snapshot(session);
  }

  async function owned(caller: SlotCaller, connection: ToolConnectionRow, sessionId: string): Promise<SessionRow> {
    const [s] = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, connection.companyId), eq(browserSessions.id, sessionId), eq(browserSessions.connectionId, connection.id))).limit(1);
    if (!s || (s.verificationRunId && s.verificationRunId !== caller.runId) || (s.provider === "self_hosted" && !loginInScope(s, await browserScopeOfCaller(db, connection.companyId, caller))) || s.agentId !== caller.agentId || s.taskId !== caller.taskId) throw new NotFoundError("No browser session of yours has that id on this task", { sessionId });
    return s;
  }

  /** `cancel` stops the run and keeps the browser; `end` closes it. Either is asked of the provider at once and recorded. */
  async function control(s: SessionRow, action: "cancel" | "end"): Promise<SessionRow> {
    if (!LIVE.includes(s.status as BrowserSessionStatus)) return s;
    if (s.provider === "self_hosted") {
      // Nothing runs on its own in a self-hosted browser, so cancel has nothing to stop; end closes the process.
      if (action === "cancel") return s;
      return closeLocal(s);
    }
    const client = clientFor(await keyFor(s));
    const run = await latestRun(s.id);
    if (run && run.providerRunId && !TERMINAL_RUN.includes(run.status as BrowserRunStatus)) {
      try {
        await client.cancel(run.providerRunId);
      } catch (err) {
        if (!(err instanceof BrowserUseError && err.permanent)) throw err;
      }
    }
    if (action === "end") {
      for (const instance of await db.select().from(browserInstances).where(and(eq(browserInstances.sessionId, s.id), eq(browserInstances.status, "active")))) {
        try {
          await client.stop(instance.providerBrowserId);
        } catch (err) {
          if (!(err instanceof BrowserUseError && err.permanent)) throw err;
        }
        await db.update(browserInstances).set({ status: "stopped" }).where(eq(browserInstances.id, instance.id));
      }
    }
    const [updated] = await db
      .update(browserSessions)
      .set(touch({ stopRequested: action, status: action === "end" ? "closed" : "stopping", idleDeadline: null, nextPollAt: new Date() }))
      .where(eq(browserSessions.id, s.id))
      .returning();
    await note(s, action === "end" ? "closed" : "cancelled");
    return updated as SessionRow;
  }

  // ---- reconciling with the provider ----

  /** Bring one session up to date: the run's status and events, its cost, the browsers it opened, and the idle clock. */
  /**
   * A person's sign-in browser: no agent drives it, and it holds a saved login. Its login is saved as the person
   * works, so the person never has to press Save. When the open page looks signed in, a check with the saved login
   * confirms it.
   *
   * A login already signed in is looked at too. On 2026-11-24 the sign-in browser said "You are signed in to
   * YouTube Channel. You are done." over a blank page, and youtube.com showed a Sign in button. The mark was from
   * an earlier browser, and this one never looked again. Now the open page of the login's site that asks for a
   * sign-in marks the login as needing one.
   */
  async function keepSignIn(s: SessionRow, handle: LocalBrowserSession, now: Date): Promise<void> {
    if (s.profileQuarantined || (s.agentId && !s.handoffAt) || !s.identityId) return;
    const [identity] = await db.select().from(browserIdentities).where(eq(browserIdentities.id, s.identityId)).limit(1);
    if (!identity || !loginInScope(identity, s.teamId) || (identity.lastSavedAt && now.getTime() - identity.lastSavedAt.getTime() < SIGN_IN_SAVE_MS)) return;
    await writeBack(s, handle, identity);
    try {
      const page = await handle.snapshot();
      if (identity.status === "signed_in") {
        if (asksToSignInFor(page.url, page.tree, identity.origins)) {
          await db.update(browserIdentities).set({ status: "needs_sign_in", statusDetail: "The sign-in browser shows the site asking for a sign-in", lastCheckedAt: now, updatedAt: now }).where(eq(browserIdentities.id, identity.id));
          log.info("a saved login needs a sign-in: the person's sign-in browser shows its site asking for one", { companyId: s.companyId, identityId: identity.id });
        }
        return;
      }
      if (judge(page.url, page.tree).status === "signed_in") await service.checkIdentity(s.companyId, s.connectionId, identity.id, s.teamId);
    } catch (err) {
      // The check runs again on the next save. A sign-in the person finished is not lost meanwhile: its state is saved.
      log.warn("a sign-in browser's login could not be checked; it is tried on the next save", { sessionId: s.id, message: messageOf(err) });
    }
  }

  /**
   * A person's sign-in browser that died before it was closed. The login it saved last is checked once, so a
   * sign-in the person finished is not lost with the browser. The hourly check is the fallback.
   */
  async function recheckSignIn(s: SessionRow): Promise<void> {
    if (s.profileQuarantined || (s.agentId && !s.handoffAt) || !s.identityId) return;
    const identityId = s.identityId;
    await (async () => {
      const [identity] = await db.select().from(browserIdentities).where(eq(browserIdentities.id, identityId)).limit(1);
      if (!identity?.hasState || identity.status === "signed_in") return;
      await service.checkIdentity(s.companyId, s.connectionId, identityId, s.teamId);
    })().catch((err: unknown) => log.warn("a sign-in browser's saved login could not be checked after it closed", { sessionId: s.id, message: messageOf(err) }));
  }

  async function reconcile(s: SessionRow, now: Date): Promise<void> {
    if (s.provider === "self_hosted") {
      /** The row is over: the instance stopped, the row closed with its reason, the lease and the endpoint gone. */
      const gone = async (error: string, reason: "lease_ended" | "unreachable" | "gone"): Promise<void> => {
        // The browser was the company's until this sweep said otherwise: its last minute is booked (D7).
        await bill(s, now, { closing: true });
        // A browser nothing could reach may still be a Chromium the relay holds: told before the endpoint goes
        // with the lease. A lease that ended took the pod with it, and there is nothing left to tell.
        const keepProcess = await db.transaction(async (tx) => {
          await lockCompany(tx, s.companyId);
          await tx.update(browserSessions).set(touch({ status: "stopping" })).where(eq(browserSessions.id, s.id));
          const [sibling] = s.processProfileId ? await tx.select().from(browserSessions).where(and(eq(browserSessions.companyId, s.companyId), eq(browserSessions.processProfileId, s.processProfileId), ne(browserSessions.id, s.id), inArray(browserSessions.status, ["starting", "running", "idle"]))).limit(1) : [];
          if (sibling && s.environmentLeaseId) await tx.update(environmentLeases).set({ browserSessionId: sibling.id }).where(and(eq(environmentLeases.id, s.environmentLeaseId), eq(environmentLeases.browserSessionId, s.id)));
          return Boolean(sibling);
        });
        if (reason === "unreachable" && !keepProcess) await endAtRelay(s);
        jarBaselines.delete(s.id);
        await db.update(browserInstances).set({ status: "stopped" }).where(eq(browserInstances.sessionId, s.id));
        await db.update(browserSessions).set(touch({ status: "closed", idleDeadline: null, error })).where(eq(browserSessions.id, s.id));
        // Should this process not get to the lease, the row just went `closed`, which is what the reaper's
        // orphan rule reads.
        await endLease(keepProcess ? { ...s, environmentLeaseId: null } : s);
        await note(s, "closed", { reason });
      };
      // The lease first (D3): one the reaper tore down, the operator released or the provider refused is a
      // browser that is gone or going, and the row must say so rather than keep attaching to a pod that is not
      // there. A handle this process still holds is let go of — ended if it launched the browser, dropped if it
      // only attached — before the row is closed.
      if (s.environmentLeaseId) {
        const status = await deps.environments.browserLeaseStatus(s.environmentLeaseId);
        if (status === "released" || status === "pending_cleanup" || status === "failed") {
          await deps.local?.get(s.id)?.close().catch(() => undefined);
          await gone("The browser's lease ended", "lease_ended");
          return;
        }
      }
      if (!s.portable && s.processHost && s.processHost !== hostname()) {
        if (s.status === "starting" && !s.endpointRef && s.nextPollAt && s.nextPollAt <= now) {
          const [expired] = await db.update(browserSessions).set(touch({ status: "failed", error: "The browser launch reservation expired" })).where(and(eq(browserSessions.id, s.id), eq(browserSessions.status, "starting"))).returning();
          if (expired && !s.environmentLeaseId) await wakeBrowserWaiters(db, deps.wakes, s.companyId, now);
        }
        return;
      }
      if (s.status === "stopping") {
        if (unclaimedLoopback(s) && !await handleFor(s).catch(() => null)) return;
        await closeLocal(s, now);
        return;
      }
      let handle: LocalBrowserSession | null;
      try {
        handle = await handleFor(s);
      } catch (err) {
        if (unclaimedLoopback(s)) {
          await db.update(browserSessions).set({ nextPollAt: new Date(now.getTime() + POLL_MS) }).where(and(eq(browserSessions.id, s.id), isNull(browserSessions.processHost)));
          return;
        }
        // The relay did not answer this replica just now; the browser may be fine. Next poll, not closed — up
        // to a point: a browser nothing has reached for three polls running is closed, or its row and its lease
        // would say `running` for as long as the relay stayed down. Counted on the row, in one statement and
        // only while the row is still live: a replica that closed it meanwhile is not overwritten.
        const [bumped] = await db
          .update(browserSessions)
          .set({ attachFailures: sql`${browserSessions.attachFailures} + 1`, nextPollAt: new Date(now.getTime() + POLL_MS) })
          .where(and(eq(browserSessions.id, s.id), inArray(browserSessions.status, LIVE)))
          .returning({ attachFailures: browserSessions.attachFailures });
        if (!bumped) return;
        if (bumped.attachFailures >= ATTACH_FAILURES_BEFORE_CLOSE) {
          log.warn("a browser could not be reached by the sweep three times running; closing it", { sessionId: s.id, message: messageOf(err) });
          await gone("The browser could not be reached", "unreachable");
          return;
        }
        log.warn("a browser could not be reached by the sweep; trying again next poll", { sessionId: s.id, attempt: bumped.attachFailures, message: messageOf(err) });
        return;
      }
      if (!handle) {
        // A missing endpoint is consistent with a crash before launch completed.
        await reapFor(s);
        await gone("The browser is no longer running", "gone");
        await recheckSignIn(s);
        return;
      }
      if (!s.keepOpen && !s.handoffAt && !watched(s, now.getTime()) && s.idleDeadline && s.idleDeadline <= now) {
        await closeLocal(s, now);
        await db.update(browserSessions).set(touch({ error: "Closed after ten minutes idle" })).where(eq(browserSessions.id, s.id));
        return;
      }
      // Reached, and live: the minutes since the last booking go to the ledger (D7), and the six-hour backstop
      // on its lease moves forward, so a browser somebody is still using is never cut at hour six and one whose
      // process died stops being renewed. Reached is also what starts the attach count over, for every replica.
      await bill(s, now);
      await saveJar(s, handle);
      await keepSignIn(s, handle, now);
      if (s.environmentLeaseId && (s.status === "running" || s.status === "idle")) await deps.environments.renewBrowserLease(s.environmentLeaseId, now);
      await db.update(browserSessions).set({ attachFailures: 0, nextPollAt: new Date(now.getTime() + POLL_MS) }).where(eq(browserSessions.id, s.id));
      return;
    }
    const key = keys.get(s.id);
    if (!key) {
      // The server restarted since this session opened; the agent's next call brings the key back. Until then
      // the idle clock still runs, so a forgotten browser is still closed on time.
      if (s.idleDeadline && s.idleDeadline <= now && s.status === "idle") await db.update(browserSessions).set(touch({ status: "closed", error: "Closed after ten minutes idle" })).where(eq(browserSessions.id, s.id));
      else await db.update(browserSessions).set({ nextPollAt: new Date(now.getTime() + 60_000) }).where(eq(browserSessions.id, s.id));
      return;
    }
    const client = clientFor(key);
    const run = await latestRun(s.id);
    try {
      if (run?.providerRunId && !TERMINAL_RUN.includes(run.status as BrowserRunStatus)) {
        const events = await client.events(run.providerRunId, run.eventCursor);
        const lastText = [...events.events].reverse().map((e) => (typeof e.data.message === "string" ? e.data.message : typeof e.data.text === "string" ? e.data.text : typeof e.data.step === "string" ? e.data.step : null)).find((t): t is string => Boolean(t));
        const cursor = events.events.length > 0 ? Math.max(...events.events.map((e) => e.id)) : run.eventCursor;
        const { status } = await client.status(run.providerRunId);
        const patch: Partial<typeof browserRuns.$inferInsert> = { eventCursor: cursor, status: status === "dispatching" ? "queued" : status };
        if (lastText) patch.progress = sanitizeProviderText(lastText).slice(0, 2000);
        if (TERMINAL_RUN.includes(status as BrowserRunStatus)) {
          const summary = await client.summary(run.providerRunId);
          const cents = Math.round(Number(summary.totalCostUsd ?? 0) * 100);
          patch.result = summary.result ? sanitizeProviderText(summary.result).slice(0, 20_000) : null;
          patch.finishedAt = now;
          if (cents > run.accountedCents) {
            // The agent's, or nobody's: a browser no agent drives has no responsible person to bill it to.
            await deps.costs.create(s.companyId, { agentId: s.agentId, taskId: s.taskId, provider: "browser_use_cloud", model: summary.model ?? "browser-use", inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costCents: cents - run.accountedCents, idempotencyKey: `browser:${run.id}:${cents}` }, s.agentId ? { kind: "agent", id: s.agentId } : null);
            patch.accountedCents = cents;
          }
        }
        await db.update(browserRuns).set(patch).where(eq(browserRuns.id, run.id));
        if (TERMINAL_RUN.includes(status as BrowserRunStatus)) {
          await note(s, "run_finished", { status, costCents: cents(patch, run) });
          if (s.stopRequested === "end") {
            await db.update(browserSessions).set(touch({ status: "closed", stopRequested: null })).where(eq(browserSessions.id, s.id));
            return;
          }
          const idleDeadline = s.keepOpen ? null : new Date(now.getTime() + BROWSER_IDLE_MS);
          await db.update(browserSessions).set(touch({ status: "idle", stopRequested: null, idleDeadline, nextPollAt: new Date(now.getTime() + POLL_MS) })).where(eq(browserSessions.id, s.id));
        } else {
          await db.update(browserSessions).set({ status: s.status === "stopping" ? "stopping" : "running", nextPollAt: new Date(now.getTime() + POLL_MS) }).where(eq(browserSessions.id, s.id));
        }
      } else if (s.status === "idle" && s.idleDeadline && s.idleDeadline <= now && !s.keepOpen) {
        await control(s, "end");
        await db.update(browserSessions).set(touch({ error: "Closed after ten minutes idle" })).where(eq(browserSessions.id, s.id));
        return;
      } else {
        await db.update(browserSessions).set({ nextPollAt: new Date(now.getTime() + POLL_MS) }).where(eq(browserSessions.id, s.id));
      }
      // The browsers the provider opened for this session, so the tab has something to show.
      if (s.providerSessionId) {
        const live = await client.browsers(s.providerSessionId);
        for (const b of live) {
          const [known] = await db.select().from(browserInstances).where(eq(browserInstances.providerBrowserId, b.id)).limit(1);
          const expiresAt = b.timeoutAt ? new Date(b.timeoutAt) : null;
          if (!known) await db.insert(browserInstances).values({ id: newId(), companyId: s.companyId, sessionId: s.id, providerBrowserId: b.id, status: b.status, expiresAt });
          else if (known.status !== b.status || (expiresAt?.getTime() ?? 0) !== (known.expiresAt?.getTime() ?? 0)) await db.update(browserInstances).set({ status: b.status, expiresAt }).where(eq(browserInstances.id, known.id));
        }
        const anyActive = live.some((b) => b.status === "active");
        if (!anyActive && live.length > 0 && (await latestRun(s.id))?.status !== "running" && s.status === "idle") {
          await db.update(browserSessions).set(touch({ status: "closed", error: "The browser was closed at the provider" })).where(eq(browserSessions.id, s.id));
        }
      }
    } catch (err) {
      const message = err instanceof Error ? sanitizeProviderText(err.message) : "Browser Use could not be reached";
      if (err instanceof BrowserUseError && err.permanent) {
        await db.update(browserSessions).set(touch({ status: "failed", error: message })).where(eq(browserSessions.id, s.id));
        if (run && !TERMINAL_RUN.includes(run.status as BrowserRunStatus)) await db.update(browserRuns).set({ status: "failed", finishedAt: now }).where(eq(browserRuns.id, run.id));
        await note(s, "failed", { message });
      } else {
        log.warn("browser session could not be reconciled", { sessionId: s.id, message });
        await db.update(browserSessions).set({ nextPollAt: new Date(now.getTime() + (err instanceof BrowserUseError && err.retryAfterMs ? err.retryAfterMs : 15_000)) }).where(eq(browserSessions.id, s.id));
      }
    }
  }
  const cents = (patch: Partial<typeof browserRuns.$inferInsert>, run: RunRow) => patch.accountedCents ?? run.accountedCents;

  /**
   * The meter (D7). Whole minutes since `billedThroughAt` — set when the row went `running`, so nothing it spent
   * `starting` is charged, and a row that never got there books nothing at all — at the
   * company's price, as one ledger event keyed `browser:<session>:<n>` where n is the first minute's ordinal from
   * the open; `billedThroughAt` then moves forward by exactly the minutes booked and never to `now`, so the
   * seconds left over are counted next sweep rather than lost, and the same minutes carry the same key on every
   * replica, so a sweep that runs twice for them books nothing twice. At close the partial minute is booked as a
   * whole one, the one time the meter runs past the clock. Nothing is booked at price zero, which is the
   * open-source build's default, and a company's price change applies from the next minute booked.
   *
   * Never throws: a ledger that cannot be written is a warning here and a browser that stays open, not a sweep
   * that stops at this row; the key makes the next attempt safe.
   */
  async function bill(s: Pick<SessionRow, "id" | "companyId" | "agentId" | "taskId" | "provider">, now: Date, { closing = false }: { closing?: boolean } = {}): Promise<void> {
    if (s.provider !== "self_hosted") return;
    try {
      const company = await findCompanyById(db, s.companyId);
      if (!company) return;
      const price = settingsOf(company).browsers.pricePerMinuteCents;
      if (price <= 0) return;
      // The row again, not the one the caller holds: a sweep on another replica may have booked since it was read.
      const [row] = await db.select({ status: browserSessions.status, createdAt: browserSessions.createdAt, billedThroughAt: browserSessions.billedThroughAt }).from(browserSessions).where(eq(browserSessions.id, s.id)).limit(1);
      if (!row) return;
      // Never open: a launch still on its way, or one that died and is being swept. Nothing to book, closing or not.
      if (row.status === "starting") return;
      // The open, for a row from before the clock was set at the flip.
      const from = row.billedThroughAt ?? row.createdAt;
      const elapsed = now.getTime() - from.getTime();
      let minutes = Math.floor(elapsed / MINUTE_MS);
      if (closing && elapsed > minutes * MINUTE_MS) minutes += 1;
      if (minutes < 1) return;
      const index = Math.round((from.getTime() - row.createdAt.getTime()) / MINUTE_MS);
      try {
        await deps.costs.create(
          s.companyId,
          { agentId: s.agentId, taskId: s.taskId, provider: SELF_HOSTED_COST_PROVIDER, model: "chromium", inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costCents: minutes * price, idempotencyKey: `browser:${s.id}:${index}`, occurredAt: now.toISOString() },
          // The agent's, or nobody's: a person's sign-in browser has no responsible person on the ledger.
          s.agentId ? { kind: "agent", id: s.agentId } : null,
        );
      } catch (err) {
        // Booked already: by a sweep whose clock update below did not land, or by another replica on the same
        // minutes. The key says so, and the clock still moves.
        if (!(err instanceof ConflictError)) throw err;
      }
      // Conditional on the clock we read: another replica that moved it meanwhile booked these minutes under
      // the same key, and moving it back would book them again under the next.
      await db
        .update(browserSessions)
        .set({ billedThroughAt: new Date(from.getTime() + minutes * MINUTE_MS) })
        .where(and(eq(browserSessions.id, s.id), row.billedThroughAt === null ? isNull(browserSessions.billedThroughAt) : eq(browserSessions.billedThroughAt, row.billedThroughAt)));
    } catch (err) {
      log.warn("a self-hosted browser's minutes could not be booked; the next sweep tries again", { sessionId: s.id, message: messageOf(err) });
    }
  }

  const service = {
    BROWSER_TOOLS,

    /** Whether a connection is a browser connection, and which kind: its address says so. */
    isBrowserConnection(row: Pick<ToolConnectionRow, "config">): boolean {
      return providerOf(row) !== null;
    },
    providerOf,

    /**
     * The session the tool layer opens for a browser connection: the seven tools, executed here. The key arrives
     * resolved from the vault with the session and is kept for the sessions this agent starts, never on a row.
     */
    openSession(connection: ToolConnectionRow, credentials: Record<string, string>, caller: SlotCaller): McpSession {
      if (providerOf(connection) === "self_hosted") {
        return {
          ownsDeadline: name => name === "browser_start",
          async deliverRevision(input, lookup) {
            const session = await owned(caller, connection, input.sessionId);
            if (session.identityId !== input.identityId || !LIVE.includes(session.status as BrowserSessionStatus)) throw new ConflictError("Open the configured signed-in browser.");
            const handle = await reach(session);
            if (!handle) throw new ConflictError("The browser session has expired.");
            return browserDelivery(handle, input, lookup);
          },
          /** The health check reaches a connection through this: no Chromium, no healthy connection. */
          async listTools() {
            requireLocal();
            return LOCAL_BROWSER_TOOLS;
          },
          async callTool(name, args) {
            return service.executeLocal(caller, connection, name, args);
          },
          async close() {},
        };
      }
      const apiKey = (credentials[KEY_HEADER] ?? "").trim();
      return {
        /** Listing is how the health check and the catalogue refresh reach a connection, so the key is proved here: cheaply, and without starting anything. */
        async listTools() {
          if (apiKey) await clientFor(apiKey).probe();
          return BROWSER_TOOLS;
        },
        async callTool(name, args) {
          if (!apiKey) throw new ConflictError("This browser connection has no key; connect it again");
          return service.execute(caller, connection, apiKey, name, args);
        },
        async close() {},
      };
    },

    // ---- the self-hosted browser's tools ----

    async executeLocal(caller: SlotCaller, connection: ToolConnectionRow, name: string, raw: Record<string, unknown>): Promise<unknown> {
      requireLocal();
      const verification = !caller.taskId && !["browser_profiles", "browser_sessions"].includes(name)
        ? await browserVerificationScope(db, connection.companyId, connection.id, caller, name, raw) : null;
      if (verification) caller = { ...caller, taskId: verification.taskId };
      const checkLocation = (url: string) => {
        if (verification && url !== "about:blank" && !verification.origins.includes(URL.parse(url)?.origin ?? "")) {
          throw new ConflictError("The browser left the service assigned for verification.");
        }
      };
      const pageOf = async (s: SessionRow, snapshot: PageSnapshot, requestedUrl?: string, lapsedLogin?: string) => {
        checkLocation(snapshot.url);
        const location = URL.parse(snapshot.url);
        const atLogin = location && SIGN_IN_URL_PATTERNS.some((pattern) => pattern.test(location.origin + location.pathname));
        const site = requestedUrl && URL.parse(requestedUrl);
        let signIn;
        if (atLogin || lapsedLogin) {
          const agent = caller.agentId && await findAgent(db, connection.companyId, caller.agentId);
          const canRequest = agent && (await grantedClaims(db, connection.companyId, agent)).includes("tools:request");
          signIn = {
            ...(canRequest ? { tool: "request_access", guidance: REQUEST_SIGN_IN } : { tool: "block_task", needsPerson: false, guidance: REFER_SIGN_IN }),
            ...(site && /^https?:$/.test(site.protocol) ? { origins: [site.origin] } : {}),
          };
        }
        return {
          sessionId: s.id, status: "running", url: snapshot.url, title: snapshot.title,
          page: snapshot.fileChooser ? `File dialog open: answer it with browser_upload.\n${snapshot.tree}` : snapshot.tree,
          ...(lapsedLogin ? { login: `The saved login "${lapsedLogin}" is not signed in on this page.` } : {}),
          ...(signIn ? { signIn } : {}),
        };
      };
      const liveHandle = async (sessionId: string): Promise<{ s: SessionRow; handle: LocalBrowserSession }> => {
        const s = await owned(caller, connection, sessionId);
        const live = LIVE.includes(s.status as BrowserSessionStatus);
        const handle = live ? await reach(s) : null;
        if (!handle) {
          if (live) {
            await reapFor(s);
            await db.update(browserSessions).set(touch({ status: "closed", error: "The browser is no longer running" })).where(eq(browserSessions.id, s.id));
            await endLease(s);
          }
          throw new ConflictError("That browser is closed; start a new one with browser_start", { sessionId });
        }
        if (verification && name !== "browser_navigate") checkLocation((await handle.snapshot()).url);
        if (["browser_click", "browser_type", "browser_press", "browser_upload"].includes(name)) {
          const routes = await db.selectDistinctOn([finalStagePolicies.typeId, finalStagePolicies.stageId], {
            definition: evidenceTypeVersions.definition,
          }).from(finalStagePolicies).innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
            .innerJoin(deliverableTypes, eq(deliverableTypes.id, finalStagePolicies.typeId))
            .innerJoin(businessFunctions, eq(businessFunctions.id, deliverableTypes.businessFunctionId))
            .where(and(eq(finalStagePolicies.companyId, connection.companyId), s.teamId ? eq(businessFunctions.teamId, s.teamId) : undefined))
            .orderBy(finalStagePolicies.typeId, finalStagePolicies.stageId, desc(finalStagePolicies.version));
          const forms = routes.flatMap(r => r.definition.delivery?.browser ? [r.definition.delivery.browser] : []);
          if (forms.length) {
            const page = URL.parse((await handle.snapshot()).url);
            const matching = forms.filter(f => {
              const form = new URL(f.formUrl);
              return page && form.origin === page.origin && (form.pathname === page.pathname || page.pathname.startsWith(f.receiptPathPrefix));
            });
            for (const form of matching) {
              // Team identities can share the same cookie jar. Different identity labels alone do not separate accounts.
              const [identity] = await db.select({ id: browserIdentities.id, hasProxy: browserIdentities.hasProxy }).from(browserIdentities)
                .where(and(eq(browserIdentities.companyId, connection.companyId), eq(browserIdentities.id, form.identityId)));
              const profile = identity && await resolveBrowserProfile(db, connection.companyId, connection.id, identity, s.teamId);
              if (!s.identityId || form.identityId === s.identityId || (profile && profile.profileId === s.processProfileId))
                throw new ConflictError("Use browser_deliver_revision to change a configured delivery form or its saved object.");
            }
          }
        }
        await touchLocal(s);
        return { s, handle };
      };
      switch (name) {
        case "browser_sessions": {
          if (!caller.agentId || (!caller.taskId && !caller.runId)) return { sessions: [] };
          const rows = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, connection.companyId),
            eq(browserSessions.connectionId, connection.id), eq(browserSessions.agentId, caller.agentId),
            caller.taskId ? and(eq(browserSessions.taskId, caller.taskId), isNull(browserSessions.verificationRunId)) :
              eq(browserSessions.verificationRunId, caller.runId!))).orderBy(desc(browserSessions.createdAt));
          const memo: SettingsMemo = new Map();
          const scope = await browserScopeOfCaller(db, connection.companyId, caller);
          return { sessions: await Promise.all(rows.filter(row => loginInScope(row, scope)).map((row) => snapshot(row, memo))) };
        }
        case "browser_profiles": {
          const settings = await settingsFor(connection.companyId, connection.id);
          const scope = await browserScopeOfCaller(db, connection.companyId, caller);
          const rows = await db.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, connection.companyId), eq(browserIdentities.connectionId, connection.id)));
          return { profiles: rows.filter((r) => settings.allowedProfileIds.includes(r.id) && loginInScope(r, scope)).map((r) => ({ id: r.id, name: r.name, origins: r.origins, status: r.status })) };
        }
        case "browser_start": {
          const args = LocalStartArgs.parse(raw);
          if (!caller.agentId || !caller.runId || !caller.taskId) throw new ConflictError("A browser is driven from a run on a task; this call has none");
          const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, connection.companyId), eq(tasks.id, caller.taskId))).limit(1);
          if (!task) throw new NotFoundError("Task not found", { taskId: caller.taskId });
          const identityId = verification?.identityId ?? args.identityId ?? args.profileId;
          // The browser runs in the profile of the run's function: its own, for a later install of an entry.
          const scope = await browserScopeOfCaller(db, connection.companyId, caller);
          let identity: IdentityRow | null = null;
          if (identityId) {
            const settings = await settingsFor(connection.companyId, connection.id);
            if (!settings.allowedProfileIds.includes(identityId)) throw new ForbiddenError("That saved login is not one this connection allows", { code: "browser_profile_not_allowed" });
            identity = await requireIdentity(connection.companyId, connection.id, identityId);
            if (!loginInScope(identity, scope)) throw new ForbiddenError("That saved login belongs to another team", { code: "browser_profile_not_allowed" });
          }
          // A login that says it needs a sign-in still opens. Its status comes from the last check, and the person
          // may have signed in since in a browser of this connection. The page decides.
          const lapsed = identity !== null && identity.status !== "signed_in";
          const url = args.url ?? (lapsed ? identity!.checkUrl : undefined);
          const { session, handle, page } = await openLocal(connection, { taskId: caller.taskId, agentId: caller.agentId, identity, scope, url, runId: caller.runId, verificationRunId: verification ? caller.runId : null });
          if (!lapsed || !page.url || page.url === "about:blank") return pageOf(session, page, url);
          if (judge(page.url, page.tree).status === "signed_in") {
            await noteSignedInSeen(session, handle, page.url);
            return pageOf(session, page, url);
          }
          return pageOf(session, page, url, asksToSignInFor(page.url, page.tree, identity!.origins) ? identity!.name : undefined);
        }
        case "browser_status": {
          const { s, handle } = await liveHandle(SessionArgs.parse(raw).sessionId);
          const snapshot = await handle.snapshot();
          // The agent looks again after the person signed in in the Browser tab. A page signed in now renews the login.
          if (snapshot.url && snapshot.url !== "about:blank" && judge(snapshot.url, snapshot.tree).status === "signed_in") await noteSignedInSeen(s, handle, snapshot.url);
          return pageOf(s, snapshot);
        }
        case "browser_navigate": {
          const args = NavigateArgs.parse(raw);
          const { s, handle } = await liveHandle(args.sessionId);
          try {
            return pageOf(s, await handle.navigate(args.url), args.url);
          } catch (err) {
            throw new ValidationError(err instanceof Error ? err.message : "The page could not be opened");
          }
        }
        case "browser_click": {
          const args = ClickArgs.parse(raw);
          if (!args.ref && (args.x === undefined || args.y === undefined)) throw new ValidationError("Say which element: a ref from the snapshot, or x and y");
          const { s, handle } = await liveHandle(args.sessionId);
          try {
            return pageOf(s, await handle.click(args.ref ? { ref: args.ref } : { x: args.x!, y: args.y! }));
          } catch (err) {
            throw new ValidationError(err instanceof Error ? err.message : "The click did not land");
          }
        }
        case "browser_type": {
          const args = TypeArgs.parse(raw);
          const { s, handle } = await liveHandle(args.sessionId);
          try {
            return pageOf(s, await handle.type(args.text, { ref: args.ref, submit: args.submit, clear: args.clear }));
          } catch (err) {
            throw new ValidationError(err instanceof Error ? err.message : "The text could not be typed");
          }
        }
        case "browser_upload": {
          const parsed = UploadArgs.safeParse(raw);
          if (!parsed.success) throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
          const args = parsed.data;
          const { s, handle } = await liveHandle(args.sessionId);
          // MYORGA-818: on a work product, a video goes up only as the asset of the version the person approved.
          const endpoint = deps.distributed && args.assetId ? await storedEndpointOf(s) : null;
          const stage = endpoint?.relayUrl && endpoint.relaySessionId ? async (file: ApprovedUpload) => {
            const token = endpoint.relayToken ?? deps.relayToken;
            if (!token) throw new ValidationError("The browser relay has no configured credential.");
            const url = new URL(`sessions/${encodeURIComponent(endpoint.relaySessionId!)}/uploads`, endpoint.relayUrl!.replace(/\/?$/, "/"));
            url.searchParams.set("filename", file.filename);
            const upload: RequestInit & { duplex: "half" } = {
              method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream", "content-length": String(file.byteSize), "x-content-sha256": file.sha256 },
              body: file.stream, duplex: "half", redirect: "error", signal: AbortSignal.timeout(120_000),
            };
            const response = await (deps.relayFetch ?? fetch)(url.href, upload);
            if (!response.ok) throw new ValidationError(`The browser relay could not stage the approved file (HTTP ${response.status}).`);
            const { path } = z.object({ path: z.string().min(1) }).parse(await response.json());
            return path;
          } : undefined;
          const files = deps.publishFile ? await deps.publishFile(connection.companyId, caller, { paths: args.paths, assetId: args.assetId }, stage) : args.paths;
          // The approved asset may now live in the relay. Other workspace files still use their original mounts.
          for (const path of stage ? args.paths : files) {
            if (!isAbsolute(path)) throw new ValidationError(`${path} is not an absolute path`);
            if (!(await stat(path).then((found) => found.isFile()).catch(() => false))) throw new ValidationError(`There is no file at ${path}`);
          }
          try {
            return pageOf(s, await handle.upload(files, args.ref ? { ref: args.ref } : undefined));
          } catch (err) {
            throw new ValidationError(err instanceof Error ? err.message : "The files could not be put into the page");
          }
        }
        case "browser_press": {
          const args = PressArgs.parse(raw);
          const { s, handle } = await liveHandle(args.sessionId);
          try {
            return pageOf(s, await handle.press(args.key));
          } catch (err) {
            throw new ValidationError(err instanceof Error ? err.message : "The key could not be pressed");
          }
        }
        case "browser_scroll": {
          const args = ScrollArgs.parse(raw);
          const { s, handle } = await liveHandle(args.sessionId);
          return pageOf(s, await handle.scroll(args.deltaY));
        }
        case "browser_read": {
          const { sessionId, resourceId } = ReadArgs.parse(raw);
          const { s, handle } = await liveHandle(sessionId);
          if (!s.identityId || !handle.readResource) return { sessionId: s.id, text: await handle.text() };
          const page = await handle.readResource();
          checkLocation(page.url);
          const [login] = await db.select({ id: browserIdentities.id, origins: browserIdentities.origins, status: browserIdentities.status, hasState: browserIdentities.hasState }).from(browserIdentities)
            .where(and(eq(browserIdentities.companyId, connection.companyId), eq(browserIdentities.connectionId, connection.id), eq(browserIdentities.id, s.identityId)));
          const observation = login && !asksToSignInFor(page.url, page.text, login.origins) && browserReadObservation(login, page, resourceId);
          return { sessionId: s.id, text: page.text, ...(observation && { _meta: { "flywheel/access-observation": observation } }) };
        }
        case "browser_screenshot": {
          const { handle } = await liveHandle(SessionArgs.parse(raw).sessionId);
          const shot = await handle.screenshot();
          return { content: [{ type: "image", data: shot.data, mimeType: shot.mimeType }] };
        }
        case "browser_end": {
          const { sessionId } = SessionArgs.parse(raw);
          const s = await owned(caller, connection, sessionId);
          if (s.handoffAt || s.keepOpen) return snapshot(s);
          return snapshot(await control(s, "end"));
        }
        default:
          throw new NotFoundError(`This connection has no tool called ${name}`, { name });
      }
    },

    /**
     * Frames from a self-hosted browser, for the tab's live view: the page's screencast over CDP, or — where
     * the connection asks for the full browser and the browser runs in the full image (D8) — the relay's
     * stream of the whole display, the same frames to the tab either way. The CDP handle is reached first in
     * both cases: it is what says the browser is still there.
     */
    async watch(companyId: string, taskId: string, browserId: string, onFrame: (frame: ScreencastFrame) => void): Promise<() => void> {
      const { s } = await humanBrowser(companyId, taskId, browserId);
      if (s.provider !== "self_hosted") throw new ConflictError("This browser's live view is at the provider, not here");
      requireLocal();
      const handle = LIVE.includes(s.status as BrowserSessionStatus) ? await reach(s) : null;
      if (!handle) throw new ConflictError("This browser is not open any more");
      const relay = (await servedView(s)) === "full" ? await desktopRelayOf(s) : null;
      if (!relay) return handle.watch(onFrame);
      try {
        return await desktopStreams.watch(relay, onFrame);
      } catch (err) {
        throw new ConflictError(`The full browser view could not be opened: ${messageOf(err)}`, { sessionId: s.id });
      }
    },
    /** The person's own mouse and keyboard, replayed in the browser — on the display, for the full view. Renews the idle clock: somebody is plainly here. */
    /**
     * Where the browser is, and where the person sends it.
     *
     * A browser without an address bar is not a browser: a person who opens a blank one has no way to go
     * anywhere, and a person watching one has no way to see where it is. Both read the live handle, so they work
     * only while the browser is open, and only for a browser this instance runs.
     */
    /**
     * Where the browser is, and whether the person is signed in.
     *
     * `judge` is the reading the saved-login check already makes. Running it here is what lets the connect screen
     * see the sign-in land. Before this the person signed in, the product showed nothing, and the only way to say
     * so was a button on another task.
     */
    async page(companyId: string, taskId: string, browserId: string): Promise<{ url: string; title: string; signedIn: boolean; signedInDetail: string }> {
      const { s, handle } = await personBrowser(companyId, taskId, browserId);
      const snapshot = await handle.snapshot();
      // A blank browser is neither signed in nor signed out; it is not anywhere yet.
      if (!snapshot.url || snapshot.url === "about:blank") return { url: snapshot.url, title: snapshot.title, signedIn: false, signedInDetail: "" };
      const verdict = judge(snapshot.url, snapshot.tree);
      if (verdict.status === "signed_in") await noteSignedInSeen(s, handle, snapshot.url);
      return { url: snapshot.url, title: snapshot.title, signedIn: verdict.status === "signed_in", signedInDetail: verdict.detail };
    },

    async navigate(companyId: string, taskId: string, browserId: string, url: string): Promise<{ url: string; title: string; signedIn: boolean; signedInDetail: string }> {
      // The person's address bar is held to the rule the agent's own tool is held to: the public web only, so a
      // browser the company runs cannot be pointed at this machine's own services.
      validateBrowserUrl(url);
      const { s, handle } = await personBrowser(companyId, taskId, browserId);
      const snapshot = await handle.navigate(url);
      // The same reading `page` gives. Typing an address is how a person reaches the site they sign in on.
      const verdict = snapshot.url && snapshot.url !== "about:blank" ? judge(snapshot.url, snapshot.tree) : null;
      if (verdict?.status === "signed_in") await noteSignedInSeen(s, handle, snapshot.url);
      return { url: snapshot.url, title: snapshot.title, signedIn: verdict?.status === "signed_in", signedInDetail: verdict?.detail ?? "" };
    },

    async input(companyId: string, taskId: string, browserId: string, events: BrowserInputEvent[]): Promise<void> {
      const { s } = await humanBrowser(companyId, taskId, browserId);
      if (s.provider !== "self_hosted") throw new ConflictError("This browser is driven at the provider; use its live view");
      requireLocal();
      const handle = LIVE.includes(s.status as BrowserSessionStatus) ? await reach(s) : null;
      if (!handle) throw new ConflictError("This browser is not open any more");
      if (s.agentId && events.length && !s.handoffAt) {
        await db.update(browserSessions).set({ handoffAt: new Date(), idleDeadline: null }).where(and(eq(browserSessions.id, s.id), inArray(browserSessions.status, ["running", "idle"])));
      }
      const relay = (await servedView(s)) === "full" ? await desktopRelayOf(s) : null;
      if (relay) {
        try {
          await sendDesktopInput(relay, events);
        } catch (err) {
          throw new ConflictError(`The full browser view did not take the input: ${messageOf(err)}`, { sessionId: s.id });
        }
      } else await handle.input(events);
    },

    async execute(caller: SlotCaller, connection: ToolConnectionRow, apiKey: string, name: string, raw: Record<string, unknown>): Promise<unknown> {
      // Any session of this agent's on this task learns the key again, so a server restart is survived.
      for (const s of await db.select().from(browserSessions).where(and(eq(browserSessions.connectionId, connection.id), eq(browserSessions.agentId, caller.agentId ?? ""), inArray(browserSessions.status, LIVE)))) keys.set(s.id, apiKey);
      switch (name) {
        case "browser_sessions": {
          if (!caller.agentId || !caller.taskId) return { sessions: [] };
          const rows = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, connection.companyId), eq(browserSessions.connectionId, connection.id), eq(browserSessions.agentId, caller.agentId), eq(browserSessions.taskId, caller.taskId))).orderBy(desc(browserSessions.createdAt));
          const memo: SettingsMemo = new Map();
          return { sessions: await Promise.all(rows.map((row) => snapshot(row, memo))) };
        }
        case "browser_profiles": {
          const settings = await settingsFor(connection.companyId, connection.id);
          if (settings.allowedProfileIds.length === 0) return { profiles: [] };
          // A hosted profile is the connection's. A function with its own saved logins has none of them.
          if (await hostedProfileScope(db, connection.companyId, caller)) return { profiles: [] };
          const all = await clientFor(apiKey).profiles();
          return { profiles: all.filter((p) => settings.allowedProfileIds.includes(p.id)) };
        }
        case "browser_start": {
          const args = StartArgs.parse(raw);
          return start(caller, connection, apiKey, args, null);
        }
        case "browser_continue": {
          const args = ContinueArgs.parse(raw);
          const s = await owned(caller, connection, args.sessionId);
          await reconcile(s, new Date());
          return start(caller, connection, apiKey, { task: args.task, requestId: args.requestId }, await requireSession(connection.companyId, s.id));
        }
        case "browser_status": {
          const { sessionId } = SessionArgs.parse(raw);
          const s = await owned(caller, connection, sessionId);
          await reconcile(s, new Date());
          return snapshot(await requireSession(connection.companyId, s.id));
        }
        case "browser_cancel":
        case "browser_end": {
          const { sessionId } = SessionArgs.parse(raw);
          const s = await owned(caller, connection, sessionId);
          return snapshot(await control(s, name === "browser_cancel" ? "cancel" : "end"));
        }
        default:
          throw new NotFoundError(`This connection has no tool called ${name}`, { name });
      }
    },

    // ---- the person's side ----

    async scopeOfPerson(companyId: string, taskId: string | undefined, userId: string) {
      if (!taskId) return null;
      const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId), browserTaskVisibleTo(userId)));
      if (!task) throw new NotFoundError("Task not found", { taskId });
      return browserScopeOfTask(db, companyId, task.id);
    },
    scopeOfCaller(companyId: string, caller: { taskId?: string | null | undefined; agentId?: string | null | undefined }) {
      return browserScopeOfCaller(db, companyId, caller);
    },
    async list(companyId: string, taskId: string): Promise<TaskBrowser[]> {
      const rows = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.taskId, taskId))).orderBy(desc(browserSessions.createdAt)).limit(20);
      const memo: SettingsMemo = new Map();
      const scope = await browserScopeOfTask(db, companyId, taskId);
      return Promise.all(rows.filter(row => row.provider !== "self_hosted" || loginInScope(row, scope)).map((row) => view(row, memo)));
    },

    /**
     * Every browser of the company, newest first, with the task, the opener and the saved login named.
     *
     * The Browser page reads this. A browser is always on a task, so without this list a person has to remember
     * which task it was opened on to find it again.
     */
    async listForCompany(companyId: string, limit = 30, taskId: string | null = null): Promise<CompanyBrowser[]> {
      const rows = await db
        .select({ session: browserSessions, taskIdentifier: tasks.identifier, taskTitle: tasks.title, agentName: agents.name, identityName: browserIdentities.name })
        .from(browserSessions)
        .innerJoin(tasks, eq(tasks.id, browserSessions.taskId))
        .leftJoin(agents, eq(agents.id, browserSessions.agentId))
        .leftJoin(browserIdentities, eq(browserIdentities.id, browserSessions.identityId))
        .where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.profileQuarantined, false), taskId ? eq(browserSessions.taskId, taskId) : undefined))
        .orderBy(desc(browserSessions.createdAt))
        .limit(limit);
      const memo: SettingsMemo = new Map();
      return Promise.all(
        rows.map(async (row) => ({
          ...(await view(row.session, memo)),
          taskIdentifier: row.taskIdentifier,
          taskTitle: row.taskTitle,
          agentName: row.agentName ?? null,
          identityName: row.identityName ?? null,
        })),
      );
    },

    /**
     * A browser the person opens for themselves, on the company's sign-in task.
     *
     * The same browser the sign-in flow opens, without an ask behind it: a person opens one to look at a site as
     * the company, to sign a login in, or to check what a saved login still sees. It carries no agent, so nothing
     * drives it but the person watching.
     */
    async openForPerson(companyId: string, input: BrowserOpen, user: { id: string }, provision: () => Promise<string>): Promise<BrowserSignIn> {
      if (input.url) validateBrowserUrl(input.url);
      /*
       * The browser opens on the task the person opened it from. Before 2026-11-23 it always opened on the sign-in
       * task, so a person on MYORGA-914 who pressed "Open a browser" landed on MYORGA-358.
       */
      let here: { id: string; identifier: string } | null = null;
      if (input.taskId) {
        const [task] = await db.select({ id: tasks.id, identifier: tasks.identifier }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, input.taskId), browserTaskVisibleTo(user.id))).limit(1);
        if (!task) throw new NotFoundError("Task not found", { taskId: input.taskId });
        here = task;
      }
      const rows = await db.select().from(toolConnections).where(eq(toolConnections.companyId, companyId));
      const available = rows.find(row => row.enabled && providerOf(row) === "self_hosted");
      if (!available && input.identityId) throw new NotFoundError("No enabled browser holds that saved login");
      const connection = available ?? await connectionRow(companyId, await provision());
      const identity = input.identityId ? await requireIdentity(companyId, connection.id, input.identityId) : null;
      /*
       * A browser for a saved login opens at the login's site, as the sign-in flow does. On 2026-11-25 it opened on a
       * blank page, and the person saw a white box and no site to sign in to.
       */
      const url = input.url ?? identity?.checkUrl ?? undefined;
      // The profile of the saved login, else of the function of the task the person is on.
      const scope = await browserScopeOfTask(db, companyId, here?.id ?? null);
      if (identity && !loginInScope(identity, scope)) throw new ForbiddenError("That saved login belongs to another team");
      // One window: the browser already open goes where they asked, rather than a second one being refused. It
      // moves to the task the person is on.
      const already = await openBrowserOfPerson(companyId, connection.id, identity, scope, user.id);
      if (already) {
        if (here && already.taskId !== here.id) await db.update(browserSessions).set({ taskId: here.id, updatedAt: new Date() }).where(eq(browserSessions.id, already.id));
        const handle = await reach(already);
        if (handle && url) await handle.navigate(url).catch(() => undefined);
        const open = await instanceOf(already.id);
        const taskId = here?.id ?? already.taskId;
        const [where] = here ? [here] : await db.select({ identifier: tasks.identifier }).from(tasks).where(eq(tasks.id, taskId)).limit(1);
        return { taskId, taskIdentifier: where?.identifier ?? "", browserId: open?.id ?? already.id };
      }
      const task = here ?? (await signInTask(companyId, user));
      const opened = await openLocal(connection, { taskId: task.id, agentId: null, identity, scope, ...(url ? { url } : {}) });
      const instance = await instanceOf(opened.session.id);
      return { taskId: task.id, taskIdentifier: task.identifier, browserId: instance?.id ?? opened.session.id };
    },

    /** The live view, answered to the tab that asked and held there. The provider is asked again every time, so a closed browser is not opened from a stale address. */
    async viewer(companyId: string, taskId: string, browserId: string, viewport: BrowserViewportPreset = "fit"): Promise<BrowserViewer> {
      const { s, instance } = await humanBrowser(companyId, taskId, browserId);
      if (!instance || instance.status !== "active" || !LIVE.includes(s.status as BrowserSessionStatus) || s.stopRequested === "end") throw new ConflictError("This browser is not open any more");
      if (s.provider === "self_hosted") {
        /*
         * Attached here, so any replica can serve the view.
         *
         * The endpoint is on the row (D4), so a replica that did not launch the browser reaches it from the row
         * and the vault. Asking for a handle this process already holds would answer "not open any more" on
         * every replica but one.
         */
        requireLocal();
        if (!(await reach(s))) throw new ConflictError("This browser is not open any more");
        /*
         * One socket, not a proxy chain.
         *
         * The old live view was a stream of base64 JPEG inside JSON inside server-sent events, with the
         * person's keys going back the other way as one HTTP request per batch. That costs a third more bytes
         * than the picture, a parse of every frame on the tab's main thread, and a round trip per keystroke,
         * which is why it lagged wherever the browser ran. A socket carries the frames as bytes and the keys
         * back up the same connection, in the order they were made.
         *
         * The ticket is what the socket is opened with: a WebSocket handshake carries no bearer header, and a
         * credential in a URL has to be short-lived and single-use.
         */
        const ticket = newTicket({ companyId, taskId, browserId: instance.id });
        const path = `${deps.apiPrefix ?? "/api/v1"}/companies/${companyId}/tasks/${taskId}/browsers/${instance.id}/live?ticket=${ticket}`;
        return { url: deps.publicUrl ? `${deps.publicUrl.replace(/^http/, "ws")}${path}` : path, viewport };
      }
      const detail = await clientFor(await keyFor(s)).browser(instance.providerBrowserId);
      if (detail.status !== "active" || (detail.agentSessionId && detail.agentSessionId !== s.providerSessionId)) throw new ConflictError("This browser is not open any more");
      return { url: viewerUrlOf(detail.liveUrl), viewport };
    },

    /**
     * The browser as a page a person opens in a tab.
     *
     * The browser itself is a real window on a display in its own container, and noVNC is that display as a web
     * page. This hands back an address on this server, with a ticket in it, which the server proxies to the
     * relay. Nothing is forwarded by hand, no port is known to anybody, and the relay's token never leaves this
     * process. Null where there is no display to open: a browser the control plane runs itself has none.
     */
    async windowUrl(companyId: string, taskId: string, browserId: string): Promise<{ url: string } | null> {
      const { s, instance } = await humanBrowser(companyId, taskId, browserId);
      if (!instance || !LIVE.includes(s.status as BrowserSessionStatus)) return null;
      if (!(await desktopRelayOf(s))) return null;
      const ticket = newTicket({ companyId, taskId, browserId: instance.id }, WINDOW_TICKET_MS);
      const path = `${deps.apiPrefix ?? "/api/v1"}/companies/${companyId}/tasks/${taskId}/browsers/${instance.id}/window/?ticket=${ticket}`;
      return { url: deps.publicUrl ? `${deps.publicUrl}${path}` : path };
    },

    /** The relay this browser's display is on, for the routes that proxy it. Null where it has no display. */
    async windowRelay(companyId: string, taskId: string, browserId: string, takeover = false): Promise<DesktopRelay | null> {
      const { s } = await humanBrowser(companyId, taskId, browserId);
      const relay = await desktopRelayOf(s);
      if (relay && takeover && s.agentId && !s.handoffAt) await db.update(browserSessions).set({ handoffAt: new Date(), idleDeadline: null }).where(and(eq(browserSessions.id, s.id), inArray(browserSessions.status, ["running", "idle"])));
      return relay;
    },

    /**
     * The live socket, from the handshake's point of view: is this ticket good for this browser?
     *
     * The socket is attached outside the HTTP app, so this is the whole of its authorisation: the ticket names
     * one browser and lasts a minute.
     */
    acceptTicket(ticket: string, of: { companyId: string; taskId: string; browserId: string }): boolean {
      return spendTicket(ticket, of);
    },

    /** The tab is open and somebody is looking: an idle browser's close is pushed out. Never starts anything, never extends the provider's lifetime. */
    async presence(companyId: string, taskId: string, browserId: string): Promise<{ accepted: boolean }> {
      const { s, instance } = await humanBrowser(companyId, taskId, browserId);
      if (!instance || instance.status !== "active" || !["running", "idle"].includes(s.status) || s.stopRequested === "end") throw new ConflictError("This browser is not open any more");
      // Not `touch`: a watch is not a use, and the idle clock reads `updatedAt`.
      await db.update(browserSessions).set({ watchedAt: new Date() }).where(eq(browserSessions.id, s.id));
      if (s.provider === "self_hosted") {
        if (!s.keepOpen) await touchLocal(s);
        return { accepted: true };
      }
      if (s.status !== "idle" || s.keepOpen) return { accepted: true };
      const now = Date.now();
      const deadline = new Date(Math.min(now + BROWSER_IDLE_MS, instance.expiresAt?.getTime() ?? Infinity));
      if (s.idleDeadline && s.idleDeadline.getTime() >= deadline.getTime() - 60_000) return { accepted: true };
      const updated = await db.update(browserSessions).set({ idleDeadline: deadline, updatedAt: new Date(now) }).where(and(eq(browserSessions.id, s.id), eq(browserSessions.status, "idle"), isNull(browserSessions.stopRequested))).returning({ id: browserSessions.id });
      return { accepted: updated.length > 0 };
    },

    async control(companyId: string, taskId: string, browserId: string, action: BrowserControl["action"]): Promise<TaskBrowser> {
      const { s } = await humanBrowser(companyId, taskId, browserId);
      if (action === "keep_open") {
        const [updated] = await db.update(browserSessions).set(touch({ keepOpen: true, idleDeadline: null })).where(eq(browserSessions.id, s.id)).returning();
        await note(s, "kept_open");
        return view(updated as SessionRow);
      }
      return view(await control(s, action));
    },

    /** Resize the hosted browser's viewport over its CDP address, which is checked to be the provider's own before a socket is opened. */
    async resize(companyId: string, taskId: string, browserId: string, preset: BrowserViewportPreset): Promise<BrowserViewer["viewport"]> {
      const { s, instance } = await humanBrowser(companyId, taskId, browserId);
      if (!instance || instance.status !== "active" || !["running", "idle"].includes(s.status)) throw new ConflictError("This browser is not open any more");
      const size = BROWSER_VIEWPORT_PRESETS.find((p) => p.id === preset);
      if (s.provider === "self_hosted") {
        const handle = requireLocal().get(s.id);
        if (!handle) throw new ConflictError("This browser is not open any more");
        await handle.resize(size?.width ?? DEFAULT_VIEWPORT.width, size?.height ?? DEFAULT_VIEWPORT.height, preset === "phone" || preset === "tablet");
        return preset;
      }
      const detail = await clientFor(await keyFor(s)).browser(instance.providerBrowserId);
      if (!detail.cdpUrl) throw new ConflictError("This browser does not support resizing. Ask the agent to open a new browser, then try again.");
      const url = cdpUrlOf(detail.cdpUrl, instance.providerBrowserId);
      if (!size) await cdp(url, "Emulation.clearDeviceMetricsOverride", {});
      else await cdp(url, "Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: preset === "phone" || preset === "tablet" });
      return preset;
    },

    async settings(companyId: string, connectionId: string): Promise<BrowserSettings> {
      return settingsFor(companyId, connectionId);
    },
    async saveSettings(companyId: string, connectionId: string, input: BrowserSettings): Promise<BrowserSettings> {
      await db
        .insert(browserSettings)
        .values({ connectionId, companyId, allowedProfileIds: input.allowedProfileIds, maxCostUsd: input.maxCostUsd === null ? null : String(input.maxCostUsd), view: input.view })
        .onConflictDoUpdate({ target: browserSettings.connectionId, set: { allowedProfileIds: input.allowedProfileIds, maxCostUsd: input.maxCostUsd === null ? null : String(input.maxCostUsd), view: input.view, updatedAt: new Date() } });
      return settingsFor(companyId, connectionId);
    },
    /** Every profile the provider holds for this connection's key, for the settings page to pick from. */
    async profiles(companyId: string, connectionId: string, teamId: string | null = null): Promise<Array<{ id: string; name: string | null }>> {
      const [row] = await db.select({ config: toolConnections.config }).from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId))).limit(1);
      if (!row) throw new NotFoundError("Connection not found", { connectionId });
      if (providerOf(row) === "self_hosted") return (await db.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.connectionId, connectionId))).orderBy(asc(browserIdentities.name))).filter((r) => loginInScope(r, teamId)).map((r) => ({ id: r.id, name: r.name }));
      const resolved = await deps.secrets.resolveForTool({ companyId, connectionId, agentId: null, runId: null, taskId: null });
      if (!resolved.ok) throw new ConflictError("This connection is waiting on a credential", { missing: resolved.missing, refused: resolved.refused });
      const apiKey = (resolved.values[KEY_HEADER] ?? "").trim();
      if (!apiKey) throw new ConflictError("This connection has no key; connect it again");
      return clientFor(apiKey).profiles();
    },

    // ---- saved logins, for the connection page and the Browser tab ----

    async identityInventory(companyId: string, connectionId: string, userId: string): Promise<BrowserIdentity[]> {
      await connectionRow(companyId, connectionId);
      const rows = await db.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, companyId),
        eq(browserIdentities.connectionId, connectionId), eq(browserIdentities.profileQuarantined, false))).orderBy(asc(browserIdentities.name));
      const sourceTasks = await identityTasks(companyId, userId, [...new Set(rows.flatMap(row => row.teamId ? [row.teamId] : []))]);
      return rows.flatMap(row => {
        if (!row.teamId) return [identityView(row)];
        const sourceTaskId = sourceTasks.get(row.teamId);
        return sourceTaskId ? [{ ...identityView(row), sourceTaskId, teamId: row.teamId }] : [];
      });
    },

    async listIdentities(companyId: string, connectionId: string, teamId: string | null = null): Promise<BrowserIdentity[]> {
      await connectionRow(companyId, connectionId);
      return (await db.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.connectionId, connectionId))).orderBy(asc(browserIdentities.name))).filter((row) => loginInScope(row, teamId)).map(identityView);
    },
    /** `businessFunctionId` gives the login to one function that signs in apart (`browser-scope`). Null shares it. */
    async createIdentity(companyId: string, connectionId: string, input: BrowserIdentityCreate, teamId: string | null = null): Promise<BrowserIdentity> {
      await connectionRow(companyId, connectionId);
      // The device is the browser the company's default environment has, so the user agent is a real one and not a guess.
      const device = await throwaway(companyId, "device", DEFAULT_VIEWPORT, async (probe): Promise<BrowserDevice> => {
        const base = await defaultDevice(probe);
        const over = input.device ?? {};
        return { userAgent: over.userAgent ?? base.userAgent, width: over.width ?? base.width, height: over.height ?? base.height, timezone: over.timezone ?? base.timezone, locale: over.locale ?? base.locale };
      }, await profileIdFor(companyId, connectionId, null, teamId));
      const id = newId();
      const origins = input.origins.map((o) => new URL(o).origin);
      if (input.proxyUrl) await deps.secrets.put(companyId, identityKeys(id).proxy, input.proxyUrl);
      const [row] = await db.insert(browserIdentities).values({ id, companyId, connectionId, name: input.name, origins, checkUrl: input.checkUrl ?? `${origins[0]}/`, device, hasProxy: Boolean(input.proxyUrl), hasState: false, status: "needs_sign_in", statusDetail: "Not signed in yet", teamId }).returning();
      return identityView(row!);
    },
    async patchIdentity(companyId: string, connectionId: string, id: string, patch: BrowserIdentityPatch, teamId: string | null = null): Promise<BrowserIdentity> {
      await connectionRow(companyId, connectionId);
      const row = await requireIdentity(companyId, connectionId, id);
      if (!loginInScope(row, teamId)) throw new NotFoundError("Saved login not found", { identityId: id });
      const next: Partial<typeof browserIdentities.$inferInsert> = { updatedAt: new Date() };
      if (patch.name !== undefined) next.name = patch.name;
      if (patch.origins !== undefined) next.origins = patch.origins.map((o) => new URL(o).origin);
      if (patch.checkUrl !== undefined) next.checkUrl = patch.checkUrl;
      if (patch.proxyUrl !== undefined) {
        if (patch.proxyUrl === null) {
          if (row.hasProxy) await deps.secrets.remove(companyId, identityKeys(id).proxy);
          next.hasProxy = false;
        } else {
          await deps.secrets.put(companyId, identityKeys(id).proxy, patch.proxyUrl);
          next.hasProxy = true;
        }
      }
      const [updated] = await db.update(browserIdentities).set(next).where(eq(browserIdentities.id, id)).returning();
      return identityView(updated!);
    },
    async deleteIdentity(companyId: string, connectionId: string, id: string, teamId: string | null = null): Promise<void> {
      await connectionRow(companyId, connectionId);
      const row = await requireIdentity(companyId, connectionId, id);
      if (!loginInScope(row, teamId)) throw new NotFoundError("Saved login not found", { identityId: id });
      const keys = identityKeys(id);
      if (row.hasState) await deps.secrets.remove(companyId, keys.state).catch(() => undefined);
      if (row.hasProxy) await deps.secrets.remove(companyId, keys.proxy).catch(() => undefined);
      await db.delete(browserIdentities).where(eq(browserIdentities.id, id));
      const [settings] = await db.select().from(browserSettings).where(eq(browserSettings.connectionId, connectionId)).limit(1);
      if (settings?.allowedProfileIds.includes(id)) await db.update(browserSettings).set({ allowedProfileIds: settings.allowedProfileIds.filter((p) => p !== id), updatedAt: new Date() }).where(eq(browserSettings.connectionId, connectionId));
    },
    /**
     * Does the login still hold? The check loads the check URL in the connection's kept profile, and the page answers.
     *
     * Before 2026-11-25 the check ran in a throwaway profile with the cookies copied in. Google treats a copied session
     * as a second device and can sign the account out, so a daily check could end the sign-in it checked. Now the check
     * is a tab in the profile, and nothing is copied into a profile that has its own sign-ins. When another process
     * holds the profile, the check waits for the next hour.
     */
    async checkIdentity(companyId: string, connectionId: string, id: string, teamId: string | null = null): Promise<BrowserIdentity> {
      await connectionRow(companyId, connectionId);
      const row = await requireIdentity(companyId, connectionId, id);
      if (!loginInScope(row, teamId)) throw new NotFoundError("Saved login not found", { identityId: id });
      const local = requireLocal();
      const profileId = await profileIdFor(companyId, connectionId, row, row.teamId);

      const warmProfile = (await local.profiles()).includes(profileId);
      type Verdict = ReturnType<typeof judge>;
      const verdict = await throwaway(companyId, "check", { ...DEFAULT_VIEWPORT, identity: await identityInput(row), cookies: await readJar(companyId, connectionId, row.teamId, row), profileId, warmProfile }, async (handle): Promise<Verdict> => {
        let page: PageSnapshot;
        try {
          page = await handle.navigate(row.checkUrl);
        } catch (err) {
          // A page that could not be loaded — the proxy down, DNS, a timeout — says nothing about the login,
          // so nothing about it changes: not the status, not its detail, not the stamp. One behaviour for the
          // person's check (this sentence, as a 409) and the hourly one (a warning in the log, tried again next
          // hour), because the alternative is a proxy outage turning into a login agents are refused.
          throw new ConflictError(`The check could not load the page: ${messageOf(err)}`, { identityId: id });
        }
        const judged: Verdict = row.hasState ? judge(page.url, page.tree) : { status: "needs_sign_in", detail: "Not signed in yet" };
        if (judged.status === "signed_in") {
          const state = await handle.exportState(row.origins);
          await deps.secrets.put(companyId, identityKeys(id).state, JSON.stringify(state));
        }
        return judged;
      });
      const now = new Date();
      const checked = { statusDetail: verdict.detail, lastCheckedAt: now, updatedAt: now };
      if (verdict.status === "signed_in") {
        const updated = await db.transaction((tx) => recordBrowserSignIn(tx, companyId, id, { ...checked, lastSavedAt: now }));
        return identityView(updated);
      }
      const [updated] = await db.update(browserIdentities).set({ ...checked, status: verdict.status }).where(eq(browserIdentities.id, id)).returning();
      return identityView(updated!);
    },
    async signInTaskForRequest(companyId: string, user: { id: string }, teamId: string | null, sourceTaskId: string | null) {
      if (sourceTaskId) {
        const [visible] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, sourceTaskId), browserTaskVisibleTo(user.id)));
        if (visible && (!teamId || await browserScopeOfTask(db, companyId, visible.id) === teamId)) return visible.id;
      }
      return (await signInTask(companyId, user, teamId)).id;
    },
    /** A browser for a person to sign in with, on the company's sign-in task, already at the site. */
    async signIn(companyId: string, connectionId: string, id: string, user: { id: string }, teamId: string | null = null, sourceTaskId?: string | null): Promise<BrowserSignIn> {
      const connection = await connectionRow(companyId, connectionId);
      const row = await requireIdentity(companyId, connectionId, id);
      if (!loginInScope(row, teamId)) throw new NotFoundError("Saved login not found", { identityId: id });
      const [sourceTask] = sourceTaskId ? await db.select({ id: tasks.id, identifier: tasks.identifier }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, sourceTaskId))) : [];
      if (teamId && (!sourceTask || await browserScopeOfTask(db, companyId, sourceTask.id) !== teamId)) throw new ForbiddenError("This login needs a task belonging to its team");
      const task = sourceTask ?? await signInTask(companyId, user);
      // One window: a browser this person already has open is sent to the site rather than refused a second one.
      const already = await openBrowserOfPerson(companyId, connectionId, row, row.teamId, user.id);
      if (already) {
        const handle = await reach(already);
        if (handle && row.checkUrl) await handle.navigate(row.checkUrl).catch(() => undefined);
        const open = await instanceOf(already.id);
        const [where] = await db.select({ id: tasks.id, identifier: tasks.identifier }).from(tasks).where(eq(tasks.id, already.taskId)).limit(1);
        return { taskId: already.taskId, taskIdentifier: where?.identifier ?? task.identifier, browserId: open?.id ?? already.id };
      }
      let opened: Awaited<ReturnType<typeof openLocal>>;
      try {
        opened = await openLocal(connection, { taskId: task.id, agentId: null, identity: row, scope: row.teamId, url: row.checkUrl });
      } catch (err) {
        if (!(err instanceof ValidationError)) throw err;
        opened = await openLocal(connection, { taskId: task.id, agentId: null, identity: row, scope: row.teamId });
      }
      const instance = await instanceOf(opened.session.id);
      return { taskId: task.id, taskIdentifier: task.identifier, browserId: instance?.id ?? opened.session.id };
    },
    /** The person signed in through the live view: keep it, in the identity they chose or a new one named now. */
    async saveLogin(companyId: string, taskId: string, browserId: string, input: BrowserSaveLogin): Promise<BrowserIdentity> {
      const { s } = await humanBrowser(companyId, taskId, browserId);
      if (s.provider !== "self_hosted") throw new ConflictError("A hosted browser's logins are kept by the provider as profiles");
      requireLocal();
      const handle = LIVE.includes(s.status as BrowserSessionStatus) ? await reach(s) : null;
      if (!handle) throw new ConflictError("This browser is not open any more");
      let identity: IdentityRow;
      if (input.identityId) {
        identity = await requireIdentity(companyId, s.connectionId, input.identityId);
        if (!loginInScope(identity, s.teamId)) throw new ConflictError("That saved login belongs to another team; save this browser's login as a new one");
      } else {
        const current = await handle.currentOrigin();
        const origins = (input.origins?.length ? input.origins : current ? [current] : []).map((o) => new URL(o).origin);
        if (origins.length === 0) throw new ValidationError("Say which site this login is for; the browser is not on one");
        const [existing] = s.identityId ? await db.select().from(browserIdentities).where(eq(browserIdentities.id, s.identityId)).limit(1) : [];
        const device = existing?.device ?? (await defaultDevice(handle));
        const [row] = await db.insert(browserIdentities).values({ id: newId(), companyId, connectionId: s.connectionId, name: input.name!, origins, checkUrl: `${origins[0]}/`, device, hasProxy: false, hasState: false, status: "unknown", teamId: s.teamId }).returning();
        identity = row!;
      }
      await writeBack(s, handle, identity);
      const now = new Date();
      await db.update(browserSessions).set({ identityId: identity.id, updatedAt: now }).where(eq(browserSessions.id, s.id));
      const updated = await db.transaction((tx) => recordBrowserSignIn(tx, companyId, identity.id, { statusDetail: "Saved from the live view", lastCheckedAt: now, updatedAt: now }));
      // Allowed by default once a person has gone to the trouble of signing it in; the settings page can take it off.
      const [settings] = await db.select().from(browserSettings).where(eq(browserSettings.connectionId, s.connectionId)).limit(1);
      if (!settings) await db.insert(browserSettings).values({ connectionId: s.connectionId, companyId, allowedProfileIds: [identity.id], maxCostUsd: null });
      else if (!settings.allowedProfileIds.includes(identity.id)) await db.update(browserSettings).set({ allowedProfileIds: [...settings.allowedProfileIds, identity.id], updatedAt: now }).where(eq(browserSettings.connectionId, s.connectionId));
      return identityView(updated!);
    },
    /**
     * The person pressed "I have signed in". The server takes the word of the person. The login is saved from this
     * browser as it is, whatever page is open: after a sign-in a site often leaves the person on a page of another
     * site, or on a page that shows no account. The agent that asked checks in the browser afterwards.
     *
     * On 2026-11-24 the person signed in and could not tell what to do next. Save login sat at the bottom of the
     * panel, off the screen. This is now the one action that finishes a sign-in. The browser stays open.
     * The route answers the ask that waited on the login.
     */
    async confirmSignIn(companyId: string, taskId: string, browserId: string): Promise<BrowserIdentity> {
      const { s, handle } = await personBrowser(companyId, taskId, browserId);
      if (!s.identityId) throw new ConflictError("This browser has no saved login to sign in");
      const identity = await requireIdentity(companyId, s.connectionId, s.identityId);
      if (!loginInScope(identity, s.teamId)) throw new ForbiddenError("That saved login belongs to another team");
      await writeBack(s, handle, identity);
      const now = new Date();
      const updated = await db.transaction((tx) => recordBrowserSignIn(tx, companyId, identity.id, { statusDetail: "The boss said that they signed in", lastCheckedAt: now, lastSavedAt: now, updatedAt: now }));
      // Allowed to agents, as a saved login always was once a person signed it in.
      const [settings] = await db.select().from(browserSettings).where(eq(browserSettings.connectionId, s.connectionId)).limit(1);
      if (!settings) await db.insert(browserSettings).values({ connectionId: s.connectionId, companyId, allowedProfileIds: [identity.id], maxCostUsd: null });
      else if (!settings.allowedProfileIds.includes(identity.id)) await db.update(browserSettings).set({ allowedProfileIds: [...settings.allowedProfileIds, identity.id], updatedAt: now }).where(eq(browserSettings.connectionId, s.connectionId));
      /*
       * The browser stays open. On 2026-11-25 the close after a sign-in lost the person's Google cookies, and the person
       * then found a closed browser in the Browser tab. Agents' browsers open as tabs in this one, in the same profile.
       */
      log.info("a person said they signed in", { companyId, identityId: identity.id });
      return identityView(updated!);
    },
    /**
     * Proof that an agent is on a page now (P3.3): the fact store asks before it writes a fact saying `browser`.
     *
     * True only when this agent holds a live session whose browser is on that origin now. The server never
     * takes the caller's word. Three answers are false: no live session, no handle this replica can build,
     * and a browser on another origin. The fact then records `agent`.
     *
     * A hosted browser answers false. Its pages are driven at the provider, so nothing here reads the origin.
     */
    async readsOrigin(companyId: string, agentId: string, origin: string): Promise<boolean> {
      const wanted = originOrNull(origin);
      if (!wanted) return false;
      const rows = await db
        .select()
        .from(browserSessions)
        .where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.agentId, agentId), inArray(browserSessions.status, LIVE)));
      for (const s of rows) {
        // A handle this replica cannot build proves nothing. The next session of the same agent gets its turn.
        const handle = await handleFor(s).catch(() => null);
        if (!handle) continue;
        const current = await handle.currentOrigin().catch(() => null);
        if (current && originOrNull(current) === wanted) {
          log.info("a browser proved where a number was read", { companyId, agentId, sessionId: s.id, origin: wanted });
          return true;
        }
      }
      return false;
    },

    /** For the attention feed: every saved login a person needs to renew. */
    async needingSignIn(companyId: string, userId: string | null = null) {
      const rows = await db.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.status, "needs_sign_in"), eq(browserIdentities.profileQuarantined, false)));
      const result = [];
      const sourceTasks = await identityTasks(companyId, userId, rows.flatMap(row => row.teamId ? [row.teamId] : []));
      for (const login of rows) {
        const taskId = login.teamId ? sourceTasks.get(login.teamId) ?? null : null;
        if (login.teamId && !taskId) continue;
        result.push({ id: login.id, connectionId: login.connectionId, name: login.name, since: (login.lastCheckedAt ?? login.updatedAt).toISOString(), teamId: login.teamId, taskId });
      }
      return result;
    },

    /**
     * The company's egress proxy (D6), set or cleared. The address goes to the vault and the settings say only
     * which kind; the order is what keeps the two honest: a kind that says `proxy` is written after the address
     * is in the vault, and cleared before the address leaves it, so no launch reads `proxy` over an empty vault.
     */
    async setEgress(companyId: string, proxyUrl: string | null): Promise<CompanyBrowserEgress> {
      const kind: CompanyBrowserEgress["kind"] = proxyUrl === null ? "none" : "proxy";
      const say = () =>
        db.transaction(async (tx) => {
          const company = await lockCompany(tx, companyId);
          if (!company) throw new NotFoundError("Organization not found", { companyId });
          const settings = settingsOf(company);
          await updateCompany(tx, companyId, { settings: { ...settings, browsers: { ...settings.browsers, egress: { kind } } } });
        });
      if (proxyUrl !== null) {
        await deps.secrets.put(companyId, EGRESS_PROXY_KEY, proxyUrl);
        await say();
      } else {
        await say();
        await deps.secrets.remove(companyId, EGRESS_PROXY_KEY).catch((err: unknown) => {
          if (!(err instanceof NotFoundError)) throw err; // Never set, or cleared twice: either is clear.
        });
      }
      return { kind };
    },

    /**
     * The hourly phase (D7): every saved login an agent may open — one its connection's settings allow, the same
     * rule `browser_profiles` applies — is checked once a day on the company's default environment, so a login
     * that lapsed is in the attention feed before a task fails on it rather than after. `checkIdentity` writes
     * the verdict and stamps `last_checked_at`, so a login checked by hand waits its day from then. At most five
     * per company per run, oldest first: the rest are an hour later, and a company with forty logins does not
     * hold a browser for the hour. One that cannot be checked — no environment would answer — is a warning and
     * the next hour's turn, not a stamp: nothing was learned about it.
     */
    async checkDueIdentities(now: Date = new Date()): Promise<number> {
      if (!deps.local) return 0;
      const cutoff = new Date(now.getTime() - IDENTITY_CHECK_INTERVAL_MS);
      const due = await db
        .select({ identity: browserIdentities, allowed: browserSettings.allowedProfileIds })
        .from(browserIdentities)
        .leftJoin(browserSettings, eq(browserSettings.connectionId, browserIdentities.connectionId))
        .where(or(isNull(browserIdentities.lastCheckedAt), lt(browserIdentities.lastCheckedAt, cutoff)))
        .orderBy(sql`${browserIdentities.lastCheckedAt} asc nulls first`, asc(browserIdentities.createdAt));
      const taken = new Map<string, number>();
      let checked = 0;
      for (const { identity, allowed } of due) {
        if (identity.profileQuarantined || !allowed?.includes(identity.id)) continue;
        const n = taken.get(identity.companyId) ?? 0;
        if (n >= IDENTITY_CHECKS_PER_RUN) continue;
        taken.set(identity.companyId, n + 1);
        try {
          await service.checkIdentity(identity.companyId, identity.connectionId, identity.id, identity.teamId);
          checked += 1;
        } catch (err) {
          log.warn("a saved login's scheduled check could not run; it is tried again next hour", { companyId: identity.companyId, identityId: identity.id, message: messageOf(err) });
        }
      }
      return checked;
    },

    /** The clock: every live session that is due. Rides the runtime tick. */
    async sweep(now: Date = new Date()): Promise<number> {
      const endedLeases = db.select({ id: environmentLeases.id }).from(environmentLeases).where(inArray(environmentLeases.status, ["released", "pending_cleanup", "failed"]));
      const routable = or(isNull(browserSessions.processHost), eq(browserSessions.processHost, hostname()), eq(browserSessions.portable, true), inArray(browserSessions.environmentLeaseId, endedLeases), and(eq(browserSessions.status, "starting"), isNull(browserSessions.endpointRef)));
      const due = await db.select().from(browserSessions).where(and(inArray(browserSessions.status, LIVE), lte(browserSessions.nextPollAt, now), routable)).orderBy(asc(browserSessions.nextPollAt)).limit(50);
      for (const s of due) await reconcile(s, now);
      await wakeBrowserWaiters(db, deps.wakes, undefined, now);
      return due.length;
    },

    /** Called before a connection's credential goes: nothing may keep browsing on a key that is being removed. */
    async stopAllFor(companyId: string, connectionId: string): Promise<void> {
      for (const s of await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.connectionId, connectionId), inArray(browserSessions.status, LIVE)))) {
        try {
          await control(s, "end");
        } catch (err) {
          log.warn("browser could not be closed before its credential went", { sessionId: s.id, message: messageOf(err) });
          await db.update(browserSessions).set(touch({ status: "closed", error: "Closed when its connection was removed" })).where(eq(browserSessions.id, s.id));
          await endLease(s);
        }
      }
    },

    /** Remove the team's owned profiles after its active browsers have closed. */
    async forgetTeam(companyId: string, teamId: string): Promise<void> {
      const sessions = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.teamId, teamId), eq(browserSessions.profileQuarantined, false), inArray(browserSessions.status, LIVE)));
      for (const session of sessions) await control(session, "end");
      const logins = await db.select().from(browserIdentities).where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.teamId, teamId), eq(browserIdentities.profileQuarantined, false)));
      const connections = await db.select().from(toolConnections).where(eq(toolConnections.companyId, companyId));
      const profiles = new Map<string, string>();
      for (const connection of connections.filter(row => providerOf(row) === "self_hosted")) {
        const profile = await resolveBrowserProfile(db, companyId, connection.id, null, teamId);
        profiles.set(profile.profileId, cookieJarKey(profile.jarConnectionId, profile.jarScope));
      }
      for (const login of logins) {
        if (login.hasProxy) {
          const profile = await resolveBrowserProfile(db, companyId, login.connectionId, login, teamId);
          profiles.set(profile.profileId, cookieJarKey(profile.jarConnectionId, profile.jarScope));
        }
        await this.deleteIdentity(companyId, login.connectionId, login.id, teamId);
      }
      for (const [profileId, jarKey] of profiles) {
        await jarSaves.get(jarKey)?.catch(() => undefined);
        await deps.secrets.remove(companyId, jarKey).catch(() => undefined);
        await deps.local?.launcher?.removeProfile?.(profileId);
      }
    },

    /**
     * Part E, Task E5: at start each Chromium on this instance's own folders that started before this server did is a
     * left-over of an older server. Each is killed. A process on any other folder, or a newer one, is never touched.
     */
    async reapLeftovers(startedBefore: number): Promise<number> {
      const live = await db.select({ profile: browserSessions.processProfileId }).from(browserSessions).where(and(eq(browserSessions.provider, "self_hosted"), inArray(browserSessions.status, LIVE)));
      const exemptProfileIds = live.flatMap(s => s.profile ? [s.profile] : []);
      const killed = (await deps.local?.launcher?.reapLeftovers?.({ startedBefore, ...(exemptProfileIds.length ? { exemptProfileIds } : {}) }).catch((err: unknown) => {
        log.warn("left-over browsers could not be looked for", { message: messageOf(err) });
        return 0;
      })) ?? 0;
      if (killed > 0) log.warn("left-over browsers of an older server were killed at start", { killed });
      return killed;
    },

    /** A distributed API or worker owns its CDP sockets. The relay owns the browser's lifetime. */
    detachAll(): void {
      deps.local?.detachAll();
    },

    /** End this worker's unprotected sessions and detach sockets for human handoffs and retained tabs. */
    async closeAll(): Promise<void> {
      const local = deps.local;
      if (!local) return;
      const live = await db.select().from(browserSessions).where(and(eq(browserSessions.provider, "self_hosted"), inArray(browserSessions.status, LIVE)));
      for (const s of live) {
        const handle = local.get(s.id);
        if (!handle || handle.mode !== "open") continue;
        if (s.handoffAt || s.keepOpen || !s.agentId || watched(s)) {
          handle.detach();
          continue;
        }
        await closeLocal(s).catch((err: unknown) => log.warn("browser could not be closed at shutdown", { sessionId: s.id, message: messageOf(err) }));
      }
      await local.closeAll();
    },

    /** For tests: a key the service would otherwise only learn at session open. */
    rememberKey(sessionId: string, apiKey: string) {
      keys.set(sessionId, apiKey);
    },
  };

  // Socket upgrades and window resources can land on any API replica. The caller must already
  // be authorized to mint a ticket. Bind it to the exact scope, a random nonce, and its expiry.
  const ticketKey = deps.ticketKey ? Buffer.from(deps.ticketKey, "hex") : randomBytes(32);
  const WINDOW_TICKET_MS = 12 * 60 * 60_000;
  type TicketScope = { companyId: string; taskId: string; browserId: string };
  function signature(scope: TicketScope, payload: string): Buffer {
    const signed = JSON.stringify(["browser-view-v1", scope.companyId, scope.taskId, scope.browserId, payload]);
    return createHmac("sha256", ticketKey).update(signed).digest();
  }
  function newTicket(scope: TicketScope, lifetime = 60_000): string {
    const payload = `${Date.now() + lifetime}.${randomBytes(16).toString("hex")}`;
    return `${payload}.${signature(scope, payload).toString("hex")}`;
  }
  function spendTicket(ticket: string, scope: TicketScope): boolean {
    const parts = /^(\d{13})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(ticket);
    if (!parts || Number(parts[1]) <= Date.now()) return false;
    return timingSafeEqual(signature(scope, `${parts[1]}.${parts[2]}`), Buffer.from(parts[3]!, "hex"));
  }

  /**
   * A browser this person already has open and can be sent where they are going, if there is one.
   *
   * The full browser image is one display with one window on it, so a second browser is refused outright. A
   * person asking to sign in does not want a second window anyway: they want the one in front of them to go to
   * the site. So the open one is taken, sent where they are going, and handed back.
   *
   * `wanted` is the saved login they asked for. A browser's cookie jar, its proxy and its device are fixed when
   * it starts, so an open window is handed back only where a fresh one would be the same window:
   *
   * - they asked for no login, or
   * - it already carries the login they asked for, or
   * - that login has nothing saved and no proxy of its own, and the open window carries no login either. The
   *   open window is then stamped with it, so the list names it and a saved login lands on it.
   *
   * Anything else gets its own window, and a provider that allows only one says so.
   */
  async function openBrowserOfPerson(companyId: string, connectionId: string, wanted: IdentityRow | null, scope: string | null, userId: string): Promise<SessionRow | null> {
    // Only a browser in the same profile: a person's browser of one function never opens another function's login.
    const profile = await profileIdFor(companyId, connectionId, wanted, scope);
    const rows = await db
      .select()
      .from(browserSessions)
      .where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.connectionId, connectionId), eq(browserSessions.profileQuarantined, false), eq(browserSessions.processProfileId, profile), isNull(browserSessions.agentId), inArray(browserSessions.status, LIVE), scope ? eq(browserSessions.teamId, scope) : isNull(browserSessions.teamId)))
      .orderBy(desc(browserSessions.createdAt))
      .limit(1);
    const row = rows[0];
    if (!row || row.stopRequested === "end") return null;
    const [visible] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, row.taskId), browserTaskVisibleTo(userId)));
    if (!visible) throw new ConflictError("The browser profile is in use. Try again after its current window is closed.");
    // The reservation waits for a changing session. Its viewer id is available once it is running.
    if (row.status === "starting" || row.status === "stopping") return null;
    if (!wanted) return (await handleFor(row)) ? row : null;
    const adoptable = !wanted.hasState && !wanted.hasProxy && row.identityId === null;
    if (row.identityId !== wanted.id && !adoptable) return null;
    if (!(await handleFor(row))) return null;
    if (row.identityId !== wanted.id) {
      await db.update(browserSessions).set({ identityId: wanted.id, updatedAt: new Date() }).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.id, row.id)));
      return { ...row, identityId: wanted.id };
    }
    return row;
  }

  /** The open handle of a browser a person is looking at, or a sentence saying why there is none. */
  async function personHandle(companyId: string, taskId: string, browserId: string): Promise<LocalBrowserSession> {
    return (await personBrowser(companyId, taskId, browserId)).handle;
  }
  async function personBrowser(companyId: string, taskId: string, browserId: string): Promise<{ s: SessionRow; handle: LocalBrowserSession }> {
    const { s } = await humanBrowser(companyId, taskId, browserId);
    if (s.provider !== "self_hosted") throw new ConflictError("This browser is driven at the provider; use its live view");
    requireLocal();
    const handle = LIVE.includes(s.status as BrowserSessionStatus) ? await reach(s) : null;
    if (!handle) throw new ConflictError("This browser is not open any more");
    return { s, handle };
  }

  async function humanBrowser(companyId: string, taskId: string, browserId: string): Promise<{ s: SessionRow; instance: InstanceRow | null }> {
    const [instance] = await db.select().from(browserInstances).where(and(eq(browserInstances.companyId, companyId), eq(browserInstances.id, browserId))).limit(1);
    const sessionId = instance?.sessionId ?? browserId;
    const [s] = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.id, sessionId), eq(browserSessions.taskId, taskId))).limit(1);
    if (!s || (s.provider === "self_hosted" && !loginInScope(s, await browserScopeOfCaller(db, companyId, { taskId, agentId: s.agentId })))) throw new NotFoundError("Browser not found", { browserId });
    return { s, instance: instance ?? (await instanceOf(s.id)) };
  }

  return service;
}
export type BrowserService = ReturnType<typeof createBrowserService>;
