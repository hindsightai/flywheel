import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * A browser an agent is driving on a task, which a person can watch and take over.
 *
 * Two providers share this contract: Browser Use Cloud (a hosted browser; part 1) and a Chromium this
 * instance runs itself (part 2). A `TaskBrowser` is what the task's Browser tab shows either way: the
 * session the agent owns, the state of its current run, what it has cost, and when it will close on its own.
 */
export const BROWSER_PROVIDERS = ["browser_use_cloud", "self_hosted"] as const;
export const BrowserProvider = z.enum(BROWSER_PROVIDERS);
export type BrowserProvider = z.infer<typeof BrowserProvider>;

/** A browser nobody is looking at closes after this long; presence pings from the tab renew it. */
export const BROWSER_IDLE_MS = 10 * 60 * 1000;

/** Remote viewport sizes, so a person can see what the agent sees on a phone or a desktop. */
export const BROWSER_VIEWPORT_PRESETS = [
  { id: "phone", label: "Phone", width: 390, height: 844 },
  { id: "tablet", label: "Tablet", width: 768, height: 1024 },
  { id: "laptop", label: "Laptop", width: 1280, height: 800 },
  { id: "desktop", label: "Desktop", width: 1440, height: 900 },
] as const;
export const BrowserViewportPreset = z.enum(["fit", "default", "phone", "tablet", "laptop", "desktop"]);
export type BrowserViewportPreset = z.infer<typeof BrowserViewportPreset>;
export const BrowserViewportRequest = z.object({ preset: BrowserViewportPreset }).meta({ id: "BrowserViewportRequest" });
export type BrowserViewportRequest = z.infer<typeof BrowserViewportRequest>;

export const BROWSER_SESSION_STATUSES = ["starting", "running", "idle", "stopping", "closed", "failed"] as const;
export const BrowserSessionStatus = z.enum(BROWSER_SESSION_STATUSES);
export type BrowserSessionStatus = z.infer<typeof BrowserSessionStatus>;
export const BROWSER_RUN_STATUSES = ["creating", "queued", "running", "completed", "failed", "cancelled"] as const;
export const BrowserRunStatus = z.enum(BROWSER_RUN_STATUSES);
export type BrowserRunStatus = z.infer<typeof BrowserRunStatus>;

/**
 * What the live view of a self-hosted browser shows (D8): `page` is the tab's own screencast, `full` is the whole
 * window as the full browser image's virtual display has it, other tabs and dialogs included. Chosen per
 * connection; served only where the browser runs in the full image, and `TaskBrowser.view` says which it was.
 */
export const BROWSER_VIEWS = ["page", "full"] as const;
export const BrowserView = z.enum(BROWSER_VIEWS);
export type BrowserView = z.infer<typeof BrowserView>;

export const TaskBrowser = z
  .object({
    /** The browser instance; what the viewer and the controls address. Equal to the session id until the provider has opened one. */
    id: Id,
    sessionId: Id,
    taskId: Id,
    /** Null for a browser a person opened to sign an identity in. */
    agentId: Id.nullable(),
    connectionId: Id,
    identityId: Id.nullable(),
    provider: BrowserProvider,
    status: BrowserSessionStatus,
    runStatus: BrowserRunStatus.nullable(),
    /** The run's last word on what it is doing, from the provider's events. */
    progress: z.string().nullable(),
    result: z.string().nullable(),
    costCents: z.number().int().nonnegative(),
    /** When an idle browser closes unless somebody is watching or pressed Keep open. */
    idleDeadline: z.iso.datetime().nullable(),
    keepOpen: z.boolean(),
    /** The provider's own lifetime for the browser, which nothing here extends. */
    expiresAt: z.iso.datetime().nullable(),
    /** The view the live stream actually serves: `full` only when the connection asks for it and the browser runs in the full image. */
    view: BrowserView,
    error: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "TaskBrowser" });
export type TaskBrowser = z.infer<typeof TaskBrowser>;
export const TaskBrowserList = z.object({ items: z.array(TaskBrowser) }).meta({ id: "TaskBrowserList" });

