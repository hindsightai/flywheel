import { createClient, createConfig, sdk, type Client } from "@vectorize-io/hindsight-client";
import { describeError } from "@hindsight-os/shared";
import { z } from "zod";
import type { BankConfig, BankStats, EnsureBankInput, HindsightBanks, MemoryDefense, MentalModel, ObservationStrategy, RecallHit } from "./banks";
import { HindsightError } from "./errors";

export interface RealHindsightOptions {
  /** Hindsight origin, e.g. http://localhost:8888. A trailing slash is dropped. */
  baseUrl: string;
  /** Sent as `Authorization: Bearer …` when set (HOS_HINDSIGHT_API_KEY). */
  apiKey?: string | undefined;
  /** Per-request deadline. Provisioning and counts are small calls; the default suits a local Hindsight. */
  timeoutMs?: number | undefined;
  /**
   * Deadline for a synchronous retain (`async: false`): Hindsight extracts and consolidates before answering, which
   * takes tens of seconds on a local model, so the short request timeout would drop every operator comment.
   */
  retainTimeoutMs?: number | undefined;
  /** Injected by unit tests; defaults to the global fetch. */
  fetch?: typeof fetch | undefined;
}

export const DEFAULT_TIMEOUT_MS = 5000;
export const DEFAULT_RETAIN_TIMEOUT_MS = 60_000;

/**
 * What every generated `sdk.*` call resolves to with `throwOnError` off (the default): `data` on a 2xx, otherwise
 * `error` (the parsed body, its text, or the transport error the client caught) plus `response` when one arrived.
 */
interface SdkResult {
  data?: unknown;
  error?: unknown;
  response?: Response | undefined;
}

// The fields Hindsight-OS reads (spec §7). Everything else in the bodies is ignored.
const StatsBody = z.object({
  total_nodes: z.number().int().nonnegative(),
  total_documents: z.number().int().nonnegative(),
  total_observations: z.number().int().nonnegative().nullish(),
  last_memory_write_at: z.string().nullish(),
  last_consolidated_at: z.string().nullish(),
  pending_operations: z.number().int().nonnegative(),
  failed_operations: z.number().int().nonnegative(),
});
const ConfigBody = z.object({ config: z.record(z.string(), z.unknown()) });
const TotalBody = z.object({ total: z.number().int().nonnegative() });
const DocumentIdsBody = z.object({ items: z.array(z.object({ id: z.string() })) });
/** How many documents listDocumentIds asks for in one page. */
export const DOCUMENT_PAGE_SIZE = 100;
const MentalModelBody = z.object({
  id: z.string(),
  name: z.string(),
  source_query: z.string().nullish(),
  content: z.string().nullish(),
  tags: z.array(z.string()).nullish(),
  last_refreshed_at: z.string().nullish(),
});
const MentalModelListBody = z.object({ items: z.array(MentalModelBody) });
const CreatedModelBody = z.object({ mental_model_id: z.string().nullish(), operation_id: z.string() });
const OperationBody = z.object({ operation_id: z.string() });
const HistoryBody = z.array(z.object({ previous_content: z.string().nullish(), changed_at: z.string() }));
const RecallBody = z.object({
  results: z.array(z.object({ id: z.string(), text: z.string(), type: z.string().nullish(), tags: z.array(z.string()).nullish(), occurred_start: z.string().nullish(), mentioned_at: z.string().nullish() })),
});

/**
 * The HindsightBanks implementation over the sibling checkout's generated SDK (spec §7). Every call goes through
 * `call()`, which maps HTTP and transport failures to HindsightError { operation, bankId, status?, cause }.
 */
