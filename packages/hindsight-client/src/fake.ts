import type { Disposition } from "@hindsight-os/shared";
import type { BankStats, BankTemplate, Directive, EntityLabelGroup, EnsureBankInput, HindsightBanks, KnowledgePage, MemoryDefense, MentalModel, MentalModelInput, MentalModelVersion, ObservationStrategy, PageTrigger, RecallQuery, ReflectInput, ReflectResult, RetainItem } from "./banks";
import { HindsightError } from "./errors";

export interface FakeBank {
  reflectMission: string;
  disposition: Disposition;
  /** Part 5: null until updateBankConfig sets it. */
  retainMission: string | null;
  memoryDefense: MemoryDefense | null;
  /** `consolidation_strategies`, in order. */
  observationStrategies: ObservationStrategy[];
  /** One entry per document that addDocument made: its id and its tags. */
  documents: { id: string; tags: string[] }[];
  /** A count set by setMentalModels, added to the stored models by countMentalModels. */
  mentalModels: number;
  /** The models createMentalModel stored, by id. */
  models: Map<string, FakeMentalModel>;
  stats: BankStats;
  /** Every item retained into the bank, oldest first. A retain with a document id replaces the item that had it. */
  retained: RetainItem[];
  /** `entity_labels`, as updateBankConfig wrote them. The fake does not give labels to retained items. */
  entityLabels: EntityLabelGroup[];
  /** The folders ensureFolder made, by id. */
  folders: Map<string, { name: string; parentId: string | null }>;
  /** The pages createPage made, by page id. Each page also has a model in `models`, with the id `modelId`. */
  pages: Map<string, FakePage>;
  /** The directives upsertDirective made, by name. */
  directives: Map<string, Directive>;
  /** Task I1: the bank config fields importTemplate wrote. Null until an import sets one. */
  observationsMission: string | null;
  maxObservationsPerScope: number | null;
  consolidationDedupThreshold: number | null;
}

export interface FakePage {
  pageId: string;
  modelId: string;
  name: string;
  sourceQuery: string;
  parentId: string | null;
  tags: string[];
  maxTokens: number;
  trigger: PageTrigger;
}

export interface FakeMentalModel extends MentalModel {
  maxTokens: number;
  trigger: MentalModelInput["trigger"];
  /** Most recent first, like Hindsight's history endpoint. */
  history: MentalModelVersion[];
  /** How many times refreshMentalModel ran on this model. */
  refreshes: number;
}

export type FakeCallInput = ReflectInput | Omit<Directive, "id"> | { name: string } | BankTemplate;

export interface FakeCall {
  operation: keyof HindsightBanks;
  bankId: string;
  /** The input of a reflect call, the directive an upsert or a write sent, or the name or id a delete got. */
  input?: FakeCallInput;
}

export interface FakeHindsight extends HindsightBanks {
  readonly banks: Map<string, FakeBank>;
  readonly calls: FakeCall[];
  /** While set, every operation throws HindsightError as if Hindsight were down; `null` restores it. */
  setUnreachable(reason: string | null): void;
  /** Forget every bank and recorded call and clear the unreachable flag. Call between tests. */
  reset(): void;
  /** Test helper: a document with these tags exists in the bank (creating the bank if needed). Returns its id. */
  addDocument(bankId: string, tags: readonly string[]): string;
  setMentalModels(bankId: string, count: number): void;
  /** Test helper: writes a model's content as a refresh would, saving the earlier content in its history. */
  setMentalModelContent(bankId: string, id: string, content: string): void;
  /**
   * Test helper: getMentalModel waits this many milliseconds before it answers; `null` answers at once. A call
   * with a shorter `timeoutMs` throws HindsightError after `timeoutMs`, as the real client does.
   */
  setMentalModelDelay(ms: number | null): void;
  /** Test helper: reflect on this bank returns `result` for the first answer whose `match` accepts the query. Answers set earlier come first. */
  setReflectAnswer(bankId: string, match: (query: string) => boolean, result: ReflectResult): void;
  /** Test helper: the next reflect on this bank throws `error`. Later calls work again. */
  setReflectError(bankId: string, error: Error): void;
  /** Test helper: what retain() stored in the bank, oldest first (a copy). */
  retained(bankId: string): RetainItem[];
}