/**
 * One browser on the company's Browser page.
 *
 * The same row as `TaskBrowser`, plus the three things a person needs to recognise it without opening it: the
 * task it belongs to, who opened it, and which saved login it is using. A browser is always on a task, and the
 * Browser page is how a person finds one again without knowing which task that was.
 */
export const CompanyBrowser = TaskBrowser.extend({
  taskIdentifier: z.string().min(1).max(40),
  taskTitle: z.string(),
  /** The agent that opened it, or null when a person did. */
  agentName: z.string().nullable(),
  identityName: z.string().nullable(),
}).meta({ id: "CompanyBrowser" });
export type CompanyBrowser = z.infer<typeof CompanyBrowser>;
export const CompanyBrowserList = z.object({ items: z.array(CompanyBrowser) }).meta({ id: "CompanyBrowserList" });

/**
 * Open a browser as the person, on the company's sign-in task.
 *
 * `url` is where it starts, and the page defaults it to nothing so the browser opens blank. `identityId` opens
 * it with a saved login, which is how a person checks what the team sees when it uses that login.
 */
/** `taskId`: the task the person opens it from. The browser opens on that task. With none, it opens on the sign-in task. */
export const BrowserOpen = z.object({ url: z.url().max(2048).optional(), identityId: Id.optional(), taskId: Id.optional() }).meta({ id: "BrowserOpen" });
export type BrowserOpen = z.infer<typeof BrowserOpen>;

/** Where an open browser is: what the address bar shows, and the page's title. */
/**
 * Where this browser is, and whether the person has signed in yet.
 *
 * `signedIn` is the same reading the saved-login check makes, run on the page the person is looking at. The
 * connect screen watches it so nobody has to tell the product a thing it can see for itself.
 */
export const BrowserPage = z.object({ url: z.string().max(2048), title: z.string().max(400), signedIn: z.boolean().default(false), signedInDetail: z.string().max(200).default("") }).meta({ id: "BrowserPage" });
export type BrowserPage = z.infer<typeof BrowserPage>;
/** Where the person sends it. The server refuses anything that is not a public http address, as it does for an agent. */
export const BrowserNavigate = z.object({ url: z.url().max(2048) }).meta({ id: "BrowserNavigate" });
export type BrowserNavigate = z.infer<typeof BrowserNavigate>;

/** Where to open this browser as a page: a link on this server, good for a minute, that needs nothing installed. */
export const BrowserWindow = z.object({ url: z.string().min(1).max(2048) }).meta({ id: "BrowserWindow" });
export type BrowserWindow = z.infer<typeof BrowserWindow>;

/** The live view. The URL carries a viewer credential, so it is answered to the tab and kept in memory there, never stored. */
export const BrowserViewer = z.object({ url: z.string(), viewport: BrowserViewportPreset }).meta({ id: "BrowserViewer" });
export type BrowserViewer = z.infer<typeof BrowserViewer>;

/** `cancel` stops the run and keeps the browser; `end` closes the browser; `keep_open` waives the idle close. */
export const BrowserControl = z.object({ action: z.enum(["cancel", "end", "keep_open"]) }).meta({ id: "BrowserControl" });
export type BrowserControl = z.infer<typeof BrowserControl>;

/** A saved browser profile at the provider: logins that persist between sessions. Named here, never its contents. */
export const BrowserProfile = z.object({ id: z.string(), name: z.string().nullable() }).meta({ id: "BrowserProfile" });
export const BrowserProfileList = z.object({ items: z.array(BrowserProfile) }).meta({ id: "BrowserProfileList" });

/** Per-connection settings: which saved profiles an agent may open, the most one run may cost, and which live view to show. */
export const BrowserSettings = z
  .object({ allowedProfileIds: z.array(z.string().min(1).max(200)).max(100).default([]), maxCostUsd: z.number().positive().finite().nullable().default(null), view: BrowserView.default("page") })
  .meta({ id: "BrowserSettings" });
export type BrowserSettings = z.infer<typeof BrowserSettings>;

