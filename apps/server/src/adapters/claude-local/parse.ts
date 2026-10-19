import type { RunUsage } from "@hindsight-os/shared";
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
  terminal: Record<string, unknown> | null;
  /** JSON records parsed so far; zero after a non-zero exit means the CLI never started the stream (a stale --resume says so on stderr only). */
  records: number;
}

type Emit = (kind: "system" | "assistant" | "tool_use" | "tool_result" | "usage", data: Record<string, unknown>) => void;

/**
 * Rejections of the agent's own setup rather than of the moment: the wrong model for the account, a model that
 * does not exist, a request the provider will refuse identically on every attempt. Shared with the codex adapter.
 */
export const SETUP_REJECTED = /invalid_request_error|invalid request|is not supported when using|model (`|')?[\w.-]+(`|')? (is )?(not supported|does not exist|not found)|unsupported model|unknown model|unsupported_country/;

/**
 * Paperclip claude-local parse.ts:242-596, reduced to the four families P2 acts on. `apiErrorStatus` (the result record's
 * `api_error_status`) decides first when present; the text (subtype, terminal_reason, and result joined by the caller) decides otherwise.
 */
export function classifyClaudeFailure(text: string, apiErrorStatus: number | null = null): { code: AdapterFailureCode; retryNotBefore: Date | null } {
  if (apiErrorStatus === 401 || apiErrorStatus === 403) return { code: "auth_required", retryNotBefore: null };
  if (apiErrorStatus === 429) return { code: "provider_quota", retryNotBefore: parseResetTime(text) };
  if (apiErrorStatus !== null && apiErrorStatus >= 500) return { code: "transient_upstream", retryNotBefore: null };
  // A request the provider will refuse every time: the wrong model for the account, a model that does not exist.
  if (apiErrorStatus === 400 || apiErrorStatus === 404 || apiErrorStatus === 422) return { code: "setup_invalid", retryNotBefore: null };
  const t = text.toLowerCase();
  if (/not logged in|please run \/login|invalid api key|authentication_error|oauth token (has )?expired/.test(t)) return { code: "auth_required", retryNotBefore: null };
  if (/usage limit|rate limit|rate_limit|429|quota/.test(t)) return { code: "provider_quota", retryNotBefore: parseResetTime(text) };
  if (/overloaded|529|502|503|504|internal server error|temporarily unavailable|econnreset|etimedout/.test(t)) return { code: "transient_upstream", retryNotBefore: null };
  if (/max turns|maximum number of turns|max_turns/.test(t)) return { code: "max_turns", retryNotBefore: null };
  if (SETUP_REJECTED.test(t)) return { code: "setup_invalid", retryNotBefore: null };
  return { code: "adapter_failed", retryNotBefore: null };
}

/** "reset at 7pm (UTC)" / "resets at 19:30" → the next such time; otherwise one hour. */
export function parseResetTime(text: string, now = new Date()): Date {
  const m = /reset(?:s)? at (\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (!m) return new Date(now.getTime() + 60 * 60_000);
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? "0");
  if (m[3]?.toLowerCase() === "pm" && hour < 12) hour += 12;
  if (m[3]?.toLowerCase() === "am" && hour === 12) hour = 0;
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute));
  return at.getTime() <= now.getTime() ? new Date(at.getTime() + 24 * 3600_000) : at;
}

export function createClaudeStreamParser(emit: Emit) {
  let buffer = "";
  const state: ClaudeParseResult = { sessionId: null, model: null, apiKeySource: null, usage: null, costCents: null, summary: null, isError: false, numTurns: null, failureCode: null, failureMessage: null, retryNotBefore: null, terminal: null, records: 0 };
  const perMessage = new Map<string, { input: number; output: number; cached: number; cacheWrite: number }>();

  function handle(record: Record<string, unknown>): void {
    state.records += 1;
    const type = record.type;
    if (typeof record.session_id === "string") state.sessionId = record.session_id;
    // Other system records (hook_started, hook_response, …) carry nothing the run needs; the raw log keeps them.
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
        // Paperclip de-dupes usage per message id with a max accumulator (parse.ts:102-112): streamed partials repeat the same id.
        const prev = perMessage.get(message.id) ?? { input: 0, output: 0, cached: 0, cacheWrite: 0 };
        perMessage.set(message.id, {
          input: Math.max(prev.input, message.usage.input_tokens ?? 0),
          output: Math.max(prev.output, message.usage.output_tokens ?? 0),
          cached: Math.max(prev.cached, message.usage.cache_read_input_tokens ?? 0),
          cacheWrite: Math.max(prev.cacheWrite, message.usage.cache_creation_input_tokens ?? 0),
        });
      }
      for (const block of message.content ?? []) {
        if (block.type === "text" && block.text) {
          state.summary = block.text;
          emit("assistant", { text: block.text });
        } else if (block.type === "tool_use") emit("tool_use", { tool: block.name, id: block.id, input: block.input });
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
      const modelUsage = (record.modelUsage ?? {}) as Record<string, Record<string, number>>;
      const models = Object.keys(modelUsage);
      // Cache writes are their own dimension in both halves: the rate card bills them above the input rate, so a
      // fold here would charge every cache write twice, once at 1.0x input and once at 1.25x.
      const totals = models.length > 0
        ? models.reduce((acc, m) => ({ input: acc.input + (modelUsage[m]!.inputTokens ?? 0), output: acc.output + (modelUsage[m]!.outputTokens ?? 0), cached: acc.cached + (modelUsage[m]!.cacheReadInputTokens ?? 0), cacheWrite: acc.cacheWrite + (modelUsage[m]!.cacheCreationInputTokens ?? 0) }), { input: 0, output: 0, cached: 0, cacheWrite: 0 })
        : { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0, cached: usage.cache_read_input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0 };
      state.usage = { inputTokens: totals.input, outputTokens: totals.output, cachedInputTokens: totals.cached, cacheWriteTokens: totals.cacheWrite, model: models.length > 1 ? "mixed" : (models[0] ?? state.model), provider: "anthropic" };
      state.costCents = typeof record.total_cost_usd === "number" ? Math.round(record.total_cost_usd * 100) : null;
      emit("usage", { ...state.usage, costUsd: record.total_cost_usd, durationMs: record.duration_ms, numTurns: state.numTurns });
      if (state.isError) {
        // subtype (error_max_turns, error_during_execution…), terminal_reason, and the text all carry signal; api_error_status wins when present.
        const c = classifyClaudeFailure(`${String(record.subtype ?? "")} ${String(record.terminal_reason ?? "")} ${String(record.result ?? "")}`, typeof record.api_error_status === "number" ? record.api_error_status : null);
        state.failureCode = c.code;
        state.retryNotBefore = c.retryNotBefore;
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
