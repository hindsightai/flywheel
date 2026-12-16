import { createClient, createConfig, sdk, type Client } from "@vectorize-io/hindsight-client";
import { describeError } from "@hindsightai/shared";
import type { EnsureBankInput, HindsightBanks } from "./banks";
import { HindsightError } from "./errors";

export interface RealHindsightOptions {
  /** Hindsight origin, e.g. http://localhost:8888. A trailing slash is dropped. */
  baseUrl: string;
  /** Sent as `Authorization: Bearer …` when set (FLYWHEEL_HINDSIGHT_API_KEY). */
  apiKey?: string | undefined;
  /** Per-request deadline. Provisioning and counts are small calls; the default suits a local Hindsight. */
  timeoutMs?: number | undefined;
  /** Injected by unit tests; defaults to the global fetch. */
  fetch?: typeof fetch | undefined;
}

export const DEFAULT_TIMEOUT_MS = 5000;
// Retain and Reflect run a model synchronously, unlike the bank administration calls.
const MEMORY_TIMEOUT_MS = 120_000;

/**
 * What every generated `sdk.*` call resolves to with `throwOnError` off (the default): on a failure, `error` (the
 * parsed body, its text, or the transport error the client caught), plus `response` when one arrived.
 */
interface SdkResult {
  error?: unknown;
  response?: Response | undefined;
}

/**
 * The HindsightBanks implementation over the sibling checkout's generated SDK (spec §7). Every call goes through
 * `call()`, which maps HTTP and transport failures to HindsightError { operation, bankId, status?, cause }.
 */
export function createRealHindsight(options: RealHindsightOptions): HindsightBanks {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const memoryTimeoutMs = options.timeoutMs ?? MEMORY_TIMEOUT_MS;
  const headers: Record<string, string> = { "User-Agent": "flywheel" };
  if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
  const client: Client = createClient(
    createConfig({
      baseUrl: options.baseUrl.replace(/\/+$/, ""),
      headers,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    }),
  );

  async function call<T extends SdkResult>(
    operation: string,
    bankId: string,
    run: (signal: AbortSignal) => Promise<T>,
    accept: { okOn404?: boolean; deadlineMs?: number } = {},
  ): Promise<T> {
    const deadlineMs = accept.deadlineMs ?? timeoutMs;
    let result: T;
    try {
      result = await run(AbortSignal.timeout(deadlineMs));
    } catch (cause) {
      // The generated client catches fetch failures itself; this covers a serializer throwing or a custom fetch that throws synchronously.
      throw new HindsightError({ operation, bankId, message: `Hindsight ${operation} failed: ${describeError(cause)}`, cause });
    }
    if (result.response?.ok) return result;
    if (accept.okOn404 && result.response?.status === 404) return result;
    throw toHindsightError(operation, bankId, result, deadlineMs);
  }

  const path = (bankId: string) => ({ bank_id: bankId });
  return {
    async retainDocument({ bankId, documentId, content, timestamp, tags, metadata }, shutdown) {
      const result = await call("retainDocument", bankId, (signal) =>
        sdk.retainMemories({
          client, signal: shutdown ? AbortSignal.any([signal, shutdown]) : signal, path: path(bankId),
          body: { async: false, items: [{ document_id: documentId, content, timestamp, tags, metadata }] },
        }),
        { deadlineMs: memoryTimeoutMs },
      );
      if (!result.data?.success || result.data.async || result.data.items_count !== 1) {
        throw new HindsightError({ operation: "retainDocument", bankId, message: "Hindsight did not confirm synchronous document retention" });
      }
    },

    async recallDocuments({ bankId, query, tags, maxTokens }, shutdown) {
      if (!tags.length || !Number.isSafeInteger(maxTokens) || maxTokens <= 0) {
        throw new HindsightError({ operation: "recallDocuments", bankId, message: "Scoped Recall needs tags and a positive token budget" });
      }
      const result = await call("recallDocuments", bankId, (signal) =>
        sdk.recallMemories({
          client, path: path(bankId), signal: shutdown ? AbortSignal.any([signal, shutdown]) : signal,
          body: { query, tags, tags_match: "all_strict", max_tokens: maxTokens, types: ["world", "experience"], budget: "low" },
        }), { deadlineMs: memoryTimeoutMs });
      if (!Array.isArray(result.data?.results)) {
        throw new HindsightError({ operation: "recallDocuments", bankId, message: "Hindsight returned no Recall results array" });
      }
      return result.data.results.flatMap(({ document_id, text }) =>
        document_id && typeof text === "string" ? [{ documentId: document_id, text }] : []);
    },

    async getDocumentRevision({ bankId, documentId, includeProof }, shutdown) {
      const result = await call("getDocumentRevision", bankId, (signal) => sdk.getDocument({
        client, path: { bank_id: bankId, document_id: documentId }, signal: shutdown ? AbortSignal.any([signal, shutdown]) : signal,
      }), { okOn404: true });
      if (result.response?.status === 404) return null;
      if (result.data?.id !== documentId || result.data.bank_id !== bankId) {
        throw new HindsightError({ operation: "getDocumentRevision", bankId, message: "Hindsight returned a mismatched document" });
      }
      const revision = result.data.document_metadata?.summary_revision;
      return {
        revision: typeof revision === "string" ? revision : null,
        ...(includeProof && { proof: { content: result.data.original_text, tags: result.data.tags ?? [], metadata: result.data.document_metadata ?? {} } }),
      };
    },

    async removeDocument({ bankId, documentId }, shutdown) {
      await call("removeDocument", bankId, (signal) => sdk.deleteDocument({
        client, path: { bank_id: bankId, document_id: documentId }, signal: shutdown ? AbortSignal.any([signal, shutdown]) : signal,
      }), { okOn404: true, deadlineMs: memoryTimeoutMs });
    },

    async reflect({ bankId, question, tags }) {
      const result = await call("reflect", bankId, (signal) =>
        sdk.reflect({
          client, signal, path: path(bankId),
          body: {
            query: question, tags, tags_match: "all_strict", budget: "low", include: { facts: {} },
            exclude_mental_models: true, fact_types: ["world", "experience"],
          },
        }),
        { deadlineMs: memoryTimeoutMs },
      );
      if (typeof result.data?.text !== "string") {
        throw new HindsightError({ operation: "reflect", bankId, message: "Hindsight returned no Reflect answer" });
      }
      const sources = (result.data.based_on?.memories ?? []).flatMap((fact) =>
        fact.document_id ? [{ documentId: fact.document_id, text: fact.text }] : []);
      return { text: result.data.text, sources };
    },

    async ensureBank({ bankId, reflectMission, disposition }: EnsureBankInput) {
      // PUT is create-or-update, so no existence probe (spec §7); the PATCH repeats the mission so a resync never
      // depends on PUT's update semantics for that field.
      await call("ensureBank", bankId, (signal) =>
        sdk.createOrUpdateBank({ client, signal, path: path(bankId), body: { reflect_mission: reflectMission } }),
      );
      await call("ensureBank", bankId, (signal) =>
        sdk.updateBankConfig({
          client,
          signal,
          path: path(bankId),
          body: {
            updates: {
              reflect_mission: reflectMission,
              disposition_skepticism: disposition.skepticism,
              disposition_literalism: disposition.literalism,
              disposition_empathy: disposition.empathy,
            },
          },
        }),
      );
    },

    async deleteBank(bankId) {
      // Absent is the state we want: Hindsight answers 200 for an unknown bank today; a 404 counts as success too.
      await call("deleteBank", bankId, (signal) => sdk.deleteBank({ client, signal, path: path(bankId) }), { okOn404: true });
    },
  };
}

