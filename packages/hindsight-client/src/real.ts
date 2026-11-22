import { createClient, createConfig, sdk, type Client } from "@vectorize-io/hindsight-client";
import { describeError } from "@hindsight-os/shared";
import { z } from "zod";
import type { BankConfig, BankStats, Directive, EnsureBankInput, EntityLabelGroup, HindsightBanks, MemoryDefense, MentalModel, ObservationStrategy, PageTrigger, RecallHit, ReflectResult } from "./banks";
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
/** A reflect runs an agent loop, so it takes longer than a recall. */
export const DEFAULT_REFLECT_TIMEOUT_MS = 30_000;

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
const NodeBody: z.ZodType<NodeShape> = z.lazy(() =>
  z.object({ id: z.string(), kind: z.string(), name: z.string(), parent_id: z.string().nullish(), mental_model_id: z.string().nullish(), children: z.array(NodeBody).optional() }),
);
type NodeShape = { id: string; kind: string; name: string; parent_id?: string | null | undefined; mental_model_id?: string | null | undefined; children?: NodeShape[] | undefined };
const TreeBody = z.object({ roots: z.array(NodeBody) });
const FolderBody = z.object({ id: z.string() });
const CreatedPageBody = z.object({ page_id: z.string(), mental_model_id: z.string() });
const PageBody = z.object({ id: z.string(), name: z.string(), tags: z.array(z.string()).nullish(), timestamp: z.string().nullish(), body: z.string().nullish(), mental_model_id: z.string().nullish() });
const SearchBody = z.object({ results: z.array(z.object({ id: z.string(), name: z.string(), mental_model_id: z.string().nullish(), snippet: z.string(), score: z.number() })) });
const RecallBody = z.object({
  results: z.array(z.object({ id: z.string(), text: z.string(), type: z.string().nullish(), tags: z.array(z.string()).nullish(), occurred_start: z.string().nullish(), mentioned_at: z.string().nullish() })),
});
const DirectiveBody = z.object({
  id: z.string(),
  name: z.string(),
  content: z.string(),
  priority: z.number().nullish(),
  is_active: z.boolean().nullish(),
  tags: z.array(z.string()).nullish(),
});
const DirectiveListBody = z.object({ items: z.array(DirectiveBody) });
/** `BankTemplateImportResponse`, the fields Hindsight-OS reads. */
const ImportBody = z.object({
  mental_models_created: z.array(z.string()).default([]),
  mental_models_updated: z.array(z.string()).default([]),
  directives_created: z.array(z.string()).default([]),
  directives_updated: z.array(z.string()).default([]),
});
/** How many directives listDirectives asks for in one page. */
export const DIRECTIVE_PAGE_SIZE = 100;
const ReflectBody = z.object({
  text: z.string(),
  structured_output: z.unknown().nullish(),
  structured_output_error: z.string().nullish(),
  based_on: z
    .object({
      memories: z.array(z.object({ id: z.string().nullish() })).nullish(),
      mental_models: z.array(z.object({ id: z.string() })).nullish(),
      directives: z.array(z.object({ id: z.string() })).nullish(),
    })
    .nullish(),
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
  const removeDirective = async (operation: string, bankId: string, id: string): Promise<void> => {
    await call(operation, bankId, (signal) => sdk.deleteDirective({ client, signal, path: { bank_id: bankId, directive_id: id } }), { okOn404: true });
  };
  const listAllDirectives = async (operation: string, bankId: string): Promise<Directive[]> => {
    const all: Directive[] = [];
    for (let offset = 0; ; offset += DIRECTIVE_PAGE_SIZE) {
      const body = await call(operation, bankId, (signal) => sdk.listDirectives({ client, signal, path: path(bankId), query: { active_only: false, limit: DIRECTIVE_PAGE_SIZE, offset } }));
      const page = parse(operation, bankId, DirectiveListBody, body).items;
      all.push(...page.map(toDirective));
      if (page.length < DIRECTIVE_PAGE_SIZE) return all;
    }
  };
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
        entityLabels: labelsOf(c.entity_labels),
      };
    },

    async updateBankConfig(bankId, updates) {
      const body: Record<string, unknown> = {};
      if (updates.retainMission !== undefined) body.retain_mission = updates.retainMission;
      if (updates.memoryDefense !== undefined) body.memory_defense = { enabled: updates.memoryDefense.enabled, rules: updates.memoryDefense.rules.map((rule) => ({ on: rule.on, action: rule.action })) };
      if (updates.entityLabels !== undefined) {
        body.entity_labels = updates.entityLabels.map((group) => ({ key: group.key, description: group.description, type: group.type, values: group.values.map((v) => ({ value: v.value, description: v.description })), optional: group.optional, tag: group.tag }));
      }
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
              ...(item.metadata && Object.keys(item.metadata).length > 0 ? { metadata: item.metadata } : {}),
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

    async reflect(bankId, input): Promise<ReflectResult> {
      const body = await call(
        "reflect",
        bankId,
        (signal) =>
          sdk.reflect({
            client,
            signal,
            path: path(bankId),
            body: {
              query: input.query,
              ...(input.tagGroups ? { tag_groups: input.tagGroups.map((g) => ({ tags: g.tags, match: g.match })) } : {}),
              ...(input.budget !== undefined ? { budget: input.budget } : {}),
              ...(input.maxTokens !== undefined ? { max_tokens: input.maxTokens } : {}),
              ...(input.responseSchema !== undefined ? { response_schema: input.responseSchema } : {}),
              include: { facts: {} },
            },
          }),
        { timeoutMs: input.timeoutMs ?? DEFAULT_REFLECT_TIMEOUT_MS },
      );
      const answer = parse("reflect", bankId, ReflectBody, body);
      if (answer.structured_output_error) {
        throw new HindsightError({ operation: "reflect", bankId, message: `Hindsight reflect failed: structured output error: ${answer.structured_output_error}` });
      }
      return {
        text: answer.text,
        structured: answer.structured_output ?? null,
        basedOn: {
          memoryIds: (answer.based_on?.memories ?? []).flatMap((m) => (m.id ? [m.id] : [])),
          mentalModelIds: (answer.based_on?.mental_models ?? []).map((m) => m.id),
          directiveIds: (answer.based_on?.directives ?? []).map((d) => d.id),
        },
      };
    },

    async importTemplate(bankId, template) {
      const bank = template.bank;
      const config = bank
        ? {
            ...(bank.observationsMission !== undefined ? { observations_mission: bank.observationsMission } : {}),
            ...(bank.maxObservationsPerScope !== undefined ? { max_observations_per_scope: bank.maxObservationsPerScope } : {}),
            ...(bank.consolidationDedupThreshold !== undefined ? { consolidation_dedup_threshold: bank.consolidationDedupThreshold } : {}),
          }
        : null;
      const body = {
        version: "1",
        ...(config ? { bank: config } : {}),
        ...(template.mentalModels
          ? {
              mental_models: template.mentalModels.map((m) => ({
                id: m.id,
                name: m.name,
                source_query: m.sourceQuery,
                tags: [...m.tags],
                max_tokens: m.maxTokens,
                trigger: { refresh_after_consolidation: m.trigger.refreshAfterConsolidation },
              })),
            }
          : {}),
        ...(template.directives ? { directives: template.directives.map((d) => ({ name: d.name, content: d.content, priority: d.priority, is_active: d.isActive, tags: [...d.tags] })) } : {}),
      };
      const answer = parse(
        "importTemplate",
        bankId,
        ImportBody,
        await call("importTemplate", bankId, (signal) => sdk.importBankTemplate({ client, signal, path: path(bankId), body })),
      );
      return { mentalModelsCreated: answer.mental_models_created, mentalModelsUpdated: answer.mental_models_updated, directivesCreated: answer.directives_created, directivesUpdated: answer.directives_updated };
    },

    async listDirectives(bankId) {
      return listAllDirectives("listDirectives", bankId);
    },

    async upsertDirective(bankId, directive) {
      // Hindsight does not keep names unique. The first match stays and the others go.
      const [found, ...extra] = (await listAllDirectives("upsertDirective", bankId)).filter((d) => d.name === directive.name);
      const fields = { name: directive.name, content: directive.content, priority: directive.priority, is_active: directive.isActive, tags: [...directive.tags] };
      const body = found
        ? await call("upsertDirective", bankId, (signal) => sdk.updateDirective({ client, signal, path: { bank_id: bankId, directive_id: found.id }, body: fields }))
        : await call("upsertDirective", bankId, (signal) => sdk.createDirective({ client, signal, path: path(bankId), body: fields }));
      const result = toDirective(parse("upsertDirective", bankId, DirectiveBody, body));
      for (const d of extra) await removeDirective("upsertDirective", bankId, d.id);
      return result;
    },

    async deleteDirectiveByName(bankId, name) {
      for (const d of (await listAllDirectives("deleteDirectiveByName", bankId)).filter((d) => d.name === name)) await removeDirective("deleteDirectiveByName", bankId, d.id);
    },

    async writeDirective(bankId, directive, id) {
      const fields = { name: directive.name, content: directive.content, priority: directive.priority, is_active: directive.isActive, tags: [...directive.tags] };
      const update = (directiveId: string) => call("writeDirective", bankId, (signal) => sdk.updateDirective({ client, signal, path: { bank_id: bankId, directive_id: directiveId }, body: fields }));
      const create = () => call("writeDirective", bankId, (signal) => sdk.createDirective({ client, signal, path: path(bankId), body: fields }));
      let body: unknown;
      try {
        body = id ? await update(id) : await create();
      } catch (err) {
        if (!id || !(err instanceof HindsightError) || err.status !== 404) throw err;
        // The listed directive went before the write. The client lists again and writes once more, by the name.
        const found = (await listAllDirectives("writeDirective", bankId)).find((d) => d.name === directive.name);
        body = found ? await update(found.id) : await create();
      }
      return toDirective(parse("writeDirective", bankId, DirectiveBody, body));
    },

    async deleteDirective(bankId, id) {
      await removeDirective("deleteDirective", bankId, id);
    },

    async ensureFolder(bankId, { name, parentId }) {
      const tree = parse("ensureFolder", bankId, TreeBody, await call("ensureFolder", bankId, (signal) => sdk.getKnowledgeBaseTree({ client, signal, path: path(bankId) })));
      const found = findFolder(tree.roots, name, parentId);
      if (found) return found;
      const body = await call("ensureFolder", bankId, (signal) => sdk.createKnowledgeFolder({ client, signal, path: path(bankId), body: { name, parent_id: parentId } }));
      return parse("ensureFolder", bankId, FolderBody, body).id;
    },

    async createPage(bankId, input) {
      const body = await call("createPage", bankId, (signal) =>
        sdk.createKnowledgePage({
          client,
          signal,
          path: path(bankId),
          body: { name: input.name, source_query: input.sourceQuery, parent_id: input.parentId, tags: input.tags, max_tokens: input.maxTokens, trigger: triggerBody(input.trigger) },
        }),
      );
      const created = parse("createPage", bankId, CreatedPageBody, body);
      return { pageId: created.page_id, modelId: created.mental_model_id };
    },

    async findPage(bankId, { name, parentId }) {
      const tree = parse("findPage", bankId, TreeBody, await call("findPage", bankId, (signal) => sdk.getKnowledgeBaseTree({ client, signal, path: path(bankId) })));
      const found = findNode(tree.roots, "page", name, parentId);
      return found && found.mental_model_id ? { pageId: found.id, modelId: found.mental_model_id } : null;
    },

    async getPage(bankId, pageId) {
      const body = await call("getPage", bankId, (signal) => sdk.getKnowledgePage({ client, signal, path: { bank_id: bankId, page_id: pageId } }));
      const page = parse("getPage", bankId, PageBody, body);
      return { pageId: page.id, modelId: page.mental_model_id ?? null, name: page.name, tags: page.tags ?? [], body: page.body ?? null, lastRefreshedAt: isoOrNull(page.timestamp) };
    },

    async updatePage(bankId, pageId, update) {
      const body: Record<string, unknown> = {};
      if (update.name !== undefined) body.name = update.name;
      if (update.sourceQuery !== undefined) body.source_query = update.sourceQuery;
      if (update.tags !== undefined) body.tags = update.tags;
      if (update.trigger !== undefined) body.trigger = triggerBody(update.trigger);
      if (update.parentId !== undefined) body.parent_id = update.parentId;
      if (Object.keys(body).length === 0) return;
      await call("updatePage", bankId, (signal) => sdk.updateKnowledgeNode({ client, signal, path: { bank_id: bankId, node_id: pageId }, body }));
    },

    async searchPages(bankId, q, limit) {
      const body = await call("searchPages", bankId, (signal) => sdk.searchKnowledgeBase({ client, signal, path: path(bankId), query: { q, limit } }));
      return parse("searchPages", bankId, SearchBody, body).results.map((hit) => ({ pageId: hit.id, modelId: hit.mental_model_id ?? null, name: hit.name, snippet: hit.snippet, score: hit.score }));
    },
  };
}

