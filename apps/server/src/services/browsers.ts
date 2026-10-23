import { and, asc, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import { browserInstances, browserRuns, browserSessions, browserSettings, newId, tasks, toolConnections, type Database } from "@hindsight-os/db";
import { BROWSER_IDLE_MS, BROWSER_VIEWPORT_PRESETS, type BrowserControl, type BrowserInputEvent, type BrowserProvider, type BrowserRunStatus, type BrowserSessionStatus, type BrowserSettings, type BrowserViewer, type BrowserViewportPreset, type TaskBrowser } from "@hindsight-os/shared";
import { z } from "zod";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { McpSession, McpToolDescriptor } from "../mcp/client";
import { insertActivity } from "../repos/task-activity";
import type { ToolConnectionRow } from "../repos/tool-connections";
import { BrowserUseError, cdpUrlOf, costCap, createBrowserUseClient, sanitizeProviderText, viewerUrlOf, type BrowserUseClient, type BrowserUseRequest } from "./browser-use-cloud";
import type { LocalBrowserHost, LocalBrowserSession, PageSnapshot, ScreencastFrame } from "./browser-local";
import type { CostService } from "./costs";
import type { SecretsService } from "./secrets";
import type { SlotCaller } from "./tool-runtime";

/**
 * Browsers: a browser an agent drives on a task, which a person can watch and take over.
 *
 * Part 1 of the initiative Chris called one of the most important features for both versions: Browser Use
 * Cloud, as Paperclip has it. The connection holds the key; the agent gets seven tools through the same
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
  db: Database;
  log: Logger;
  costs: Pick<CostService, "create">;
  /** For the settings page's profile list: the connection's key, resolved from the vault for that one call. */
  secrets: Pick<SecretsService, "resolveForTool">;
  /** How requests reach Browser Use Cloud; a test is the provider. */
  request: BrowserUseRequest;
  /** A CDP command against a hosted browser, for resizing. Injected so a test need not open a socket. */
  cdp?: ((url: URL, method: string, params: Record<string, unknown>) => Promise<unknown>) | undefined;
  apiBaseUrl?: string | undefined;
  /** Part 2: the Chromium this instance runs. Absent where no Chromium was found; the connection's health says so. */
  local?: LocalBrowserHost | undefined;
  /** Where the web reaches this server's API, for the self-hosted live view's address. */
  apiPrefix?: string | undefined;
}

type SessionRow = typeof browserSessions.$inferSelect;
type RunRow = typeof browserRuns.$inferSelect;
type InstanceRow = typeof browserInstances.$inferSelect;

const LIVE: BrowserSessionStatus[] = ["starting", "running", "idle", "stopping"];
const TERMINAL_RUN: BrowserRunStatus[] = ["completed", "failed", "cancelled"];
const POLL_MS = 5000;
/** The header the direct-connect method binds the key at; what `credentials` carries into a session. */
const KEY_HEADER = "headers.X-Browser-Use-API-Key";

/** The self-hosted connection's address: not a server, a marker the direct-connect card writes. */
export const LOCAL_BROWSER_URL = "hindsight://browser";
const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
const Ref = z.string().regex(/^e\d{1,4}$/, "a ref looks like e12");
const LocalStartArgs = z.object({ url: z.string().url().optional(), profileId: z.string().min(1).max(200).optional() });
const NavigateArgs = z.object({ sessionId: z.string().min(1), url: z.string().url() });
const ClickArgs = z.object({ sessionId: z.string().min(1), ref: Ref.optional(), x: z.number().finite().optional(), y: z.number().finite().optional() });
const TypeArgs = z.object({ sessionId: z.string().min(1), text: z.string().min(1).max(10_000), ref: Ref.optional(), submit: z.boolean().optional() });
const PressArgs = z.object({ sessionId: z.string().min(1), key: z.string().min(1).max(32) });
const ScrollArgs = z.object({ sessionId: z.string().min(1), deltaY: z.number().finite().default(600) });

