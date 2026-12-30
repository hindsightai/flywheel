import { credentialRejected, modelAccessRejected } from "../credential-error";
import type { RunBilling, RunUsage } from "@hindsightai/shared";
import { parseResetTime, SETUP_REJECTED } from "../claude-local/parse";
import type { AdapterFailureCode } from "../contract";
import { webPagesOf, type WebPage } from "./rollout";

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
export function unwrapCodexError(message: string): { message: string; status: number | null; code?: string } {
  if (!message.trim().startsWith("{")) return { message, status: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(message) as unknown;
  } catch {
    return { message, status: null };
  }
  if (!parsed || typeof parsed !== "object") return { message, status: null };
  const record = parsed as { status?: unknown; message?: unknown; error?: { message?: unknown; status?: unknown; code?: unknown } };
  const status = typeof record.status === "number" ? record.status : typeof record.error?.status === "number" ? record.error.status : null;
  const inner = typeof record.error?.message === "string" ? record.error.message : typeof record.message === "string" ? record.message : null;
  return { message: inner ?? message, status, ...(typeof record.error?.code === "string" ? { code: record.error.code } : {}) };
}

/** Sorts a failure into the families P2 acts on. `status` from the provider envelope decides first when there is one. */
export function classifyCodexFailure(text: string, status: number | null = null): { code: AdapterFailureCode; retryNotBefore: Date | null } {
  if (credentialRejected(text, status)) return { code: "auth_required", retryNotBefore: null };
  if (modelAccessRejected(text, status)) return { code: "model_access", retryNotBefore: null };
  if (status === 403) return { code: "setup_invalid", retryNotBefore: null };
  if (status === 429) return { code: "provider_quota", retryNotBefore: parseResetTime(text.replace(/try again at/i, "reset at")) };
  if (status !== null && status >= 500) return { code: "transient_upstream", retryNotBefore: null };
  // A request the provider will refuse every time: the wrong model for the account, a model that does not exist.
  if (status === 400 || status === 404 || status === 422) return { code: "setup_invalid", retryNotBefore: null };
  const t = text.toLowerCase();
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
 *
 * Codex 0.166.0 adds `web_search`, read from run `01a19878-0381` in run_logs: `query` and `action`. A search has
 * `action: {type: "search", queries: [...]}`. A page open has `action: {type: "other"}` and the page's URL in
 * `query`. The item has `id` twice, and the second one, `exec-<uuid>`, is the `call_id` of the rollout's
 * `web_search_end`. The browsing tool's `exec` calls do not reach this stream. The MCP calls inside them arrive as
 * `mcp_tool_call`.
 *
 * Codex 0.166.0 in run six prints a different `web_search` item. Each `item.completed` carries `results`, the pages the
 * call read, so the stream holds the pages itself. The action types are `open_page` with `url`, `find_in_page` with
 * `pattern`, and `other` with an empty `query`. An `other` item is one browsing call that opened or clicked several
 * pages. The stream does not say which, so the parser records it as `web_browse` with its pages and no query.
 */
/**
 * Part E, Task E2: a fault of Codex itself in a failed item, or null.
 *
 * - Codex wraps each command in bwrap. When bwrap cannot start, the command never runs, and the output starts with
 *   bwrap's own line. A command that runs and prints such a line later is the command's output, and it is not read.
 * - A `file_change` is a write Codex makes itself. When it fails, no command of the agent is involved.
 */
function harnessFaultOf(item: CodexItem, output: unknown): { subtype: "sandbox_failed" | "write_failed"; message: string; path?: string } | null {
  if (item.type === "command_execution" && typeof output === "string") {
    const first = output.trimStart().split("\n", 1)[0] ?? "";
    return /^bwrap: /.test(first) ? { subtype: "sandbox_failed", message: first } : null;
  }
  if (item.type === "file_change") {
    const changes = Array.isArray(item.changes) ? (item.changes as Array<{ path?: unknown }>) : [];
    const path = changes.map((change) => change.path).find((value): value is string => typeof value === "string");
    const said = typeof output === "string" && output.trim() ? output.trim().split("\n", 1)[0]! : `Failed to write file ${path ?? ""}`.trim();
    return { subtype: "write_failed", message: said, ...(path ? { path } : {}) };
  }
  return null;
}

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
  id?: string;
  status?: unknown;
  query?: unknown;
  action?: { type?: unknown; queries?: unknown; url?: unknown; pattern?: unknown };
  results?: unknown;
}

/** Item types this parser reads on purpose. Any other type becomes a tool_use under its own name. */
const KNOWN_ITEMS = new Set(["agent_message", "command_execution", "mcp_tool_call", "file_change", "web_search", "error", "reasoning"]);

/**
 * The tool name and input of a `web_search` item. A page open names the page. A search names its queries. A find
 * names its pattern. A browsing call with no query (`action.type: "other"`) is `web_browse`, and its pages say what
 * it read.
 */
