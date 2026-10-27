import type { RunBilling, RunUsage } from "@hindsight-os/shared";
import { parseResetTime, SETUP_REJECTED } from "../claude-local/parse";
import type { AdapterFailureCode } from "../contract";

export interface CodexParseResult {
  sessionId: string | null;
  usage: RunUsage | null;
  summary: string | null;
  /** thread.started arrived: the protocol was running (the structural crash rule needs this). */
  started: boolean;
  /** turn.completed, turn.failed, or error arrived. */
  terminal: boolean;
  failureCode: AdapterFailureCode | null;
  failureMessage: string | null;
  retryNotBefore: Date | null;
  /** JSON records parsed so far; zero after a non-zero exit means codex never started the stream (a gone `resume` id says so on stderr only). */
  records: number;
}

type Emit = (kind: "assistant" | "tool_use" | "tool_result" | "system" | "usage", data: Record<string, unknown>) => void;

/**
 * codex reports a provider rejection by stuffing the provider's own JSON envelope into `message`:
 * `{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The 'gpt-5.5' model is not supported…"}}`.
 * The status and the human message are both in there; the envelope itself must never reach the operator.
 */
export function unwrapCodexError(message: string): { message: string; status: number | null } {
  if (!message.trim().startsWith("{")) return { message, status: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(message) as unknown;
  } catch {
    return { message, status: null };
  }
  if (!parsed || typeof parsed !== "object") return { message, status: null };
  const record = parsed as { status?: unknown; message?: unknown; error?: { message?: unknown; status?: unknown } };
  const status = typeof record.status === "number" ? record.status : typeof record.error?.status === "number" ? record.error.status : null;
  const inner = typeof record.error?.message === "string" ? record.error.message : typeof record.message === "string" ? record.message : null;
  return { message: inner ?? message, status };
}

/** Paperclip codex-local parse.ts:162-334, reduced to the families P2 acts on. `status` from the provider envelope decides first when there is one. */
export function classifyCodexFailure(text: string, status: number | null = null): { code: AdapterFailureCode; retryNotBefore: Date | null } {
  if (status === 401 || status === 403) return { code: "auth_required", retryNotBefore: null };
  if (status === 429) return { code: "provider_quota", retryNotBefore: parseResetTime(text.replace(/try again at/i, "reset at")) };
  if (status !== null && status >= 500) return { code: "transient_upstream", retryNotBefore: null };
  // A request the provider will refuse every time: the wrong model for the account, a model that does not exist.
  if (status === 400 || status === 404 || status === 422) return { code: "setup_invalid", retryNotBefore: null };
  const t = text.toLowerCase();
  if (/not logged in|login|unauthorized|401|invalid api key|refresh token/.test(t)) return { code: "auth_required", retryNotBefore: null };
  if (/rate limit|429|usage limit|quota|try again (at|in)/.test(t)) return { code: "provider_quota", retryNotBefore: /try again at/.test(t) ? parseResetTime(text.replace(/try again at/i, "reset at")) : new Date(Date.now() + 60 * 60_000) };
  if (/overloaded|high demand|temporar|502|503|504|econnreset|etimedout|remote compaction/.test(t)) return { code: "transient_upstream", retryNotBefore: null };
  if (SETUP_REJECTED.test(t)) return { code: "setup_invalid", retryNotBefore: null };
  return { code: "adapter_failed", retryNotBefore: null };
}

const nonNegInt = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/**
 * Item shapes from codex 0.145's `exec --json` (exec_events.rs; the trial run confirmed `thread.started`, `turn.started`,
 * `item.completed{item:{id,type,…}}`, `error{message}`, `turn.failed{error:{message}}`): `command_execution` carries
 * `command` and `aggregated_output`, `mcp_tool_call` carries `server`, `tool`, `arguments`, and `result`/`error`,
 * `file_change` carries `changes`, `agent_message` carries `text`, `error` carries `message`.
 */
interface CodexItem {
  type?: string;
  text?: string;
  message?: string;
  command?: unknown;
  aggregated_output?: unknown;
  server?: string;
  tool?: string;
  name?: string;
  arguments?: unknown;
  result?: unknown;
  error?: unknown;
  changes?: unknown;
  output?: unknown;
}