const emptyStats = (): BankStats => ({
  totalNodes: 0,
  totalDocuments: 0,
  totalObservations: 0,
  lastMemoryWriteAt: null,
  lastConsolidatedAt: null,
  pendingOperations: 0,
  failedOperations: 0,
});

/**
 * In-memory stand-in for Hindsight bank provisioning and counts. Like the real client, reads and
 * counts against an unknown bank throw HindsightError with status 404.
 */
export function createFakeHindsight(): FakeHindsight {
  const banks = new Map<string, FakeBank>();
  const calls: FakeCall[] = [];
  let unreachable: string | null = null;
  let modelDelayMs: number | null = null;
  const reflectAnswers = new Map<string, { match: (query: string) => boolean; result: ReflectResult }[]>();
  const reflectErrors = new Map<string, Error>();

  const touch = (operation: keyof HindsightBanks, bankId: string, input?: FakeCallInput) => {
    calls.push({ operation, bankId, ...(input ? { input: structuredClone(input) } : {}) });
    if (unreachable !== null) {
      throw new HindsightError({ operation, bankId, message: `Hindsight unreachable: ${unreachable}` });
    }
  };
  /** touch(), then the bank, or the 404 HindsightError Hindsight's `_require_bank_exists` raises for an unknown one. */
  const existing = (operation: keyof HindsightBanks, bankId: string, input?: FakeCallInput): FakeBank => {
    touch(operation, bankId, input);
    const bank = banks.get(bankId);
    if (!bank) throw new HindsightError({ operation, bankId, status: 404, message: `Hindsight ${operation} failed with HTTP 404: bank ${bankId} not found` });
    return bank;
  };
  const bankOrNew = (bankId: string): FakeBank =>
    banks.get(bankId) ?? {
      reflectMission: "",
      disposition: { skepticism: 3, literalism: 3, empathy: 3 },
      retainMission: null,
      memoryDefense: null,
      observationStrategies: [],
      documents: [],
      mentalModels: 0,
      models: new Map(),
      stats: emptyStats(),
      retained: [],
      entityLabels: [],
      folders: new Map(),
      pages: new Map(),
      directives: new Map(),
      observationsMission: null,
      maxObservationsPerScope: null,
      consolidationDedupThreshold: null,
    };

  let nextOperation = 1;
  let nextDocument = 1;
  let nextNode = 1;
  let nextDirective = 1;
  /** existing(), then the page, or the 404 HindsightError Hindsight raises for an unknown page. */
  const existingPage = (operation: keyof HindsightBanks, bankId: string, pageId: string): FakePage => {
    const page = existing(operation, bankId).pages.get(pageId);
    if (!page) throw new HindsightError({ operation, bankId, status: 404, message: `Hindsight ${operation} failed with HTTP 404: page ${pageId} not found` });
    return page;
  };
  /** The body of a page: the joined text of the retained items that carry every tag of the page. Null when none does. */
  const bodyOf = (bank: FakeBank, page: FakePage): string | null => {
    const read = bank.retained.filter((item) => page.tags.every((tag) => item.tags.includes(tag))).map((item) => item.content);
    return read.length > 0 ? read.join("\n") : null;
  };
  const pageView = (bank: FakeBank, page: FakePage): KnowledgePage => ({
    pageId: page.pageId,
    modelId: page.modelId,
    name: page.name,
    tags: [...page.tags],
    body: bodyOf(bank, page),
    lastRefreshedAt: bank.models.get(page.modelId)?.lastRefreshedAt ?? null,
  });
  /** Every document in the bank: the ones addDocument made, then each retained item with a document id. */
  const documentsOf = (bank: FakeBank): { id: string; tags: string[] }[] => [
    ...bank.documents,
    ...bank.retained.flatMap((item) => (item.documentId === null ? [] : [{ id: item.documentId, tags: item.tags }])),
  ];
  const operationId = () => `fake-op-${nextOperation++}`;
  /** existing(), then the model, or the 404 HindsightError Hindsight raises for an unknown model. */
  const existingModel = (operation: keyof HindsightBanks, bankId: string, id: string): FakeMentalModel => {
    const model = existing(operation, bankId).models.get(id);
    if (!model) throw new HindsightError({ operation, bankId, status: 404, message: `Hindsight ${operation} failed with HTTP 404: mental model ${id} not found` });
    return model;
  };
  /** A copy without the fake's bookkeeping, as the real client returns it. */
  const view = (model: FakeMentalModel): MentalModel => ({
    id: model.id,
    name: model.name,
    sourceQuery: model.sourceQuery,
    tags: [...model.tags],
    content: model.content,
    lastRefreshedAt: model.lastRefreshedAt,
  });
  /** Saves the content before the change, most recent first, and stamps the refresh time. */
  const change = (model: FakeMentalModel, content: string | null) => {
    const now = new Date().toISOString();
    model.history.unshift({ previousContent: model.content, changedAt: now });
    model.content = content;
    model.lastRefreshedAt = now;
  };

  return {
    banks,
    calls,
    setUnreachable(reason) {
      unreachable = reason;
    },
    setReflectAnswer(bankId, match, result) {
      reflectAnswers.set(bankId, [...(reflectAnswers.get(bankId) ?? []), { match, result }]);
    },
    setReflectError(bankId, error) {
      reflectErrors.set(bankId, error);
    },
    setMentalModelDelay(ms) {
      modelDelayMs = ms;
    },
    reset() {
      banks.clear();
      calls.length = 0;
      unreachable = null;
      modelDelayMs = null;
      reflectAnswers.clear();
      reflectErrors.clear();
      nextOperation = 1;
      nextDocument = 1;
      nextNode = 1;
      nextDirective = 1;
    },
    addDocument(bankId, tags) {
      const bank = bankOrNew(bankId);
      const id = `fake-document-${nextDocument++}`;
      bank.documents.push({ id, tags: [...tags] });
      bank.stats.totalDocuments = documentsOf(bank).length;
      banks.set(bankId, bank);
      return id;
    },
    setMentalModels(bankId, count) {
      const bank = bankOrNew(bankId);
      bank.mentalModels = count;
      banks.set(bankId, bank);
    },
    setMentalModelContent(bankId, id, content) {
      const model = banks.get(bankId)?.models.get(id);
      if (!model) throw new Error(`fake: no mental model ${id} in ${bankId}`);
      change(model, content);
    },
    retained(bankId) {
      return [...(banks.get(bankId)?.retained ?? [])];
    },
    async ensureBank(input: EnsureBankInput) {
      touch("ensureBank", input.bankId);
      const bank = bankOrNew(input.bankId);
      bank.reflectMission = input.reflectMission;
      bank.disposition = { ...input.disposition };
      banks.set(input.bankId, bank);
    },
    async getBankConfig(bankId) {
      const bank = existing("getBankConfig", bankId);
      return {
        reflectMission: bank.reflectMission,
        disposition: { ...bank.disposition },
        retainMission: bank.retainMission,
        memoryDefense: bank.memoryDefense ? { enabled: bank.memoryDefense.enabled, rules: bank.memoryDefense.rules.map((rule) => ({ ...rule })) } : null,
        observationStrategies: bank.observationStrategies.map((strategy) => ({ scopes: strategy.scopes.map((tags) => [...tags]), mission: strategy.mission })),
        entityLabels: copyLabels(bank.entityLabels),
      };
    },
    async updateBankConfig(bankId, updates) {
      const bank = existing("updateBankConfig", bankId);
      if (updates.retainMission !== undefined) bank.retainMission = updates.retainMission;
      if (updates.memoryDefense !== undefined) bank.memoryDefense = { enabled: updates.memoryDefense.enabled, rules: updates.memoryDefense.rules.map((rule) => ({ ...rule })) };
      if (updates.entityLabels !== undefined) bank.entityLabels = copyLabels(updates.entityLabels);
    },
    async setObservationStrategy(bankId, { tags, mission }) {
      const bank = existing("setObservationStrategy", bankId);
      const want = [...new Set(tags)].sort().join("\u0000");
      const at = bank.observationStrategies.findIndex((strategy) => strategy.scopes.length === 1 && [...new Set(strategy.scopes[0])].sort().join("\u0000") === want);
      const entry = { scopes: [[...tags]], mission };
      if (at >= 0) bank.observationStrategies[at] = entry;
      else bank.observationStrategies.push(entry);
    },
    async deleteBank(bankId) {
      touch("deleteBank", bankId);
      banks.delete(bankId);
    },
    async getBankStats(bankId) {
      return { ...existing("getBankStats", bankId).stats };
    },
    async countMentalModels(bankId) {
      const bank = existing("countMentalModels", bankId);
      return bank.mentalModels + bank.models.size;
    },
    async countDocuments(bankId, tags) {
      return documentsOf(existing("countDocuments", bankId)).filter((doc) => tags.every((tag) => doc.tags.includes(tag))).length;
    },
    async listDocumentIds(bankId, tags) {
      return documentsOf(existing("listDocumentIds", bankId))
        .filter((doc) => tags.every((tag) => doc.tags.includes(tag)))
        .map((doc) => doc.id);
    },
    /** Like the real client, an unknown bank or document counts as done. */
    async deleteDocument(bankId, documentId) {
      touch("deleteDocument", bankId);
      const bank = banks.get(bankId);
      if (!bank) return;
      bank.documents = bank.documents.filter((doc) => doc.id !== documentId);
      bank.retained = bank.retained.filter((item) => item.documentId !== documentId);
      bank.stats.totalDocuments = documentsOf(bank).length;
    },
    async retain(bankId, items) {
      touch("retain", bankId);
      const bank = bankOrNew(bankId);
      // Like Hindsight's default update mode: an item with a document id replaces the document that has that id.
      const replaced = new Set(items.map((item) => item.documentId).filter((id): id is string => id !== null));
      bank.retained = bank.retained.filter((item) => item.documentId === null || !replaced.has(item.documentId));
      bank.retained.push(...items.map((item) => ({ ...item, tags: [...item.tags], scopes: item.scopes.map((s) => [...s]), ...(item.entities ? { entities: [...item.entities] } : {}) })));
      bank.stats.totalDocuments = documentsOf(bank).length;
      bank.stats.lastMemoryWriteAt = new Date().toISOString();
      banks.set(bankId, bank);
    },
    async createMentalModel(bankId, input) {
      const bank = existing("createMentalModel", bankId);
      const id = input.id ?? `fake-model-${bank.models.size + 1}`;
      bank.models.set(id, {
        id,
        name: input.name,
        sourceQuery: input.sourceQuery,
        tags: [...input.tags],
        content: null,
        lastRefreshedAt: null,
        maxTokens: input.maxTokens,
        trigger: { ...input.trigger },
        history: [],
        refreshes: 0,
      });
      return { id, operationId: operationId() };
    },
    async getMentalModel(bankId, id, options = {}) {
      if (modelDelayMs !== null) {
        const timeoutMs = options.timeoutMs;
        if (timeoutMs !== undefined && timeoutMs < modelDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, timeoutMs));
          calls.push({ operation: "getMentalModel", bankId });
          throw new HindsightError({ operation: "getMentalModel", bankId, message: `Hindsight getMentalModel timed out after ${timeoutMs} ms` });
        }
        await new Promise((resolve) => setTimeout(resolve, modelDelayMs ?? 0));
      }
      return view(existingModel("getMentalModel", bankId, id));
    },
    async listMentalModels(bankId, options = {}) {
      const tags = options.tags ?? [];
      return [...existing("listMentalModels", bankId).models.values()].filter((m) => tags.every((t) => m.tags.includes(t))).map(view);
    },
    /** A refresh keeps the content (the fake has no reflect), saves it in the history and stamps the time. */
    async refreshMentalModel(bankId, id) {
      const model = existingModel("refreshMentalModel", bankId, id);
      model.refreshes += 1;
      change(model, model.content);
      return { operationId: operationId() };
    },
    async getMentalModelHistory(bankId, id) {
      return existingModel("getMentalModelHistory", bankId, id).history.map((entry) => ({ ...entry }));
    },
    async deleteMentalModel(bankId, id) {
      existingModel("deleteMentalModel", bankId, id);
      banks.get(bankId)?.models.delete(id);
    },
    /**
     * Substring recall: an item matches when its tags match every group, as Hindsight ANDs the groups, and it shares
     * a word with the query; newest first. A strict match leaves out an item with no tags.
     */
    async recall(bankId, query) {
      const bank = existing("recall", bankId);
      const words = query.query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
      const matches = (item: RetainItem, group: RecallQuery["tagGroups"][number]) => {
        if (item.tags.length === 0) return group.match === "any" || group.match === "all";
        return group.match === "all" || group.match === "all_strict" ? group.tags.every((t) => item.tags.includes(t)) : group.tags.some((t) => item.tags.includes(t));
      };
      const inScope = (item: RetainItem) => query.tagGroups.every((group) => matches(item, group));
      const relevant = (item: RetainItem) => words.length === 0 || words.some((w) => item.content.toLowerCase().includes(w));
      return bank.retained
        .filter((item) => inScope(item) && relevant(item))
        .reverse()
        .map((item, index) => ({ id: `fake-${index}`, text: item.content, type: "world", tags: [...item.tags], occurredAt: item.timestamp ?? null, mentionedAt: null }));
    },
    async reflect(bankId, input) {
      existing("reflect", bankId, input);
      const error = reflectErrors.get(bankId);
      if (error) {
        reflectErrors.delete(bankId);
        throw error;
      }
      const found = reflectAnswers.get(bankId)?.find((answer) => answer.match(input.query));
      const result = found?.result ?? { text: "", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } };
      return structuredClone(result);
    },
    async listDirectives(bankId) {
      return [...existing("listDirectives", bankId).directives.values()].map((d) => structuredClone(d));
    },
    /** Like Hindsight: it makes a missing bank, updates a model by id and a directive by name, and creates the rest. An updated model is refreshed. */
    async importTemplate(bankId, template) {
      touch("importTemplate", bankId, template);
      const bank = bankOrNew(bankId);
      banks.set(bankId, bank);
      if (template.bank?.observationsMission !== undefined) bank.observationsMission = template.bank.observationsMission;
      if (template.bank?.maxObservationsPerScope !== undefined) bank.maxObservationsPerScope = template.bank.maxObservationsPerScope;
      if (template.bank?.consolidationDedupThreshold !== undefined) bank.consolidationDedupThreshold = template.bank.consolidationDedupThreshold;
      const result = { mentalModelsCreated: [] as string[], mentalModelsUpdated: [] as string[], directivesCreated: [] as string[], directivesUpdated: [] as string[] };
      for (const input of template.mentalModels ?? []) {
        const held = bank.models.get(input.id);
        if (held) {
          Object.assign(held, { name: input.name, sourceQuery: input.sourceQuery, tags: [...input.tags], maxTokens: input.maxTokens, trigger: { ...input.trigger } });
          held.refreshes += 1;
          change(held, held.content);
          result.mentalModelsUpdated.push(input.id);
        } else {
          bank.models.set(input.id, { id: input.id, name: input.name, sourceQuery: input.sourceQuery, tags: [...input.tags], content: null, lastRefreshedAt: null, maxTokens: input.maxTokens, trigger: { ...input.trigger }, history: [], refreshes: 0 });
          result.mentalModelsCreated.push(input.id);
        }
      }
      for (const directive of template.directives ?? []) {
        const id = bank.directives.get(directive.name)?.id;
        bank.directives.set(directive.name, { ...structuredClone(directive), id: id ?? `fake-directive-${nextDirective++}` });
        (id ? result.directivesUpdated : result.directivesCreated).push(directive.name);
      }
      return result;
    },
    async upsertDirective(bankId, directive) {
      const bank = existing("upsertDirective", bankId, directive);
      // The real client lists every directive of the bank first. The fake records that list too.
      touch("listDirectives", bankId);
      const made: Directive = { ...structuredClone(directive), id: bank.directives.get(directive.name)?.id ?? `fake-directive-${nextDirective++}` };
      bank.directives.set(directive.name, made);
      return structuredClone(made);
    },
    async deleteDirectiveByName(bankId, name) {
      const bank = existing("deleteDirectiveByName", bankId, { name });
      touch("listDirectives", bankId);
      bank.directives.delete(name);
    },
    async writeDirective(bankId, directive, id) {
      const bank = existing("writeDirective", bankId, directive);
      if (id !== null) {
        const found = [...bank.directives.entries()].find(([, d]) => d.id === id);
        if (!found) throw new HindsightError({ operation: "writeDirective", bankId, status: 404, message: `Hindsight writeDirective failed with HTTP 404: directive ${id} not found` });
        bank.directives.delete(found[0]);
      }
      const made: Directive = { ...structuredClone(directive), id: id ?? `fake-directive-${nextDirective++}` };
      bank.directives.set(directive.name, made);
      return structuredClone(made);
    },
    async deleteDirective(bankId, id) {
      const bank = existing("deleteDirective", bankId, { name: id });
      for (const [name, d] of bank.directives) if (d.id === id) bank.directives.delete(name);
    },
    async ensureFolder(bankId, { name, parentId }) {
      const bank = existing("ensureFolder", bankId);
      for (const [id, folder] of bank.folders) if (folder.name === name && folder.parentId === parentId) return id;
      const id = `fake-folder-${nextNode++}`;
      bank.folders.set(id, { name, parentId });
      return id;
    },
    async createPage(bankId, input) {
      const bank = existing("createPage", bankId);
      if ([...bank.pages.values()].some((page) => page.name === input.name && page.parentId === input.parentId)) {
        throw new HindsightError({ operation: "createPage", bankId, status: 409, message: `Hindsight createPage failed with HTTP 409: a page named ${input.name} is in the folder` });
      }
      const pageId = `fake-page-${nextNode++}`;
      const modelId = `fake-page-model-${pageId}`;
      bank.pages.set(pageId, { pageId, modelId, name: input.name, sourceQuery: input.sourceQuery, parentId: input.parentId, tags: [...input.tags], maxTokens: input.maxTokens, trigger: copyTrigger(input.trigger) });
      // Like Hindsight, a page is a mental model too, so refreshMentalModel and getMentalModel reach it.
      bank.models.set(modelId, { id: modelId, name: input.name, sourceQuery: input.sourceQuery, tags: [...input.tags], content: null, lastRefreshedAt: null, maxTokens: input.maxTokens, trigger: { refreshAfterConsolidation: input.trigger.refreshAfterConsolidation }, history: [], refreshes: 0 });
      return { pageId, modelId };
    },
    async findPage(bankId, { name, parentId }) {
      const bank = existing("findPage", bankId);
      const page = [...bank.pages.values()].find((p) => p.name === name && p.parentId === parentId);
      return page ? { pageId: page.pageId, modelId: page.modelId } : null;
    },
    async getPage(bankId, pageId) {
      const page = existingPage("getPage", bankId, pageId);
      return pageView(banks.get(bankId)!, page);
    },
    async updatePage(bankId, pageId, update) {
      const page = existingPage("updatePage", bankId, pageId);
      const model = banks.get(bankId)!.models.get(page.modelId);
      if (update.name !== undefined) page.name = update.name;
      if (update.sourceQuery !== undefined) page.sourceQuery = update.sourceQuery;
      if (update.tags !== undefined) page.tags = [...update.tags];
      if (update.trigger !== undefined) page.trigger = copyTrigger(update.trigger);
      if (update.parentId !== undefined) page.parentId = update.parentId;
      if (model) Object.assign(model, { name: page.name, sourceQuery: page.sourceQuery, tags: [...page.tags], trigger: { refreshAfterConsolidation: page.trigger.refreshAfterConsolidation } });
    },
    /** A page matches when its name or body shares a word with the query. The score is the count of shared words. */
    async searchPages(bankId, q, limit) {
      const bank = existing("searchPages", bankId);
      const words = q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
      return [...bank.pages.values()]
        .map((page) => {
          const text = `${page.name}\n${bodyOf(bank, page) ?? ""}`.toLowerCase();
          return { page, score: words.filter((w) => text.includes(w)).length };
        })
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(({ page, score }) => ({ pageId: page.pageId, modelId: page.modelId, name: page.name, snippet: (bodyOf(bank, page) ?? page.name).slice(0, 200), score }));
    },
  };
}

const copyLabels = (groups: readonly EntityLabelGroup[]): EntityLabelGroup[] => groups.map((group) => ({ ...group, values: group.values.map((v) => ({ ...v })) }));
const copyTrigger = (trigger: PageTrigger): PageTrigger => ({ ...trigger, ...(trigger.factTypes ? { factTypes: [...trigger.factTypes] } : {}) });
