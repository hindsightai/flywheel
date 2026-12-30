import { credentialRejected, modelAccessRejected } from "../credential-error";
import type { RunBilling, RunUsage } from "@hindsightai/shared";
import type { AdapterFailureCode } from "../contract";

export interface ClaudeParseResult {
  sessionId: string | null;
  model: string | null;
  /** `apiKeySource` from the init record: "none" when the user's login is in use, else where the key came from. */
  apiKeySource: string | null;
  usage: RunUsage | null;
  costCents: number | null;
  summary: string | null;
  isError: boolean;
  numTurns: number | null;
  failureCode: AdapterFailureCode | null;
  failureMessage: string | null;
  retryNotBefore: Date | null;
  providerResetAt: string | null;
  terminal: Record<string, unknown> | null;
  /** JSON records parsed so far; zero after a non-zero exit means the CLI never started the stream (a stale --resume says so on stderr only). */
  records: number;
  /** The input tokens of the last API call: what the session holds now. Null before the first call reports usage. */
  contextTokens: number | null;
  /** The CLI compacted the conversation, so its summary replaced what the earlier messages said. */
  compacted: boolean;
}

type Emit = (kind: "system" | "assistant" | "tool_use" | "tool_result" | "usage", data: Record<string, unknown>) => void;

/**
 * Rejections of the agent's own setup rather than of the moment: the wrong model for the account, a model that
 * does not exist, a request the provider will refuse identically on every attempt. Shared with the codex adapter.
 */
export const SETUP_REJECTED = /invalid_request_error|invalid request|is not supported when using|model (`|')?[\w.-]+(`|')? (is )?(not supported|does not exist|not found)|unsupported model|unknown model|unsupported_country/;

/**
 * Sorts a failure into the four families P2 acts on. `apiErrorStatus` (the result record's
 * `api_error_status`) decides first when present; the text (subtype, terminal_reason, and result joined by the caller) decides otherwise.
 */
export function classifyClaudeFailure(text: string, apiErrorStatus: number | null = null): { code: AdapterFailureCode; retryNotBefore: Date | null } {
  if (credentialRejected(text, apiErrorStatus)) return { code: "auth_required", retryNotBefore: null };
  if (modelAccessRejected(text, apiErrorStatus)) return { code: "model_access", retryNotBefore: null };
  if (apiErrorStatus === 403) return { code: "setup_invalid", retryNotBefore: null };
  if (apiErrorStatus === 429) return { code: "provider_quota", retryNotBefore: parseResetTime(text) };
  if (apiErrorStatus !== null && apiErrorStatus >= 500) return { code: "transient_upstream", retryNotBefore: null };
  // A request the provider will refuse every time: the wrong model for the account, a model that does not exist.
  if (apiErrorStatus === 400 || apiErrorStatus === 404 || apiErrorStatus === 422) return { code: "setup_invalid", retryNotBefore: null };
  const t = text.toLowerCase();
  if (/usage limit|rate limit|rate_limit|429|quota|hit your (?:weekly|session) limit/.test(t)) return { code: "provider_quota", retryNotBefore: parseResetTime(text) };
  if (/overloaded|529|502|503|504|internal server error|temporarily unavailable|econnreset|etimedout/.test(t)) return { code: "transient_upstream", retryNotBefore: null };
  if (/max turns|maximum number of turns|max_turns/.test(t)) return { code: "max_turns", retryNotBefore: null };
  if (SETUP_REJECTED.test(t)) return { code: "setup_invalid", retryNotBefore: null };
  return { code: "adapter_failed", retryNotBefore: null };
}

/**
 * The time the provider says the limit lifts. One hour from now when it says nothing.
 *
 * Two faults killed a live company. The pattern required the word "at", and the message the harness
 * actually prints is "You've hit your session limit · resets 8:40am (America/Denver)". It matched
 * nothing, so every quota stall fell back to one hour. The limit had 1h49m left to run, so the retry
 * failed, and three of those exhausted the chain and ended the task for good.
 *
 * The time was also read as UTC while the message names the zone beside it. 8:40am America/Denver is
 * 14:40 UTC, and reading it as UTC retries six hours early.
 *
 * So "at" is optional and the zone in parentheses decides what the clock time means.
 */
export function parseResetTime(text: string, now = new Date()): Date {
  const m = /reset(?:s)?(?: at)? (\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (!m) return new Date(now.getTime() + 60 * 60_000);
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? "0");
  if (m[3]?.toLowerCase() === "pm" && hour < 12) hour += 12;
  if (m[3]?.toLowerCase() === "am" && hour === 12) hour = 0;
  const zone = parseZone(text);
  const at = zonedTime(now, hour, minute, zone);
  return at.getTime() <= now.getTime() ? new Date(at.getTime() + 24 * 3600_000) : at;
}

/** The IANA zone the message prints beside the time, as in "(America/Denver)". UTC when there is none. */
function parseZone(text: string): string {
  const m = /\(([A-Za-z]+(?:\/[A-Za-z_+-]+)+|UTC|GMT)\)/.exec(text);
  if (!m?.[1]) return "UTC";
  const zone = m[1] === "GMT" ? "UTC" : m[1];
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    // A zone this runtime does not know is worse than no zone: it would throw on every later quota stall.
    return "UTC";
  }
}