/**
 * `model` is the one the adapter asked codex for. Codex's own JSON stream never says: `thread.started` carries a
 * thread id and `turn.completed` carries three token counts, and that is all. It was hardcoded `null` here, so
 * every Codex run reached `priceUsage` unpriceable and a Codex-only company could never trip its budget cap:
 * one walk counted 26 Claude runs at $70.16 and ignored 153 Codex runs. Null stays null when the operator left
 * the model empty and codex used its CLI default, which is a thing nobody here can know.
 *
 * `billing` is the same kind of fact and comes the same way. The stream never says who pays, so the adapter asks
 * `codex login status` and passes the answer to this parser. A subscription run then prices as `included` at zero.
 * Null means the login check did not answer, and pricing treats the run as it always did.
 */
export function createCodexStreamParser(emit: Emit, model: string | null = null, billing: RunBilling | null = null) {
  let buffer = "";
  const state: CodexParseResult = { sessionId: null, usage: null, summary: null, started: false, terminal: false, failureCode: null, failureMessage: null, retryNotBefore: null, records: 0 };

  function usageFrom(raw: unknown): RunUsage | null {
    if (!raw || typeof raw !== "object") return null;
    const u = raw as Record<string, unknown>;
    const input = nonNegInt(u.input_tokens);
    const cached = nonNegInt(u.cached_input_tokens) ?? 0;
    const output = nonNegInt(u.output_tokens);
    if (input === null || output === null || cached > input) return null; // Paperclip validates the triple before trusting it
    return { inputTokens: input - cached, outputTokens: output, cachedInputTokens: cached, cacheWriteTokens: 0, model, provider: "openai", billing }; // codex counts cache hits inside input_tokens
  }

  function fail(raw: string): void {
    state.terminal = true;
    // The envelope stays in the run log (every record is logged verbatim); the run and the operator get the message inside it.
    const { message, status } = unwrapCodexError(raw);
    state.failureMessage = message;
    const c = classifyCodexFailure(message, status);
    state.failureCode = c.code;
    state.retryNotBefore = c.retryNotBefore;
  }

  function handle(record: Record<string, unknown>): void {
    state.records += 1;
    const type = record.type;
    if (type === "thread.started") {
      state.started = true;
      if (typeof record.thread_id === "string") state.sessionId = record.thread_id;
      emit("system", { subtype: "thread.started", threadId: record.thread_id });
      return;
    }
    if (type === "item.completed" && record.item && typeof record.item === "object") {
      const item = record.item as CodexItem;
      if (item.type === "agent_message" && typeof item.text === "string") {
        state.summary = item.text;
        emit("assistant", { text: item.text });
      } else if (item.type === "command_execution" || item.type === "mcp_tool_call" || item.type === "file_change") {
        emit("tool_use", { tool: item.type === "mcp_tool_call" ? (item.tool ?? item.name ?? "mcp") : item.type, server: item.server, input: item.command ?? item.arguments ?? item.changes ?? null });
        const output = item.aggregated_output ?? item.result ?? item.error ?? item.output;
        if (output !== undefined) emit("tool_result", { content: output, isError: item.error !== undefined && item.error !== null });
      } else if (item.type === "error" && typeof item.message === "string") {
        emit("system", { subtype: "item.error", message: item.message });
      }
      return;
    }
    if (type === "turn.completed") {
      state.terminal = true;
      const usage = usageFrom(record.usage);
      if (usage) {
        state.usage = usage;
        emit("usage", { ...usage });
      }
      return;
    }
    if (type === "turn.failed") {
      const error = record.error as { message?: string } | undefined;
      const usage = usageFrom(record.usage);
      if (usage) state.usage = usage;
      fail(error?.message ?? "codex turn failed");
      return;
    }
    if (type === "error") fail(typeof record.message === "string" ? record.message : "codex error");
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
          // non-JSON line; the raw log keeps it
        }
      }
    },
    result(): CodexParseResult {
      return state;
    },
  };
}