function webSearchCall(item: CodexItem): { tool: string; input: Record<string, unknown> } {
  const query = typeof item.query === "string" ? item.query : "";
  const action = item.action ?? {};
  const pattern = typeof action.pattern === "string" ? action.pattern : null;
  const url = typeof action.url === "string" ? action.url : /^https?:\/\//.test(query) ? query : null;
  if (url && action.type !== "search") return { tool: "web_open_page", input: { url, ...(pattern ? { pattern } : {}) } };
  if (pattern && (action.type === "find_in_page" || action.type === "findInPage")) return { tool: "web_find_in_page", input: { pattern } };
  const queries = Array.isArray(action.queries) ? action.queries.filter((q): q is string => typeof q === "string" && q.trim() !== "") : [];
  if (queries.length === 0 && !query.trim() && action.type !== "search") return { tool: "web_browse", input: {} };
  return { tool: "web_search", input: { query: queries[0] ?? query, ...(queries.length > 1 ? { queries } : {}) } };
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
 *
 * `pagesOf` gives the pages of one web search, from the rollout file (rollout.ts). The stream does not carry them.
 * The parser asks when the next record arrives, or at `flush()`, because codex writes the rollout line at about
 * the time it prints the item. The tool_result follows its tool_use with no event between them, so the transcript
 * pairs the two.
 */
export function createCodexStreamParser(emit: Emit, model: string | null = null, billing: RunBilling | null = null, pagesOf: ((threadId: string, callId: string) => WebPage[] | null) | null = null) {
  let buffer = "";
  let pendingSearch: string | null = null;

  function flushSearch(): void {
    if (!pendingSearch) return;
    const callId = pendingSearch;
    pendingSearch = null;
    const pages = pagesOf && state.sessionId ? pagesOf(state.sessionId, callId) : null;
    if (pages) emit("tool_result", { id: callId, content: { pages }, isError: false });
  }
  const state: CodexParseResult = { sessionId: null, usage: null, summary: null, started: false, terminal: false, failureCode: null, failureMessage: null, retryNotBefore: null, records: 0 };

  function usageFrom(raw: unknown): RunUsage | null {
    if (!raw || typeof raw !== "object") return null;
    const u = raw as Record<string, unknown>;
    const input = nonNegInt(u.input_tokens);
    const cached = nonNegInt(u.cached_input_tokens) ?? 0;
    const output = nonNegInt(u.output_tokens);
    if (input === null || output === null || cached > input) return null; // Validates the triple before trusting it
    return { inputTokens: input - cached, outputTokens: output, cachedInputTokens: cached, cacheWriteTokens: 0, model, provider: "openai", billing }; // codex counts cache hits inside input_tokens
  }

  function fail(raw: string, record: Record<string, unknown>): void {
    state.terminal = true;
    // The envelope stays in the run log (every record is logged verbatim); the run and the operator get the message inside it.
    const { message, status, code } = unwrapCodexError(raw);
    state.failureMessage = message;
    const detail = record.error as { status?: unknown; code?: unknown } | undefined;
    const http = record.status ?? detail?.status;
    const c = classifyCodexFailure(String(detail?.code ?? record.code ?? code ?? "") + " " + message, typeof http === "number" ? http : status);
    state.failureCode = c.code;
    state.retryNotBefore = c.retryNotBefore;
  }

  function handle(record: Record<string, unknown>): void {
    state.records += 1;
    flushSearch();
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
        // The id pairs the result with its call in the transcript.
        const id = item.id ? { id: item.id } : {};
        emit("tool_use", { tool: item.type === "mcp_tool_call" ? (item.tool ?? item.name ?? "mcp") : item.type, ...id, server: item.server, input: item.command ?? item.arguments ?? item.changes ?? null });
        const output = item.aggregated_output ?? item.result ?? item.error ?? item.output;
        // Codex marks a tool that answered an error with `status: "failed"` and leaves `error` null.
        const failed = (item.error !== undefined && item.error !== null) || item.status === "failed";
        if (output !== undefined) emit("tool_result", { ...id, content: output, isError: failed });
        // Part E, Task E2: the harness's own faults, named here so the server never reads them from a tool's output.
        const own = failed ? harnessFaultOf(item, output) : null;
        if (own) emit("system", { ...own, ...id });
      } else if (item.type === "web_search") {
        emit("tool_use", { ...webSearchCall(item), ...(item.id ? { id: item.id } : {}) });
        // Codex 0.166.0 prints the pages on the item. An older build left them for the rollout file.
        if (Array.isArray(item.results)) emit("tool_result", { ...(item.id ? { id: item.id } : {}), content: { pages: webPagesOf(item.results) }, isError: false });
        else if (item.id) pendingSearch = item.id;
      } else if (item.type === "error" && typeof item.message === "string") {
        emit("system", { subtype: "item.error", message: item.message });
      } else if (!KNOWN_ITEMS.has(item.type ?? "")) {
        // A type this parser does not know yet. The record keeps it under its own name, so nothing is lost.
        const { type, id: _id, ...rest } = item;
        emit("tool_use", { tool: type ?? "unknown_item", input: rest });
      }
      // `reasoning` stays out. It is the model's notes to itself, and the agent's messages already say what it does.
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
      fail(error?.message ?? "codex turn failed", record);
      return;
    }
    if (type === "error") fail(typeof record.message === "string" ? record.message : "codex error", record);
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
    /** Emits what waits on a later record: the pages of the last web search. Call it once the stream ends. */
    flush(): void {
      flushSearch();
    },
    result(): CodexParseResult {
      return state;
    },
  };
}
