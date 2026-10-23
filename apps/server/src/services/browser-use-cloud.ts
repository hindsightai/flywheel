import { z } from "zod";
import { ConflictError, DomainError } from "../errors";

/**
 * Browser Use Cloud, as this server speaks to it: a hosted browser and a hosted agent that drives it.
 *
 * The only things that leave this file are typed, parsed answers. The provider's own text — its run output,
 * its error bodies, the addresses it mints — is treated as untrusted: addresses are checked against the
 * origins they must have before anything of ours uses them, and no response body reaches a log or a page
 * except through a parser that names each field. The API key arrives as a header value resolved from the
 * vault at the moment of the call and is held by the client for that call only.
 */
export const BROWSER_USE_API_URL = "https://api.browser-use.com/api/v4";
export const BROWSER_USE_LIVE_ORIGIN = "https://live.browser-use.com";
const CDP_HOST_SUFFIX = ".cdp.browser-use.com";

export class BrowserUseError extends DomainError {
  constructor(
    status: number,
    message: string,
    public readonly retryAfterMs = 0,
    public readonly permanent = false,
  ) {
    super("browser_use", status >= 500 ? 502 : status === 401 || status === 403 ? 409 : status === 429 ? 429 : status === 404 ? 404 : status === 409 ? 409 : 502, message);
  }
}

const RunStatus = z.enum(["queued", "dispatching", "running", "completed", "failed", "cancelled"]);
const Created = z.object({ id: z.string().min(1), sessionId: z.string().min(1), status: RunStatus, model: z.string().optional() });
const Browser = z.object({
  id: z.string().min(1),
  status: z.enum(["active", "stopped"]),
  agentSessionId: z.string().nullable().optional(),
  liveUrl: z.string().nullable().optional(),
  cdpUrl: z.string().nullable().optional(),
  timeoutAt: z.string().optional(),
});
export type BrowserUseBrowser = z.infer<typeof Browser>;

/** How a request leaves. The app uses `fetch`; a test is the provider. */
export type BrowserUseRequest = (url: string, init: { method: string; headers: Record<string, string>; body?: string | undefined; signal: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

/** A live-view address is only ever the provider's own live origin, with nothing in it but the path and query the provider minted. */
export function viewerUrlOf(value: unknown): string {
  if (typeof value !== "string") throw new BrowserUseError(502, "The live browser is not available yet.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BrowserUseError(502, "The browser's live view address could not be read.");
  }
  if (url.origin !== BROWSER_USE_LIVE_ORIGIN || url.username || url.password) throw new BrowserUseError(502, "The browser's live view address is not one this server will open.");
  return url.href;
}

/** A CDP address is `wss://<browser-id>.cdp.browser-use.com`, with nothing else in it. */
export function cdpUrlOf(value: unknown, providerBrowserId: string): URL {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "wss:" || url.hostname !== `${providerBrowserId}${CDP_HOST_SUFFIX}` || url.port || url.username || url.password || url.hash) throw new Error("not ours");
    return url;
  } catch {
    throw new BrowserUseError(502, "The browser cannot be resized right now. Reconnect the view and try again.");
  }
}

/** Provider text may quote an address or a key back; neither belongs in a thread or a log. */
export function sanitizeProviderText(value: string): string {
  return value.replace(/(?:https?|wss?):\/\/[^\s"<>]*browser-use\.(?:com|net)[^\s"<>]*/gi, "[browser address]").replace(/\bbu_[A-Za-z0-9_-]+/g, "[key]");
}