/** What a person does in a self-hosted browser's live view, replayed by the server with its own mouse and keyboard. */
export const BrowserInputEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mouse"), kind: z.enum(["down", "up", "move"]), x: z.number().finite(), y: z.number().finite(), button: z.enum(["left", "right", "middle"]).optional(), clickCount: z.number().int().min(1).max(3).optional() }),
  z.object({ type: z.literal("wheel"), x: z.number().finite(), y: z.number().finite(), deltaX: z.number().finite(), deltaY: z.number().finite() }),
  z.object({ type: z.literal("key"), kind: z.enum(["down", "up"]), key: z.string().min(1).max(32), code: z.string().max(32), modifiers: z.number().int().min(0).max(15).optional() }),
  z.object({ type: z.literal("text"), text: z.string().min(1).max(4000) }),
]);
export type BrowserInputEvent = z.infer<typeof BrowserInputEvent>;
export const BrowserInputBatch = z.object({ events: z.array(BrowserInputEvent).min(1).max(200) }).meta({ id: "BrowserInputBatch" });
export type BrowserInputBatch = z.infer<typeof BrowserInputBatch>;

/**
 * A saved login: a site's storage state (cookies, localStorage) captured from a browser a person signed in to,
 * with the device it was made on, so the site sees the same browser every time. Values never leave the vault:
 * this is the name, the origins, the device, and the last word on whether the login still holds.
 */
export const BROWSER_IDENTITY_STATUSES = ["unknown", "signed_in", "needs_sign_in"] as const;
export const BrowserIdentityStatus = z.enum(BROWSER_IDENTITY_STATUSES);
export type BrowserIdentityStatus = z.infer<typeof BrowserIdentityStatus>;
export const BrowserDevice = z
  .object({ userAgent: z.string().min(1).max(400), width: z.number().int().min(320).max(3840), height: z.number().int().min(320).max(2400), timezone: z.string().min(1).max(64), locale: z.string().min(2).max(16) })
  .meta({ id: "BrowserDevice" });
export type BrowserDevice = z.infer<typeof BrowserDevice>;
/** An origin and nothing more: scheme, host, optional port, at most a trailing slash. */
const Origin = z.string().max(200).regex(/^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/?$/, "an origin such as https://www.youtube.com");
export const BrowserIdentity = z
  .object({
    id: Id,
    connectionId: Id,
    name: z.string(),
    origins: z.array(z.string()),
    checkUrl: z.string(),
    device: BrowserDevice,
    hasProxy: z.boolean(),
    hasState: z.boolean(),
    status: BrowserIdentityStatus,
    statusDetail: z.string().nullable(),
    lastCheckedAt: z.iso.datetime().nullable(),
    lastSavedAt: z.iso.datetime().nullable(),
    lastUsedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "BrowserIdentity" });
export type BrowserIdentity = z.infer<typeof BrowserIdentity>;
export const BrowserIdentityList = z.object({ items: z.array(BrowserIdentity) }).meta({ id: "BrowserIdentityList" });
/**
 * A proxy a browser's traffic leaves through: `http://`, `https://` or `socks5://`, a host, optionally a port and
 * credentials (`http://user:pass@host:port`). The same rule for a saved login's own proxy and for the company's
 * egress (D6). The credentials are answered to the proxy's challenge over CDP and never put on a command line,
 * so a URL with them is fine to hold; a scheme Chromium would not proxy through is refused here rather than at
 * launch, where the refusal would be a browser that silently has no proxy.
 */
/**
 * Whether the WHATWG parser takes the address. This package has no DOM lib, so `URL` is reached through
 * `globalThis`; every runtime this schema runs in (Node, a browser) has one.
 */