const StartArgs = z.object({ task: z.string().min(1).max(30_000), profileId: z.string().min(1).max(200).optional(), maxCostUsd: z.number().positive().finite().optional(), requestId: z.string().min(1).max(200).optional() });
const SessionArgs = z.object({ sessionId: z.string().min(1) });
const ContinueArgs = SessionArgs.extend({ task: z.string().min(1).max(30_000), requestId: z.string().min(1).max(200).optional() });

/** The seven tools, as the catalogue lists them. The descriptions are the agent's whole briefing on the rules above. */
export const BROWSER_TOOLS: McpToolDescriptor[] = [
  { name: "browser_start", description: "Open a hosted browser and hand it a goal in plain words. Answers a sessionId to poll and continue with. Omit profileId for a fresh browser; only use a profile browser_profiles listed. Never ask for keys, addresses or live-view links: the person watches and signs in from the task's Browser tab. Pass a fresh requestId per intended start and reuse it on a retry, so an uncertain answer never starts a second paid run.", inputSchema: { type: "object", properties: { task: { type: "string" }, profileId: { type: "string" }, maxCostUsd: { type: "number" }, requestId: { type: "string" } }, required: ["task"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "browser_status", description: "How the browser run is going: its status, the last thing it reported, its result when done, and what it has cost. Poll this; keep your own run alive while the browser works.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: true, destructiveHint: false } },
  { name: "browser_continue", description: "Give an idle browser session a follow-up goal, keeping its tabs and logins. Refused while a run is still going.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, task: { type: "string" }, requestId: { type: "string" } }, required: ["sessionId", "task"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "browser_cancel", description: "Stop the current run and keep the browser open for a follow-up.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "browser_end", description: "Close the browser. Do this when it is no longer needed; stopping your own run is a separate thing.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "browser_sessions", description: "The browser sessions you own on this task.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false } },
  { name: "browser_profiles", description: "The saved browser profiles (persisting logins) this connection lets you open, by id.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false } },
];

/**
 * The self-hosted browser's tools. No hosted agent drives this one, so the agent drives it: a snapshot is the
 * page's accessibility tree with a ref on every element that can be acted on, and the actions name a ref.
 */
export const LOCAL_BROWSER_TOOLS: McpToolDescriptor[] = [
  { name: "browser_start", description: "Open a browser on this machine, optionally at a URL, and answer a sessionId plus a snapshot of the page. The person can watch and take over from the task's Browser tab; never ask them for passwords or links, ask them to sign in there. Only use a profileId browser_profiles listed. The browser closes after ten minutes without a call from you unless someone is watching.", inputSchema: { type: "object", properties: { url: { type: "string" }, profileId: { type: "string" } } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "browser_status", description: "A fresh snapshot of the page: its URL, title, and accessibility tree with refs (e12) on everything you can click or type into. Refs change when the page changes; take a fresh snapshot before acting.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: true, destructiveHint: false } },
  { name: "browser_navigate", description: "Go to a URL on the public web and answer the snapshot once it has loaded.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, url: { type: "string" } }, required: ["sessionId", "url"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "browser_click", description: "Click an element by its ref from the last snapshot (or a point by x,y) and answer the snapshot after.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, ref: { type: "string" }, x: { type: "number" }, y: { type: "number" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "browser_type", description: "Type text, into the element at ref if given (it is clicked first), and press Enter if submit is true. Never type a credential; ask the person to sign in from the Browser tab.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, text: { type: "string" }, ref: { type: "string" }, submit: { type: "boolean" } }, required: ["sessionId", "text"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "browser_press", description: "Press one key: Enter, Tab, Escape, ArrowDown, Backspace, or a single character.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, key: { type: "string" } }, required: ["sessionId", "key"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "browser_scroll", description: "Scroll the page by deltaY pixels (negative is up) and answer the snapshot.", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, deltaY: { type: "number" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "browser_read", description: "The page's visible text, for reading an article or a table rather than acting on it.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: true, destructiveHint: false } },
  { name: "browser_screenshot", description: "A screenshot of the page, as an image, for when the tree is not enough.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: true, destructiveHint: false } },
  { name: "browser_end", description: "Close the browser when the site is no longer needed. Ending the browser is not ending your run.", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "browser_sessions", description: "The browser sessions you own on this task.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false } },
  { name: "browser_profiles", description: "The saved browser profiles (persisting logins) this connection lets you open, by id.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false } },
];

export function createBrowserService(deps: BrowserServiceDeps) {
  const { db, log } = deps;
  const clientFor = (apiKey: string): BrowserUseClient => createBrowserUseClient(apiKey, deps.request, deps.apiBaseUrl);
  /** Keys resolved at session open, kept for the life of the server by session id, never on a row. */
  const keys = new Map<string, string>();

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
  async function view(s: SessionRow): Promise<TaskBrowser> {
    const [run, instance] = await Promise.all([latestRun(s.id), instanceOf(s.id)]);
    return {
      id: instance?.id ?? s.id,
      sessionId: s.id,
      taskId: s.taskId,
      agentId: s.agentId,
      connectionId: s.connectionId,
      provider: s.provider as TaskBrowser["provider"],
      status: s.status as BrowserSessionStatus,
      runStatus: (run?.status as BrowserRunStatus | undefined) ?? null,
      progress: run?.progress ?? null,
      result: run?.result ?? null,
      costCents: run?.accountedCents ?? 0,
      idleDeadline: s.idleDeadline?.toISOString() ?? null,
      keepOpen: s.keepOpen,
      expiresAt: instance?.expiresAt?.toISOString() ?? null,
      error: s.error,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }
  /** What the agent reads back: the view, with the provider's browser never named by its own id. */
  const snapshot = async (s: SessionRow) => {
    const v = await view(s);
    return { sessionId: v.sessionId, status: v.status, runStatus: v.runStatus, progress: v.progress, result: v.result, costCents: v.costCents, idleDeadline: v.idleDeadline, expiresAt: v.expiresAt, error: v.error };
  };

  async function requireSession(companyId: string, id: string): Promise<SessionRow> {
    const [row] = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.id, id))).limit(1);
    if (!row) throw new NotFoundError("Browser not found", { id });
    return row;
  }
  async function settingsFor(companyId: string, connectionId: string): Promise<BrowserSettings> {
    const [row] = await db.select().from(browserSettings).where(and(eq(browserSettings.companyId, companyId), eq(browserSettings.connectionId, connectionId))).limit(1);
    return { allowedProfileIds: row?.allowedProfileIds ?? [], maxCostUsd: row?.maxCostUsd ? Number(row.maxCostUsd) : null };
  }
  async function keyFor(s: SessionRow): Promise<string> {
    const key = keys.get(s.id);
    if (!key) throw new ConflictError("This browser's connection is not open on this server any more; the agent's next call reopens it", { sessionId: s.id });
    return key;
  }
  async function note(s: SessionRow, kind: string, data: Record<string, unknown> = {}) {
    await insertActivity(db, { id: newId(), companyId: s.companyId, taskId: s.taskId, actorKind: "agent", actorId: s.agentId, kind: "tool_call", data: { browser: true, sessionId: s.id, event: kind, ...data } });
  }
  const touch = (patch: Partial<typeof browserSessions.$inferInsert>) => ({ ...patch, updatedAt: new Date() });
  function providerOf(row: Pick<ToolConnectionRow, "config">): BrowserProvider | null {
    const url = String(row.config.url ?? "");
    if (url.startsWith("https://api.browser-use.com")) return "browser_use_cloud";
    if (url === LOCAL_BROWSER_URL) return "self_hosted";
    return null;
  }
  function requireLocal(): LocalBrowserHost {
    if (!deps.local) throw new ConflictError("No Chromium was found on this machine. Install Google Chrome or Chromium, or set HOS_CHROMIUM_PATH, then check the connection again.");
    return deps.local;
  }
  /** Somebody used the self-hosted browser: the idle clock starts over. */
  async function touchLocal(s: SessionRow): Promise<void> {
    if (s.keepOpen) return;
    await db.update(browserSessions).set({ idleDeadline: new Date(Date.now() + BROWSER_IDLE_MS) }).where(eq(browserSessions.id, s.id));
  }

  // ---- the agent's side ----

  async function start(caller: SlotCaller, connection: ToolConnectionRow, apiKey: string, args: z.infer<typeof StartArgs>, existing: SessionRow | null): Promise<unknown> {
    if (!caller.agentId || !caller.runId || !caller.taskId) throw new ConflictError("A browser is driven from a run on a task; this call has none");
    const [task] = await db.select({ id: tasks.id, projectId: tasks.projectId }).from(tasks).where(and(eq(tasks.companyId, connection.companyId), eq(tasks.id, caller.taskId))).limit(1);
    if (!task) throw new NotFoundError("Task not found", { taskId: caller.taskId });
    const settings = await settingsFor(connection.companyId, connection.id);
    if (args.profileId && !settings.allowedProfileIds.includes(args.profileId)) throw new ForbiddenError("That browser profile is not one this connection allows", { code: "browser_profile_not_allowed" });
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
      const [inserted] = await db.insert(browserSessions).values({ id: newId(), companyId: connection.companyId, taskId: caller.taskId, agentId: caller.agentId, connectionId: connection.id, provider: "browser_use_cloud", providerSessionId: created.sessionId, status: "running", nextPollAt: now }).returning();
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
    if (!s || s.agentId !== caller.agentId || s.taskId !== caller.taskId) throw new NotFoundError("No browser session of yours has that id on this task", { sessionId });
    return s;
  }

  /** `cancel` stops the run and keeps the browser; `end` closes it. Either is asked of the provider at once and recorded. */
  async function control(s: SessionRow, action: "cancel" | "end"): Promise<SessionRow> {
    if (!LIVE.includes(s.status as BrowserSessionStatus)) return s;
    if (s.provider === "self_hosted") {
      // Nothing runs on its own in a self-hosted browser, so cancel has nothing to stop; end closes the process.
      if (action === "cancel") return s;
      await deps.local?.get(s.id)?.close().catch((err: Error) => log.warn("local browser did not close cleanly", { sessionId: s.id, message: err.message }));
      await db.update(browserInstances).set({ status: "stopped" }).where(eq(browserInstances.sessionId, s.id));
      const [closedRow] = await db.update(browserSessions).set(touch({ status: "closed", idleDeadline: null, stopRequested: null })).where(eq(browserSessions.id, s.id)).returning();
      await note(s, "closed");
      return closedRow as SessionRow;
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
  async function reconcile(s: SessionRow, now: Date): Promise<void> {
    if (s.provider === "self_hosted") {
      const handle = deps.local?.get(s.id) ?? null;
      if (!handle) {
        await db.update(browserInstances).set({ status: "stopped" }).where(eq(browserInstances.sessionId, s.id));
        await db.update(browserSessions).set(touch({ status: "closed", idleDeadline: null, error: "The browser is no longer running" })).where(eq(browserSessions.id, s.id));
        await note(s, "closed", { reason: "gone" });
        return;
      }
      if (!s.keepOpen && s.idleDeadline && s.idleDeadline <= now) {
        await control(s, "end");
        await db.update(browserSessions).set(touch({ error: "Closed after ten minutes idle" })).where(eq(browserSessions.id, s.id));
        return;
      }
      await db.update(browserSessions).set({ nextPollAt: new Date(now.getTime() + POLL_MS) }).where(eq(browserSessions.id, s.id));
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
            await deps.costs.create(s.companyId, { agentId: s.agentId, taskId: s.taskId, provider: "browser_use_cloud", model: summary.model ?? "browser-use", inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costCents: cents - run.accountedCents, idempotencyKey: `browser:${run.id}:${cents}` }, { kind: "agent", id: s.agentId });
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
      const local = requireLocal();
      const page = async (s: SessionRow, snapshot: PageSnapshot) => ({ sessionId: s.id, status: "running", url: snapshot.url, title: snapshot.title, page: snapshot.tree });
      const liveHandle = async (sessionId: string): Promise<{ s: SessionRow; handle: LocalBrowserSession }> => {
        const s = await owned(caller, connection, sessionId);
        const handle = local.get(s.id);
        if (!handle || !LIVE.includes(s.status as BrowserSessionStatus)) {
          if (LIVE.includes(s.status as BrowserSessionStatus)) await db.update(browserSessions).set(touch({ status: "closed", error: "The browser is no longer running" })).where(eq(browserSessions.id, s.id));
          throw new ConflictError("That browser is closed; start a new one with browser_start", { sessionId });
        }
        await touchLocal(s);
        return { s, handle };
      };
      switch (name) {
        case "browser_sessions": {
          if (!caller.agentId || !caller.taskId) return { sessions: [] };
          const rows = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, connection.companyId), eq(browserSessions.connectionId, connection.id), eq(browserSessions.agentId, caller.agentId), eq(browserSessions.taskId, caller.taskId))).orderBy(desc(browserSessions.createdAt));
          return { sessions: await Promise.all(rows.map(snapshot)) };
        }
        case "browser_profiles": {
          const settings = await settingsFor(connection.companyId, connection.id);
          return { profiles: (await local.profiles()).filter((id) => settings.allowedProfileIds.includes(id)).map((id) => ({ id, name: id })) };
        }
        case "browser_start": {
          const args = LocalStartArgs.parse(raw);
          if (!caller.agentId || !caller.runId || !caller.taskId) throw new ConflictError("A browser is driven from a run on a task; this call has none");
          const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, connection.companyId), eq(tasks.id, caller.taskId))).limit(1);
          if (!task) throw new NotFoundError("Task not found", { taskId: caller.taskId });
          const settings = await settingsFor(connection.companyId, connection.id);
          if (args.profileId && !settings.allowedProfileIds.includes(args.profileId)) throw new ForbiddenError("That browser profile is not one this connection allows", { code: "browser_profile_not_allowed" });
          const id = newId();
          const handle = await local.open(id, { profileId: args.profileId, ...DEFAULT_VIEWPORT });
          const now = new Date();
          const [inserted] = await db.insert(browserSessions).values({ id, companyId: connection.companyId, taskId: caller.taskId, agentId: caller.agentId, connectionId: connection.id, provider: "self_hosted", providerSessionId: null, status: "running", idleDeadline: new Date(now.getTime() + BROWSER_IDLE_MS), nextPollAt: new Date(now.getTime() + POLL_MS) }).returning();
          if (!inserted) {
            await handle.close();
            throw new ConflictError("The browser session could not be recorded");
          }
          await db.insert(browserInstances).values({ id: newId(), companyId: connection.companyId, sessionId: id, providerBrowserId: `local:${id}`, status: "active", expiresAt: null });
          await note(inserted, "opened");
          log.info("local browser opened", { companyId: connection.companyId, sessionId: id });
          try {
            return page(inserted, args.url ? await handle.navigate(args.url) : await handle.snapshot());
          } catch (err) {
            throw new ValidationError(err instanceof Error ? err.message : "The page could not be opened", { sessionId: id });
          }
        }
        case "browser_status": {
          const { s, handle } = await liveHandle(SessionArgs.parse(raw).sessionId);
          return page(s, await handle.snapshot());
        }
        case "browser_navigate": {
          const args = NavigateArgs.parse(raw);
          const { s, handle } = await liveHandle(args.sessionId);
          try {
            return page(s, await handle.navigate(args.url));
          } catch (err) {
            throw new ValidationError(err instanceof Error ? err.message : "The page could not be opened");
          }
        }
        case "browser_click": {
          const args = ClickArgs.parse(raw);
          if (!args.ref && (args.x === undefined || args.y === undefined)) throw new ValidationError("Say which element: a ref from the snapshot, or x and y");
          const { s, handle } = await liveHandle(args.sessionId);
          try {
            return page(s, await handle.click(args.ref ? { ref: args.ref } : { x: args.x!, y: args.y! }));
          } catch (err) {
            throw new ValidationError(err instanceof Error ? err.message : "The click did not land");
          }
        }
        case "browser_type": {
          const args = TypeArgs.parse(raw);
          const { s, handle } = await liveHandle(args.sessionId);
          try {
            return page(s, await handle.type(args.text, { ref: args.ref, submit: args.submit }));
          } catch (err) {
            throw new ValidationError(err instanceof Error ? err.message : "The text could not be typed");
          }
        }
        case "browser_press": {
          const args = PressArgs.parse(raw);
          const { s, handle } = await liveHandle(args.sessionId);
          return page(s, await handle.press(args.key));
        }
        case "browser_scroll": {
          const args = ScrollArgs.parse(raw);
          const { s, handle } = await liveHandle(args.sessionId);
          return page(s, await handle.scroll(args.deltaY));
        }
        case "browser_read": {
          const { s, handle } = await liveHandle(SessionArgs.parse(raw).sessionId);
          return { sessionId: s.id, text: await handle.text() };
        }
        case "browser_screenshot": {
          const { handle } = await liveHandle(SessionArgs.parse(raw).sessionId);
          const shot = await handle.screenshot();
          return { content: [{ type: "image", data: shot.data, mimeType: shot.mimeType }] };
        }
        case "browser_end": {
          const { sessionId } = SessionArgs.parse(raw);
          const s = await owned(caller, connection, sessionId);
          return snapshot(await control(s, "end"));
        }
        default:
          throw new NotFoundError(`This connection has no tool called ${name}`, { name });
      }
    },

    /** Frames from a self-hosted browser, for the tab's live view. */
    async watch(companyId: string, taskId: string, browserId: string, onFrame: (frame: ScreencastFrame) => void): Promise<() => void> {
      const { s } = await humanBrowser(companyId, taskId, browserId);
      if (s.provider !== "self_hosted") throw new ConflictError("This browser's live view is at the provider, not here");
      const handle = requireLocal().get(s.id);
      if (!handle || !LIVE.includes(s.status as BrowserSessionStatus)) throw new ConflictError("This browser is not open any more");
      return handle.watch(onFrame);
    },
    /** The person's own mouse and keyboard, replayed in the browser. Renews the idle clock: somebody is plainly here. */
    async input(companyId: string, taskId: string, browserId: string, events: BrowserInputEvent[]): Promise<void> {
      const { s } = await humanBrowser(companyId, taskId, browserId);
      if (s.provider !== "self_hosted") throw new ConflictError("This browser is driven at the provider; use its live view");
      const handle = requireLocal().get(s.id);
      if (!handle || !LIVE.includes(s.status as BrowserSessionStatus)) throw new ConflictError("This browser is not open any more");
      await handle.input(events);
      await touchLocal(s);
    },

    async execute(caller: SlotCaller, connection: ToolConnectionRow, apiKey: string, name: string, raw: Record<string, unknown>): Promise<unknown> {
      // Any session of this agent's on this task learns the key again, so a server restart is survived.
      for (const s of await db.select().from(browserSessions).where(and(eq(browserSessions.connectionId, connection.id), eq(browserSessions.agentId, caller.agentId ?? ""), inArray(browserSessions.status, LIVE)))) keys.set(s.id, apiKey);
      switch (name) {
        case "browser_sessions": {
          if (!caller.agentId || !caller.taskId) return { sessions: [] };
          const rows = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, connection.companyId), eq(browserSessions.connectionId, connection.id), eq(browserSessions.agentId, caller.agentId), eq(browserSessions.taskId, caller.taskId))).orderBy(desc(browserSessions.createdAt));
          return { sessions: await Promise.all(rows.map(snapshot)) };
        }
        case "browser_profiles": {
          const settings = await settingsFor(connection.companyId, connection.id);
          if (settings.allowedProfileIds.length === 0) return { profiles: [] };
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

    async list(companyId: string, taskId: string): Promise<TaskBrowser[]> {
      const rows = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.taskId, taskId))).orderBy(desc(browserSessions.createdAt)).limit(20);
      return Promise.all(rows.map(view));
    },

    /** The live view, answered to the tab that asked and held there. The provider is asked again every time, so a closed browser is not opened from a stale address. */
    async viewer(companyId: string, taskId: string, browserId: string, viewport: BrowserViewportPreset = "fit"): Promise<BrowserViewer> {
      const { s, instance } = await humanBrowser(companyId, taskId, browserId);
      if (!instance || instance.status !== "active" || !LIVE.includes(s.status as BrowserSessionStatus) || s.stopRequested === "end") throw new ConflictError("This browser is not open any more");
      if (s.provider === "self_hosted") {
        if (!requireLocal().get(s.id)) throw new ConflictError("This browser is not open any more");
        return { url: `${deps.apiPrefix ?? "/api/v1"}/companies/${companyId}/tasks/${taskId}/browsers/${instance.id}/stream`, viewport };
      }
      const detail = await clientFor(await keyFor(s)).browser(instance.providerBrowserId);
      if (detail.status !== "active" || (detail.agentSessionId && detail.agentSessionId !== s.providerSessionId)) throw new ConflictError("This browser is not open any more");
      return { url: viewerUrlOf(detail.liveUrl), viewport };
    },

    /** The tab is open and somebody is looking: an idle browser's close is pushed out. Never starts anything, never extends the provider's lifetime. */
    async presence(companyId: string, taskId: string, browserId: string): Promise<{ accepted: boolean }> {
      const { s, instance } = await humanBrowser(companyId, taskId, browserId);
      if (!instance || instance.status !== "active" || !["running", "idle"].includes(s.status) || s.stopRequested === "end") throw new ConflictError("This browser is not open any more");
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
        .values({ connectionId, companyId, allowedProfileIds: input.allowedProfileIds, maxCostUsd: input.maxCostUsd === null ? null : String(input.maxCostUsd) })
        .onConflictDoUpdate({ target: browserSettings.connectionId, set: { allowedProfileIds: input.allowedProfileIds, maxCostUsd: input.maxCostUsd === null ? null : String(input.maxCostUsd), updatedAt: new Date() } });
      return settingsFor(companyId, connectionId);
    },
    /** Every profile the provider holds for this connection's key, for the settings page to pick from. */
    async profiles(companyId: string, connectionId: string): Promise<Array<{ id: string; name: string | null }>> {
      const [row] = await db.select({ config: toolConnections.config }).from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId))).limit(1);
      if (!row) throw new NotFoundError("Connection not found", { connectionId });
      if (providerOf(row) === "self_hosted") return (await requireLocal().profiles()).map((id) => ({ id, name: id }));
      const resolved = await deps.secrets.resolveForTool({ companyId, connectionId, agentId: null, runId: null, taskId: null });
      if (!resolved.ok) throw new ConflictError("This connection is waiting on a credential", { missing: resolved.missing, refused: resolved.refused });
      const apiKey = (resolved.values[KEY_HEADER] ?? "").trim();
      if (!apiKey) throw new ConflictError("This connection has no key; connect it again");
      return clientFor(apiKey).profiles();
    },

    /** The clock: every live session that is due. Rides the runtime tick. */
    async sweep(now: Date = new Date()): Promise<number> {
      const due = await db.select().from(browserSessions).where(and(inArray(browserSessions.status, LIVE), lte(browserSessions.nextPollAt, now))).orderBy(asc(browserSessions.nextPollAt)).limit(50);
      for (const s of due) await reconcile(s, now);
      return due.length;
    },

    /** Called before a connection's credential goes: nothing may keep browsing on a key that is being removed. */
    async stopAllFor(companyId: string, connectionId: string): Promise<void> {
      for (const s of await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.connectionId, connectionId), inArray(browserSessions.status, LIVE)))) {
        try {
          await control(s, "end");
        } catch (err) {
          log.warn("browser could not be closed before its credential went", { sessionId: s.id, message: err instanceof Error ? err.message : String(err) });
          await db.update(browserSessions).set(touch({ status: "closed", error: "Closed when its connection was removed" })).where(eq(browserSessions.id, s.id));
        }
      }
    },

    /** For tests: a key the service would otherwise only learn at session open. */
    rememberKey(sessionId: string, apiKey: string) {
      keys.set(sessionId, apiKey);
    },
  };

  async function humanBrowser(companyId: string, taskId: string, browserId: string): Promise<{ s: SessionRow; instance: InstanceRow | null }> {
    const [instance] = await db.select().from(browserInstances).where(and(eq(browserInstances.companyId, companyId), eq(browserInstances.id, browserId))).limit(1);
    const sessionId = instance?.sessionId ?? browserId;
    const [s] = await db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), eq(browserSessions.id, sessionId), eq(browserSessions.taskId, taskId))).limit(1);
    if (!s) throw new NotFoundError("Browser not found", { browserId });
    return { s, instance: instance ?? (await instanceOf(s.id)) };
  }

  return service;
}
export type BrowserService = ReturnType<typeof createBrowserService>;
