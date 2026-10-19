import type { AdapterModule } from "./contract";
import { failed, summarizeChecks } from "./contract";

/**
 * POST the run envelope; the reply may carry `{ summary?, usage?: { inputTokens, outputTokens, cachedInputTokens? }, costCents?, result? }`.
 * The agent calls back through the API with the key in the envelope. Paperclip never reads the body; the optional fields here let an
 * HTTP agent report usage without a second request. `timeoutSec` is the documented key (Paperclip documents timeoutSec but reads timeoutMs).
 */
export function createHttpAdapter(fetchImpl: typeof fetch = fetch): AdapterModule {
  return {
    kind: "http",
    label: "Webhook",
    description: "Sends the task to a URL you run. The reply can carry a summary and usage.",
    binary: null,
    install: null,
    apiKeyEnv: null,
    async detect() {
      return { status: "ready", path: null, version: null, account: null };
    },
    isConfigured(config) {
      return typeof config.url === "string" && /^https?:\/\//.test(config.url);
    },
    getConfigSchema() {
      return [
        { key: "url", label: "URL", type: "text", required: true },
        { key: "method", label: "Method", type: "select", options: [{ label: "POST", value: "POST" }, { label: "PUT", value: "PUT" }], default: "POST" },
        { key: "headers", label: "Headers (JSON)", type: "textarea", hint: "An object of header names to values." },
        { key: "timeoutSec", label: "Time limit (seconds)", type: "number", default: 600 },
      ];
    },
    async detectModel() {
      return null;
    },
    async execute(ctx) {
      const url = typeof ctx.config.url === "string" ? ctx.config.url : "";
      if (!/^https?:\/\//.test(url)) return failed("configuration", "No valid http(s) URL configured");
      const method = ctx.config.method === "PUT" ? "PUT" : "POST";
      const timeoutSec = typeof ctx.config.timeoutSec === "number" ? ctx.config.timeoutSec : 600;
      const extra = typeof ctx.config.headers === "object" && ctx.config.headers ? (ctx.config.headers as Record<string, string>) : typeof ctx.config.headers === "string" && ctx.config.headers ? (JSON.parse(ctx.config.headers) as Record<string, string>) : {};
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutSec * 1000);
      const onAbort = () => controller.abort();
      ctx.signal.addEventListener("abort", onAbort, { once: true });
      await ctx.onProcessStarted(null);
      try {
        const res = await fetchImpl(url, {
          method,
          headers: { ...extra, "content-type": "application/json" },
          body: JSON.stringify({ runId: ctx.runId, companyId: ctx.companyId, agentId: ctx.agent.id, taskId: ctx.task?.id ?? null, prompt: ctx.prompt, systemPrompt: ctx.systemPrompt, api: { url: ctx.env.HOS_API_URL, key: ctx.env.HOS_API_KEY, runIdHeader: "x-hos-run-id" } }),
          signal: controller.signal,
        });
        await ctx.onLog("stdout", `HTTP ${method} ${url} → ${res.status}\n`);
        if (res.status === 429) {
          const after = Number(res.headers.get("retry-after") ?? "60");
          return failed("provider_quota", "The agent endpoint is rate limiting", { retryNotBefore: new Date(Date.now() + (Number.isFinite(after) ? after : 60) * 1000), exitCode: res.status });
        }
        if (res.status >= 500) return failed("transient_upstream", `HTTP ${res.status}`, { exitCode: res.status });
        if (!res.ok) return failed("adapter_failed", `HTTP ${res.status}`, { exitCode: res.status });
        const body = (await res.json().catch(() => ({}))) as { summary?: string; usage?: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number }; costCents?: number; result?: Record<string, unknown> };
        const usage = body.usage ? { inputTokens: body.usage.inputTokens ?? 0, outputTokens: body.usage.outputTokens ?? 0, cachedInputTokens: body.usage.cachedInputTokens ?? 0, model: null, provider: "http" } : null;
        return { exitCode: 0, signal: null, usage, costCents: typeof body.costCents === "number" ? body.costCents : null, summary: body.summary ?? `HTTP ${method} ${url}`, sessionId: null, failureCode: null, failureMessage: null, retryNotBefore: null, result: body.result ?? {} };
      } catch (err) {
        if (ctx.signal.aborted) return failed("cancelled", "Cancelled");
        if (err instanceof DOMException && err.name === "AbortError") return failed("adapter_failed", `Request timed out after ${timeoutSec}s`);
        return failed("transient_upstream", err instanceof Error ? err.message : String(err));
      } finally {
        clearTimeout(timer);
        ctx.signal.removeEventListener("abort", onAbort);
      }
    },
    async testEnvironment({ config, timeoutMs }) {
      const url = typeof config.url === "string" ? config.url : "";
      if (!/^https?:\/\//.test(url)) return summarizeChecks("http", [{ code: "url_invalid", level: "error", message: "Enter an http(s) URL." }]);
      try {
        const res = await fetchImpl(url, { method: "HEAD", signal: AbortSignal.timeout(timeoutMs) });
        return summarizeChecks("http", [{ code: "url_reachable", level: res.status < 500 ? "info" : "warn", message: `HEAD ${url} answered ${res.status}` }]);
      } catch (err) {
        return summarizeChecks("http", [{ code: "url_unreachable", level: "warn", message: `Could not reach ${url}: ${err instanceof Error ? err.message : String(err)}` }]);
      }
    },
  };
}