const parsesAsUrl = (value: string): boolean => {
  try {
    new (globalThis as unknown as { URL: new (input: string) => unknown }).URL(value);
    return true;
  } catch {
    return false;
  }
};
export const ProxyUrl = z
  .string()
  .trim()
  .max(2048)
  // Scheme, optional credentials, a host (a name, an IPv4, or a bracketed IPv6), an optional port, and nothing
  // after it but a slash: a path or a query on a proxy address is a mistake, not a proxy.
  .regex(/^(?:https?|socks5):\/\/(?:[^\s@/]+@)?(?:\[[0-9a-fA-F:.]+\]|[^\s/?#:@[\]]+)(?::\d{1,5})?\/?$/i, "A proxy is http://, https:// or socks5://, a host and a port, with credentials in front of the host if it needs them")
  // The shape above still lets through what `new URL` refuses (a port past 65535, a `#` in the credentials, a
  // percent sign in the host), and the host would then throw on every launch until the operator cleared the
  // setting. Refused here, where the operator is the one being answered.
  .refine(parsesAsUrl, "That proxy address does not parse; check the port and the characters in it");
export const BrowserIdentityCreate = z
  .object({
    name: z.string().trim().min(1).max(80),
    origins: z.array(Origin).min(1).max(12),
    checkUrl: z.string().url().max(2048).optional(),
    device: BrowserDevice.partial().optional(),
    /** An egress proxy for this login (http://user:pass@host:port or socks5://…). Stored in the vault, never read back. */
    proxyUrl: ProxyUrl.nullable().optional(),
  })
  .meta({ id: "BrowserIdentityCreate" });
export type BrowserIdentityCreate = z.infer<typeof BrowserIdentityCreate>;
export const BrowserIdentityPatch = z
  .object({ name: z.string().trim().min(1).max(80).optional(), origins: z.array(Origin).min(1).max(12).optional(), checkUrl: z.string().url().max(2048).optional(), proxyUrl: ProxyUrl.nullable().optional() })
  .meta({ id: "BrowserIdentityPatch" });
export type BrowserIdentityPatch = z.infer<typeof BrowserIdentityPatch>;
/**
 * The company's egress proxy (D6), set or cleared: the address goes to the vault under `BROWSER_EGRESS_PROXY`
 * and `CompanySettings.browsers.egress.kind` says whether one is set. Null clears it. The address is never read
 * back; the company's settings answer only "Set" or "Not set".
 */
export const BrowserEgressPut = z.object({ proxyUrl: ProxyUrl.nullable() }).meta({ id: "BrowserEgressPut" });
export type BrowserEgressPut = z.infer<typeof BrowserEgressPut>;
/** Save the login a person just made in a live browser: into an identity that exists, or a new one named here. */
export const BrowserSaveLogin = z
  .object({ identityId: Id.optional(), name: z.string().trim().min(1).max(80).optional(), origins: z.array(Origin).max(12).optional() })
  .refine((v) => Boolean(v.identityId) !== Boolean(v.name), { message: "Name a new identity, or pick one that exists" })
  .meta({ id: "BrowserSaveLogin" });
export type BrowserSaveLogin = z.infer<typeof BrowserSaveLogin>;
/**
 * The answer to "I have signed in": the page the person has open, read now.
 *
 * `reason` says what the page showed: an account on the login's site (`signed_in`), a Sign in prompt
 * (`sign_in_shown`), nothing yet (`blank`), an account on another site (`other_site`), or no account (`no_account`).
 * `closed` is true when the server closed the person's sign-in browser after the sign-in held.
 */
export const BrowserSignedInReason = z.enum(["signed_in", "sign_in_shown", "blank", "other_site", "no_account"]);
export type BrowserSignedInReason = z.infer<typeof BrowserSignedInReason>;
export const BrowserSignedIn = z.object({ signedIn: z.boolean(), reason: BrowserSignedInReason, closed: z.boolean() }).meta({ id: "BrowserSignedIn" });
export type BrowserSignedIn = z.infer<typeof BrowserSignedIn>;
/** Where a person goes to sign an identity in: a browser on the company's sign-in task, already at the site. */
export const BrowserSignIn = z.object({ taskId: Id, taskIdentifier: z.string(), browserId: Id }).meta({ id: "BrowserSignIn" });
export type BrowserSignIn = z.infer<typeof BrowserSignIn>;