/** Today's `hour:minute` as read on a clock in `zone`, as an instant. */
function zonedTime(now: Date, hour: number, minute: number, zone: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  const guess = Date.UTC(get("year"), get("month") - 1, get("day"), hour, minute);
  // One correction is enough: the offset at the guess is the offset at the answer, except across a
  // changeover, where the hour it lands on does not exist on that clock anyway.
  return new Date(guess - zoneOffsetMs(new Date(guess), zone));
}

/** How far `zone` is ahead of UTC at that instant, in milliseconds. */
function zoneOffsetMs(at: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The CLI says `"none"` when the user's login paid. Anything else names the key, which means the API bills it. */
const billingOf = (apiKeySource: string | null): RunBilling | null => (apiKeySource === null ? null : apiKeySource === "none" ? "subscription" : "api");

const OWN_COUNTS = ["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "costUSD"] as const;

export function createClaudeStreamParser(emit: Emit) {
  let buffer = "";
  const state: ClaudeParseResult = { sessionId: null, model: null, apiKeySource: null, usage: null, costCents: null, summary: null, isError: false, numTurns: null, failureCode: null, failureMessage: null, retryNotBefore: null, providerResetAt: null, terminal: null, records: 0, contextTokens: null, compacted: false };
  const perMessage = new Map<string, { input: number; output: number; cached: number; cacheWrite: number }>();
  /**
   * The counts of this run for each model, added over its result records. `modelUsage` and `total_cost_usd` of a
   * result record count the whole session, so a resumed run repeats the counts of each run before it.
   * `model_usage_since_last_result` counts only the calls since the result record before.
   */
  const ownUsage: Record<string, Record<string, number>> = {};

  function rejectedReset(info: unknown): string | null {
    if (!info || typeof info !== "object" || !("status" in info) || info.status !== "rejected" || !("resetsAt" in info)) return null;
    const seconds = info.resetsAt;
    if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds <= 0) return null;
    const date = new Date(seconds * 1000);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  let eventReset: string | null = null;

  function handle(record: Record<string, unknown>): void {
    state.records += 1;
    const type = record.type;
    if (type === "rate_limit_event") eventReset = rejectedReset(record.rate_limit_info);
    if (typeof record.session_id === "string") state.sessionId = record.session_id;
    // Other system records (hook_started, hook_response, …) carry nothing the run needs; the raw log keeps them.
    if (type === "system" && record.subtype === "compact_boundary") state.compacted = true;
    if (type === "system" && record.subtype === "init") {
      if (typeof record.model === "string") state.model = record.model;
      if (typeof record.apiKeySource === "string") state.apiKeySource = record.apiKeySource;
      emit("system", { subtype: "init", model: record.model, tools: Array.isArray(record.tools) ? record.tools.length : 0, mcpServers: record.mcp_servers, apiKeySource: record.apiKeySource });
      return;
    }
    if (type === "assistant" && record.message && typeof record.message === "object") {
      const message = record.message as { id?: string; model?: string; usage?: Record<string, number>; content?: { type: string; text?: string; name?: string; input?: unknown; id?: string }[] };
      if (message.model && !message.model.startsWith("<")) state.model = message.model;
      if (message.id && message.usage) {
        // A max accumulator de-dupes usage per message id, because streamed partials repeat the same id.
        const prev = perMessage.get(message.id) ?? { input: 0, output: 0, cached: 0, cacheWrite: 0 };
        perMessage.set(message.id, {
          input: Math.max(prev.input, message.usage.input_tokens ?? 0),
          output: Math.max(prev.output, message.usage.output_tokens ?? 0),
          cached: Math.max(prev.cached, message.usage.cache_read_input_tokens ?? 0),
          cacheWrite: Math.max(prev.cacheWrite, message.usage.cache_creation_input_tokens ?? 0),
        });
        const last = perMessage.get(message.id)!;
        state.contextTokens = last.input + last.cached + last.cacheWrite;
      }
      for (const block of message.content ?? []) {
        if (block.type === "text" && block.text) {
          state.summary = block.text;
          emit("assistant", { text: block.text });
        } else if (block.type === "tool_use") emit("tool_use", { tool: block.name, id: block.id, input: block.input });
        else if (block.type !== "text" && block.type !== "thinking" && block.type !== "redacted_thinking") {
          // A block this parser does not know, such as a server tool's call or result. The record keeps it under
          // its own name. WebSearch and WebFetch are plain tool_use blocks and take the branch above.
          const { type, name, id, input, ...rest } = block as { type: string; name?: string; id?: string; input?: unknown } & Record<string, unknown>;
          emit("tool_use", { tool: name ?? type, ...(id ? { id } : {}), input: input ?? rest });
        }
      }
      return;
    }
    if (type === "user" && record.message && typeof record.message === "object") {
      const content = (record.message as { content?: { type: string; tool_use_id?: string; content?: unknown; is_error?: boolean }[] }).content ?? [];
      for (const block of content) if (block.type === "tool_result") emit("tool_result", { id: block.tool_use_id, isError: block.is_error ?? false, content: block.content });
      return;
    }
    if (type === "result") {
      state.terminal = record;
      state.isError = record.is_error === true;
      state.numTurns = typeof record.num_turns === "number" ? record.num_turns : null;
      if (typeof record.result === "string" && record.result) state.summary = record.result;
      const usage = (record.usage ?? {}) as Record<string, number>;
      const since = record.model_usage_since_last_result as Record<string, Record<string, number>> | undefined;
      for (const [model, counts] of Object.entries(since ?? {})) {
        const sum = (ownUsage[model] ??= {});
        for (const count of OWN_COUNTS) sum[count] = (sum[count] ?? 0) + (counts[count] ?? 0);
      }
      // A CLI with no counts for each result gives the counts of the session only.
      const modelUsage = since ? ownUsage : ((record.modelUsage ?? {}) as Record<string, Record<string, number>>);
      const costUsd = since ? Object.values(ownUsage).reduce((total, counts) => total + (counts.costUSD ?? 0), 0) : record.total_cost_usd;
      const models = Object.keys(modelUsage);
      // Cache writes are their own dimension in both halves: the rate card bills them above the input rate, so a
      // fold here would charge every cache write twice, once at 1.0x input and once at 1.25x.
      const totals = models.length > 0
        ? models.reduce((acc, m) => ({ input: acc.input + (modelUsage[m]!.inputTokens ?? 0), output: acc.output + (modelUsage[m]!.outputTokens ?? 0), cached: acc.cached + (modelUsage[m]!.cacheReadInputTokens ?? 0), cacheWrite: acc.cacheWrite + (modelUsage[m]!.cacheCreationInputTokens ?? 0) }), { input: 0, output: 0, cached: 0, cacheWrite: 0 })
        : { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0, cached: usage.cache_read_input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0 };
      state.usage = { inputTokens: totals.input, outputTokens: totals.output, cachedInputTokens: totals.cached, cacheWriteTokens: totals.cacheWrite, model: models.length > 1 ? "mixed" : (models[0] ?? state.model), provider: "anthropic", billing: billingOf(state.apiKeySource) };
      state.costCents = typeof costUsd === "number" ? Math.round(costUsd * 100) : null;
      emit("usage", { ...state.usage, costUsd, durationMs: record.duration_ms, numTurns: state.numTurns });
      if (state.isError) {
        // subtype (error_max_turns, error_during_execution…), terminal_reason, and the text all carry signal; api_error_status wins when present.
        const params = record.api_error_params;
        const code = params && typeof params === "object" && "code" in params ? params.code : record.api_error_code;
        const c = classifyClaudeFailure(`${String(code ?? "")} ${String(record.subtype ?? "")} ${String(record.terminal_reason ?? "")} ${String(record.result ?? "")}`, typeof record.api_error_status === "number" ? record.api_error_status : null);
        const reset = rejectedReset(params && typeof params === "object" && "rate_limit_info" in params ? params.rate_limit_info : null);
        state.failureCode = reset ? "provider_quota" : c.code;
        state.providerResetAt = state.failureCode === "provider_quota" ? reset ?? eventReset : null;
        state.retryNotBefore = state.providerResetAt ? new Date(state.providerResetAt) : c.retryNotBefore;
        state.failureMessage = typeof record.result === "string" ? record.result : "Claude Code reported an error";
      }
    }
  }

  return {
    feed(chunk: string): void {
      buffer += chunk;
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line.startsWith("{")) continue;
        try {
          handle(JSON.parse(line) as Record<string, unknown>);
        } catch {
          // a partial or non-JSON line; the raw log keeps it
        }
      }
    },
    result(): ClaudeParseResult {
      return state;
    },
  };
}