export function createRealHindsight(options: RealHindsightOptions): HindsightBanks {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retainTimeoutMs = options.retainTimeoutMs ?? DEFAULT_RETAIN_TIMEOUT_MS;
  const headers: Record<string, string> = { "User-Agent": "hindsight-os" };
  if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
  const client: Client = createClient(
    createConfig({
      baseUrl: options.baseUrl.replace(/\/+$/, ""),
      headers,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    }),
  );

  async function call(
    operation: string,
    bankId: string,
    run: (signal: AbortSignal) => Promise<SdkResult>,
    accept: { okOn404?: boolean; timeoutMs?: number } = {},
  ): Promise<unknown> {
    const deadline = accept.timeoutMs ?? timeoutMs;
    let result: SdkResult;
    try {
      result = await run(AbortSignal.timeout(deadline));
    } catch (cause) {
      // The generated client catches fetch failures itself; this covers a serializer throwing or a custom fetch that throws synchronously.
      throw new HindsightError({ operation, bankId, message: `Hindsight ${operation} failed: ${describeError(cause)}`, cause });
    }
    if (result.response?.ok) return result.data;
    if (accept.okOn404 && result.response?.status === 404) return undefined;
    throw toHindsightError(operation, bankId, result, deadline);
  }

  const path = (bankId: string) => ({ bank_id: bankId });
  /** The bank's resolved `config` object. */
  const readConfig = async (operation: string, bankId: string): Promise<Record<string, unknown>> =>
    parse(operation, bankId, ConfigBody, await call(operation, bankId, (signal) => sdk.getBankConfig({ client, signal, path: path(bankId) }))).config;

  return {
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

    async getBankConfig(bankId): Promise<BankConfig> {
      const c = await readConfig("getBankConfig", bankId);
      return {
        reflectMission: stringOrNull(c.reflect_mission),
        disposition: {
          skepticism: traitOrNull(c.disposition_skepticism),
          literalism: traitOrNull(c.disposition_literalism),
          empathy: traitOrNull(c.disposition_empathy),
        },
        retainMission: stringOrNull(c.retain_mission),
        memoryDefense: defenseOrNull(c.memory_defense),
        observationStrategies: strategiesOf(c.consolidation_strategies),
      };
    },

    async updateBankConfig(bankId, updates) {
      const body: Record<string, unknown> = {};
      if (updates.retainMission !== undefined) body.retain_mission = updates.retainMission;
      if (updates.memoryDefense !== undefined) body.memory_defense = { enabled: updates.memoryDefense.enabled, rules: updates.memoryDefense.rules.map((rule) => ({ on: rule.on, action: rule.action })) };
      if (Object.keys(body).length === 0) return;
      await call("updateBankConfig", bankId, (signal) => sdk.updateBankConfig({ client, signal, path: path(bankId), body: { updates: body } }));
    },

    async setObservationStrategy(bankId, { tags, mission }) {
      const c = await readConfig("setObservationStrategy", bankId);
      const current: unknown[] = Array.isArray(c.consolidation_strategies) ? c.consolidation_strategies : [];
      const entry = { scopes: [{ tags: [...tags], tags_match: "all" }], observations_mission: mission };
      const at = current.findIndex((raw) => claimsExactly(raw, tags));
      // The entry this replaces keeps any setting Hindsight-OS does not write, such as a per-scope limit.
      const next = at >= 0 ? current.map((raw, i) => (i === at ? { ...(raw as Record<string, unknown>), ...entry } : raw)) : [...current, entry];
      await call("setObservationStrategy", bankId, (signal) => sdk.updateBankConfig({ client, signal, path: path(bankId), body: { updates: { consolidation_strategies: next } } }));
    },

    async getBankStats(bankId): Promise<BankStats> {
      const s = parse("getBankStats", bankId, StatsBody, await call("getBankStats", bankId, (signal) => sdk.getAgentStats({ client, signal, path: path(bankId) })));
      return {
        totalNodes: s.total_nodes,
        totalDocuments: s.total_documents,
        totalObservations: s.total_observations ?? 0,
        lastMemoryWriteAt: isoOrNull(s.last_memory_write_at),
        lastConsolidatedAt: isoOrNull(s.last_consolidated_at),
        pendingOperations: s.pending_operations,
        failedOperations: s.failed_operations,
      };
    },

    async countMentalModels(bankId) {
      const body = await call("countMentalModels", bankId, (signal) =>
        sdk.listMentalModels({ client, signal, path: path(bankId), query: { limit: 1, detail: "metadata" } }),
      );
      return parse("countMentalModels", bankId, TotalBody, body).total;
    },

    async countDocuments(bankId, tags) {
      const body = await call("countDocuments", bankId, (signal) =>
        sdk.listDocuments({ client, signal, path: path(bankId), query: { tags: [...tags], tags_match: "all_strict", limit: 1 } }),
      );
      return parse("countDocuments", bankId, TotalBody, body).total;
    },

    async listDocumentIds(bankId, tags) {
      const ids: string[] = [];
      for (let offset = 0; ; offset += DOCUMENT_PAGE_SIZE) {
        const body = await call("listDocumentIds", bankId, (signal) =>
          sdk.listDocuments({ client, signal, path: path(bankId), query: { tags: [...tags], tags_match: "all_strict", limit: DOCUMENT_PAGE_SIZE, offset } }),
        );
        const page = parse("listDocumentIds", bankId, DocumentIdsBody, body).items;
        ids.push(...page.map((item) => item.id));
        if (page.length < DOCUMENT_PAGE_SIZE) return ids;
      }
    },

    async deleteDocument(bankId, documentId) {
      await call("deleteDocument", bankId, (signal) => sdk.deleteDocument({ client, signal, path: { bank_id: bankId, document_id: documentId } }), { okOn404: true });
    },

    async retain(bankId, items, options = {}) {
      // A synchronous retain waits for extraction; an async one is acknowledged at once and keeps the request timeout.
      const sync = !(options.async ?? false);
      await call("retain", bankId, (signal) =>
        sdk.retainMemories({
          client,
          signal,
          path: path(bankId),
          body: {
            items: items.map((item) => ({
              content: item.content,
              tags: item.tags,
              observation_scopes: item.scopes,
              ...(item.context !== undefined ? { context: item.context } : {}),
              ...(item.documentId !== null ? { document_id: item.documentId, update_mode: "replace" as const } : {}),
              ...(item.timestamp !== undefined ? { timestamp: item.timestamp } : {}),
              ...(item.entities && item.entities.length > 0 ? { entities: item.entities.map((text) => ({ text })), resolve_entities: false } : {}),
            })),
            async: !sync,
          },
        }),
        sync ? { timeoutMs: retainTimeoutMs } : {},
      );
    },

    async createMentalModel(bankId, input) {
      const body = await call("createMentalModel", bankId, (signal) =>
        sdk.createMentalModel({
          client,
          signal,
          path: path(bankId),
          body: {
            ...(input.id !== undefined ? { id: input.id } : {}),
            name: input.name,
            source_query: input.sourceQuery,
            tags: input.tags,
            max_tokens: input.maxTokens,
            trigger: { refresh_after_consolidation: input.trigger.refreshAfterConsolidation },
          },
        }),
      );
      const created = parse("createMentalModel", bankId, CreatedModelBody, body);
      const id = created.mental_model_id ?? input.id;
      if (!id) throw new HindsightError({ operation: "createMentalModel", bankId, message: "Hindsight createMentalModel returned no model id" });
      return { id, operationId: created.operation_id };
    },

    async getMentalModel(bankId, id, options = {}) {
      const body = await call(
        "getMentalModel",
        bankId,
        (signal) => sdk.getMentalModel({ client, signal, path: { bank_id: bankId, mental_model_id: id }, query: { detail: "content" } }),
        options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {},
      );
      return toMentalModel(parse("getMentalModel", bankId, MentalModelBody, body));
    },

    async listMentalModels(bankId, options = {}) {
      const tags = options.tags ? [...options.tags] : undefined;
      const body = await call("listMentalModels", bankId, (signal) =>
        sdk.listMentalModels({
          client,
          signal,
          path: path(bankId),
          query: { detail: "content", limit: 100, ...(tags && tags.length > 0 ? { tags, tags_match: "all" as const } : {}) },
        }),
      );
      return parse("listMentalModels", bankId, MentalModelListBody, body).items.map(toMentalModel);
    },

    async refreshMentalModel(bankId, id) {
      const body = await call("refreshMentalModel", bankId, (signal) =>
        sdk.refreshMentalModel({ client, signal, path: { bank_id: bankId, mental_model_id: id } }),
      );
      return { operationId: parse("refreshMentalModel", bankId, OperationBody, body).operation_id };
    },

    async getMentalModelHistory(bankId, id) {
      const body = await call("getMentalModelHistory", bankId, (signal) =>
        sdk.getMentalModelHistory({ client, signal, path: { bank_id: bankId, mental_model_id: id } }),
      );
      return parse("getMentalModelHistory", bankId, HistoryBody, body).map((entry) => ({
        previousContent: entry.previous_content ?? null,
        changedAt: isoOrNull(entry.changed_at) ?? entry.changed_at,
      }));
    },

    async deleteMentalModel(bankId, id) {
      await call("deleteMentalModel", bankId, (signal) => sdk.deleteMentalModel({ client, signal, path: { bank_id: bankId, mental_model_id: id } }));
    },

    async recall(bankId, query): Promise<RecallHit[]> {
      const body = await call("recall", bankId, (signal) =>
        sdk.recallMemories({
          client,
          signal,
          path: path(bankId),
          body: { query: query.query, tag_groups: query.tagGroups.map((g) => ({ tags: g.tags, match: g.match })), max_tokens: query.maxTokens, budget: "mid" },
        }),
      );
      return parse("recall", bankId, RecallBody, body).results.map((r) => ({ id: r.id, text: r.text, type: r.type ?? null, tags: r.tags ?? [], occurredAt: r.occurred_start ?? null, mentionedAt: r.mentioned_at ?? null }));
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

function parse<T>(operation: string, bankId: string, schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`).join("; ");
  throw new HindsightError({ operation, bankId, message: `Hindsight ${operation} returned an unexpected body: ${issues}`, cause: parsed.error });
}

function toMentalModel(m: z.infer<typeof MentalModelBody>): MentalModel {
  return {
    id: m.id,
    name: m.name,
    sourceQuery: m.source_query ?? null,
    tags: m.tags ?? [],
    content: m.content ?? null,
    lastRefreshedAt: isoOrNull(m.last_refreshed_at),
  };
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const traitOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) ? value : null);

const DefenseBody = z.object({
  enabled: z.boolean().default(false),
  rules: z.array(z.object({ on: z.string(), action: z.enum(["allow", "redact", "block"]) })).default([]),
});
/** `memory_defense` as Hindsight stores it, or null when it is unset or not in a shape this client knows. */
function defenseOrNull(value: unknown): MemoryDefense | null {
  const parsed = DefenseBody.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const RuleBody = z.object({ tags: z.array(z.string()).default([]) });
const StrategyBody = z.object({ scopes: z.array(RuleBody).default([]), observations_mission: z.string().nullish() });
/** `consolidation_strategies`, in order. An entry in a shape this client does not know is left out of the answer. */
function strategiesOf(value: unknown): ObservationStrategy[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    const parsed = StrategyBody.safeParse(raw);
    return parsed.success ? [{ scopes: parsed.data.scopes.map((rule) => rule.tags), mission: parsed.data.observations_mission ?? null }] : [];
  });
}

/** True for a strategy whose one rule has exactly these tags: the entry setObservationStrategy owns. */
function claimsExactly(raw: unknown, tags: readonly string[]): boolean {
  const parsed = StrategyBody.safeParse(raw);
  if (!parsed.success || parsed.data.scopes.length !== 1) return false;
  const have = [...new Set(parsed.data.scopes[0]!.tags)].sort();
  const want = [...new Set(tags)].sort();
  return have.length === want.length && have.every((tag, i) => tag === want[i]);
}

/** Hindsight emits Python `isoformat()` strings (`+00:00`); the shared schemas want `Z`. */
function isoOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