export function createBrowserUseClient(apiKey: string, request: BrowserUseRequest, baseUrl = BROWSER_USE_API_URL) {
  async function call(path: string, method = "GET", body?: unknown): Promise<unknown> {
    let response: Awaited<ReturnType<BrowserUseRequest>>;
    try {
      response = await request(`${baseUrl}${path}`, { method, headers: { "X-Browser-Use-API-Key": apiKey, "content-type": "application/json", accept: "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(25_000) });
    } catch {
      // The provider's own words never reach a log from here: an exception message can carry the URL it hit.
      throw new BrowserUseError(502, method === "POST" && path === "/runs" ? "The browser run could not be confirmed. It was not retried." : "Browser Use could not be reached.");
    }
    if (response.status < 200 || response.status >= 300) {
      const retry = response.headers.get("retry-after");
      const retryMs = retry ? (/^\d+(\.\d+)?$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : 5000;
      const permanent = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
      throw new BrowserUseError(
        response.status,
        response.status === 401 || response.status === 403 ? "Browser Use refused this connection's key. Connect it again with a current key." : response.status === 409 ? "This browser is busy with a run. Wait for it to finish." : response.status === 429 ? "Browser Use is rate limiting this connection." : `Browser Use answered ${response.status}.`,
        response.status === 429 ? Math.max(1000, Number.isFinite(retryMs) ? retryMs : 5000) : 0,
        permanent,
      );
    }
    const text = await response.text();
    if (text.length > 2_000_000) throw new BrowserUseError(502, "Browser Use answered more than this server will read.");
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      throw new BrowserUseError(502, "Browser Use answered something that is not JSON.");
    }
  }
  const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
    const result = schema.safeParse(value);
    if (!result.success) throw new BrowserUseError(502, "Browser Use answered a shape this server does not read.");
    return result.data;
  };

  return {
    /** The cheapest authenticated call there is: proves the key without starting anything. */
    async probe(): Promise<void> {
      await call("/profiles?pageSize=1&pageNumber=1");
    },
    async start(input: { task: string; sessionId?: string | undefined; profileId?: string | undefined; maxCostUsd?: number | undefined }) {
      return parse(Created, await call("/runs", "POST", { task: input.task, ...(input.sessionId ? { sessionId: input.sessionId } : {}), browserSettings: { record: false, allowResizing: true, ...(input.profileId ? { profileId: input.profileId } : {}) }, ...(input.maxCostUsd !== undefined ? { maxCostUsd: input.maxCostUsd } : {}) }));
    },
    async status(runId: string) {
      return parse(z.object({ status: RunStatus }), await call(`/runs/${encodeURIComponent(runId)}/status`));
    },
    async summary(runId: string) {
      return parse(z.object({ status: RunStatus, result: z.string().nullable().optional(), totalCostUsd: z.union([z.string(), z.number()]).optional(), model: z.string().optional() }), await call(`/runs/${encodeURIComponent(runId)}`));
    },
    async events(runId: string, after: number) {
      return parse(z.object({ events: z.array(z.object({ id: z.number().int(), type: z.string(), data: z.record(z.string(), z.unknown()).default({}) })), nextAfter: z.number().nullable().optional(), hasMore: z.boolean().default(false) }), await call(`/runs/${encodeURIComponent(runId)}/events?after=${after}&limit=200&include_output=false`));
    },
    async cancel(runId: string): Promise<void> {
      await call(`/runs/${encodeURIComponent(runId)}/cancel`, "POST");
    },
    async browsers(sessionId: string) {
      return parse(z.object({ items: z.array(Browser) }), await call(`/browsers?agentSessionId=${encodeURIComponent(sessionId)}&pageSize=100&pageNumber=1`)).items;
    },
    async browser(browserId: string) {
      return parse(Browser, await call(`/browsers/${encodeURIComponent(browserId)}`));
    },
    async stop(browserId: string): Promise<void> {
      await call(`/browsers/${encodeURIComponent(browserId)}`, "PATCH", { action: "stop" });
    },
    async profiles() {
      return parse(z.object({ items: z.array(z.object({ id: z.string().min(1), name: z.string().nullable().optional() })) }), await call("/profiles?pageSize=100&pageNumber=1")).items.map((p) => ({ id: p.id, name: p.name ?? null }));
    },
  };
}
export type BrowserUseClient = ReturnType<typeof createBrowserUseClient>;

/** The smallest of the caps that apply, or none; a cap at or below zero means no browsing is affordable. */
export function costCap(...values: Array<number | null | undefined>): number | undefined {
  const finite = values.filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  if (finite.length === 0) return undefined;
  const cap = Math.min(...finite);
  if (cap <= 0) throw new ConflictError("No browser budget remains for this run");
  return cap;
}