function toHindsightError(operation: string, bankId: string, result: SdkResult, timeoutMs: number): HindsightError {
  const status = result.response?.status;
  const reason = describeFailure(result.error, timeoutMs);
  const message =
    status === undefined
      ? `Hindsight ${operation} failed: ${reason || "no response"}`
      : `Hindsight ${operation} failed with HTTP ${status}${reason ? `: ${reason}` : ""}`;
  return new HindsightError({ operation, bankId, message, cause: result.error, ...(status === undefined ? {} : { status }) });
}

/**
 * FastAPI error bodies are `{ detail }`; transport failures are Errors (TimeoutError from the per-call signal); a non-JSON
 * body (an HTML 502 page from a proxy) arrives as its text and is reduced to one short line; anything else is shown as JSON.
 */
function describeFailure(error: unknown, timeoutMs: number): string {
  if (error instanceof DOMException && error.name === "TimeoutError") return `timed out after ${timeoutMs}ms`;
  if (error instanceof Error) return describeError(error);
  if (typeof error === "string") return summarizeText(error);
  if (error && typeof error === "object" && "detail" in error) {
    const detail = (error as { detail: unknown }).detail;
    return typeof detail === "string" ? detail : JSON.stringify(detail);
  }
  if (error === undefined || error === null) return "";
  return JSON.stringify(error);
}

const MAX_TEXT_REASON = 200;

/** Strips tags and collapses whitespace so an HTML error page reads as its visible text, capped at MAX_TEXT_REASON characters. */
function summarizeText(text: string): string {
  const line = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return line.length > MAX_TEXT_REASON ? `${line.slice(0, MAX_TEXT_REASON - 1)}…` : line;
}