/** The trigger as the API takes it. A field left out stays at Hindsight's default. */
function triggerBody(trigger: PageTrigger) {
  return {
    refresh_after_consolidation: trigger.refreshAfterConsolidation,
    ...(trigger.mode !== undefined ? { mode: trigger.mode } : {}),
    ...(trigger.factTypes !== undefined ? { fact_types: [...trigger.factTypes] } : {}),
  };
}

/** The id of the folder with this name and parent, searched through the whole tree. */
function findNode(nodes: readonly NodeShape[], kind: "folder" | "page", name: string, parentId: string | null): NodeShape | null {
  for (const node of nodes) {
    if (node.kind === kind && node.name === name && (node.parent_id ?? null) === parentId) return node;
    const inner = findNode(node.children ?? [], kind, name, parentId);
    if (inner) return inner;
  }
  return null;
}

function findFolder(nodes: readonly NodeShape[], name: string, parentId: string | null): string | null {
  return findNode(nodes, "folder", name, parentId)?.id ?? null;
}

const LabelGroupBody = z.object({
  key: z.string(),
  description: z.string().default(""),
  type: z.enum(["value", "multi-values"]),
  values: z.array(z.object({ value: z.string(), description: z.string().default("") })).default([]),
  optional: z.boolean().default(false),
  tag: z.boolean().default(false),
});
/** `entity_labels`, in order. A group of a type this client does not write is left out of the answer. */
function labelsOf(value: unknown): EntityLabelGroup[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    const parsed = LabelGroupBody.safeParse(raw);
    return parsed.success ? [parsed.data] : [];
  });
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

const toDirective = (d: z.infer<typeof DirectiveBody>): Directive => ({ id: d.id, name: d.name, content: d.content, priority: d.priority ?? 0, isActive: d.is_active ?? true, tags: d.tags ?? [] });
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
