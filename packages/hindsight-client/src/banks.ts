import type { Disposition } from "@hindsight-os/shared";

export interface EnsureBankInput {
  bankId: string;
  /** Becomes the bank's `reflect_mission` (spec §7). */
  reflectMission: string;
  /** Becomes `disposition_skepticism`, `disposition_literalism`, `disposition_empathy`. */
  disposition: Disposition;
}

/** `GET /v1/default/banks/{bankId}/stats`, camel-cased. */
export interface BankStats {
  totalNodes: number;
  totalDocuments: number;
  totalObservations: number;
  lastMemoryWriteAt: string | null;
  lastConsolidatedAt: string | null;
  pendingOperations: number;
  failedOperations: number;
}

/**
 * `GET /v1/default/banks/{bankId}/config`, the fields Hindsight-OS writes, read from the resolved `config`
 * object. A trait that was never set resolves to null.
 */
export interface BankConfig {
  reflectMission: string | null;
  disposition: { skepticism: number | null; literalism: number | null; empathy: number | null };
  /** Part 5: what retain keeps and what it never keeps. Null when never set. */
  retainMission: string | null;
  /** Part 5: `memory_defense`. Null when never set. */
  memoryDefense: MemoryDefense | null;
  /** Part 5: `consolidation_strategies`, in order. Empty when never set. */
  observationStrategies: ObservationStrategy[];
  /** PRD 4.15.2: `entity_labels`, in order. Empty when never set. */
  entityLabels: EntityLabelGroup[];
}

/**
 * One `entity_labels` group. Hindsight reads each retained fact and gives it the values that fit. A group with
 * `tag: true` also copies each value it gives into the fact's tags, as `<key>:<value>`.
 */
export interface EntityLabelGroup {
  key: string;
  description: string;
  /** `value` gives one value at most. `multi-values` gives any number. */
  type: "value" | "multi-values";
  values: { value: string; description: string }[];
  /** True: a fact that fits no value gets no label. */
  optional: boolean;
  tag: boolean;
}

/** `memory_defense`: Hindsight's screen of retained content. `sensitive_data` with `redact` scrubs secrets. */
export interface MemoryDefense {
  enabled: boolean;
  rules: { on: string; action: "allow" | "redact" | "block" }[];
}

/**
 * One `consolidation_strategies` entry, the fields Hindsight-OS reads. A scope is claimed when it carries every
 * tag of one rule. `mission` is the strategy's `observations_mission`.
 */
export interface ObservationStrategy {
  scopes: string[][];
  mission: string | null;
}

/** What updateBankConfig may change. A field left out stays as it is in the bank. */
export interface BankConfigUpdate {
  retainMission?: string | undefined;
  memoryDefense?: MemoryDefense | undefined;
  /** Replaces the whole list of label groups. */
  entityLabels?: EntityLabelGroup[] | undefined;
}

/** When Hindsight writes a page again, and from which facts. */
export interface PageTrigger {
  refreshAfterConsolidation: boolean;
  /** `delta` changes only what the new facts change. Hindsight falls back to `full` for a page with no body. */
  mode?: "full" | "delta" | undefined;
  /** The kinds of memory the page reads. A page with no value reads every kind. */
  factTypes?: ("world" | "experience" | "observation")[] | undefined;
}
/** What createPage sends (`POST /knowledge-base/pages`), camel-cased. */
export interface PageInput {
  /** Unique in its folder: Hindsight refuses a second page with one name in a folder with 409. */
  name: string;
  sourceQuery: string;
  /** The folder of the page. Null puts it at the top of the tree. */
  parentId: string | null;
  /** The page reads only the memories that carry every one of these tags. */
  tags: string[];
  maxTokens: number;
  trigger: PageTrigger;
}
/** What updatePage may change. A field left out stays as it is. */
export interface PageUpdate {
  name?: string | undefined;
  sourceQuery?: string | undefined;
  tags?: string[] | undefined;
  /** Replaces the whole trigger. */
  trigger?: PageTrigger | undefined;
  /** Moves the page to this folder. */
  parentId?: string | undefined;
}
/** A stored knowledge page, the fields Hindsight-OS reads. */
export interface KnowledgePage {
  pageId: string;
  /** The page's mental model. Null when Hindsight does not send it. */
  modelId: string | null;
  name: string;
  tags: string[];
  /** Null until the first refresh writes it. */
  body: string | null;
  /** UTC ISO time of the last refresh. Before the first refresh it is null or the creation time, so a null body says that no refresh ran. */
  lastRefreshedAt: string | null;
}
/** One hit of searchPages. */
export interface PageHit {
  pageId: string;
  modelId: string | null;
  name: string;
  snippet: string;
  score: number;
}

export interface RetainItem {
  content: string;
  tags: string[];
  /** Explicit list-of-tag-lists (spec §7a): never per_tag. */
  scopes: string[][];
  context?: string | undefined;
  /** Spec §7a document ids such as goal/<slug>/task/<identifier>/<key>; null lets Hindsight allocate. */
  documentId: string | null;
  timestamp?: string | undefined;
  /** Entity labels such as `competitor:mem0`, kept as written (`resolve_entities: false`). */
  entities?: string[] | undefined;
  /** Key-value pairs Hindsight stores with the fact, such as `authority` and `speaker`. */
  metadata?: Record<string, string> | undefined;
}
/** What createMentalModel sends (`POST /mental-models`), camel-cased. */
export interface MentalModelInput {
  /** Lowercase letters, digits and hyphens. Hindsight allocates one when it is absent. */
  id?: string | undefined;
  name: string;
  sourceQuery: string;
  /** The model reads only the memories that carry these tags. */
  tags: string[];
  maxTokens: number;
  trigger: { refreshAfterConsolidation: boolean };
}
/** A stored mental model (`MentalModelResponse`), the fields Hindsight-OS reads. */
export interface MentalModel {
  id: string;
  name: string;
  sourceQuery: string | null;
  tags: string[];
  /** Null until the first refresh writes it. */
  content: string | null;
  /** UTC ISO time of the last refresh that finished. Before the first refresh it is null or the creation time, so a null content says that no refresh ran. */
  lastRefreshedAt: string | null;
}
/** One entry of a model's history: the content before a change, and when the change happened. */
export interface MentalModelVersion {
  previousContent: string | null;
  changedAt: string;
}
/** One tag filter. Hindsight ANDs the groups of a query. */
export interface TagGroup {
  tags: string[];
  match: "any_strict" | "all_strict" | "any" | "all";
}
export interface RecallQuery {
  query: string;
  tagGroups: TagGroup[];
  maxTokens: number;
}
export interface ReflectInput {
  /** All the context goes here. Hindsight deprecated the `context` field. */
  query: string;
  tagGroups?: TagGroup[] | undefined;
  budget?: "low" | "mid" | "high" | undefined;
  maxTokens?: number | undefined;
  /** A JSON Schema. When set, the result carries `structured`. */
  responseSchema?: Record<string, unknown> | undefined;
  /** Replaces the default deadline of 30,000 ms for this call. */
  timeoutMs?: number | undefined;
}
export interface ReflectResult {
  text: string;
  /** The answer parsed by `responseSchema`, or null when Hindsight sends none. */
  structured: unknown | null;
  basedOn: { memoryIds: string[]; mentalModelIds: string[]; directiveIds: string[] };
}
/** A Hindsight directive. Hindsight applies an untagged one to every reflect, and a tagged one when the reflect tags match. */
export interface Directive {
  id: string;
  name: string;
  content: string;
  priority: number;
  isActive: boolean;
  tags: string[];
}
/**
 * Task I1: what `POST /import` sends, camel-cased. Hindsight matches a mental model by id and a directive by name.
 * It updates a match and creates the rest, so a second import makes no copy. It refreshes each model it updates.
 */
export interface BankTemplate {
  /** Bank config fields. A field left out stays as it is in the bank. */
  bank?: {
    observationsMission?: string | undefined;
    maxObservationsPerScope?: number | undefined;
    /** Only for a Hindsight that has Plan Part H, Task H4. */
    consolidationDedupThreshold?: number | undefined;
  } | undefined;
  /** Each one needs an `id`. */
  mentalModels?: (MentalModelInput & { id: string })[] | undefined;
  directives?: Omit<Directive, "id">[] | undefined;
}
/** What `POST /import` answers, camel-cased. */
export interface BankTemplateResult {
  mentalModelsCreated: string[];
  mentalModelsUpdated: string[];
  directivesCreated: string[];
  directivesUpdated: string[];
}
export interface RecallHit {
  id: string;
  text: string;
  type: string | null;
  /** The tags of the memory. Empty when Hindsight sends none. */
  tags: string[];
  /** When the fact was true (`occurred_start`), or null. */
  occurredAt: string | null;
  /** When Hindsight was told the fact (`mentioned_at`), or null. */
  mentionedAt: string | null;
}

/**
 * The provisioning and counting surface the server uses (spec §7). Implementations throw
 * `HindsightError { operation, bankId }` for transport and HTTP failures, which the server
 * maps to 502 `hindsight_unavailable`. `createRealHindsight()` implements it over the sibling
 * checkout's client; `createFakeHindsight()` is the in-memory stand-in for tests and
 * `HOS_HINDSIGHT_MODE=fake`.
 */
export interface HindsightBanks {
  /** createBank (PUT, create-or-update) then updateBankConfig; idempotent, so no existence probe. */
  ensureBank(input: EnsureBankInput): Promise<void>;
  /** Reads the mission and traits back; throws HindsightError with status 404 when the bank does not exist. Used by tests to verify a resync. */
  getBankConfig(bankId: string): Promise<BankConfig>;
  /** `PATCH /config` with only the fields given. The rest of the bank's config stays as it is. */
  updateBankConfig(bankId: string, updates: BankConfigUpdate): Promise<void>;
  /**
   * Sets the observations mission for the scopes that carry `tags`, as one `consolidation_strategies` entry.
   *
   * It reads the strategies, replaces only the entry whose one rule has exactly these tags, or adds one at the
   * end, and writes the list back. Every other entry stays as Hindsight returned it. Not safe against a
   * concurrent writer of the same bank.
   */
  setObservationStrategy(bankId: string, strategy: { tags: string[]; mission: string }): Promise<void>;
  /** Resolves when the bank is absent; a real implementation must treat Hindsight's 404 as success. */
  deleteBank(bankId: string): Promise<void>;
  /** Throws HindsightError with status 404 for an unknown bank (Hindsight's `_require_bank_exists`). */
  getBankStats(bankId: string): Promise<BankStats>;
  /** listMentalModels with limit 1, reading `total`; throws HindsightError with status 404 for an unknown bank. */
  countMentalModels(bankId: string): Promise<number>;
  /** Documents carrying every tag in `tags` (`tags_match: "all_strict"`, limit 1, reading `total`); throws HindsightError with status 404 for an unknown bank. */
  countDocuments(bankId: string, tags: readonly string[]): Promise<number>;
  /**
   * The id of every document that carries every tag in `tags` (`tags_match: "all_strict"`). It reads page after page
   * until a page is short. Throws HindsightError with status 404 for an unknown bank.
   */
  listDocumentIds(bankId: string, tags: readonly string[]): Promise<string[]>;
  /**
   * Deletes one document, with every memory unit Hindsight extracted from it. A 404 counts as done, so a second
   * delete of the same document is safe.
   */
  deleteDocument(bankId: string, documentId: string): Promise<void>;
  /**
   * `POST /memories` with `async: false` unless `options.async`; every item carries the OS-stamped tags and scopes.
   * An item with a document id replaces the document that has that id (`update_mode: "replace"`).
   */
  retain(bankId: string, items: RetainItem[], options?: { async?: boolean }): Promise<void>;
  /** `POST /mental-models`; resolves when Hindsight accepts the model. The first content arrives with the refresh it queues. */
  createMentalModel(bankId: string, input: MentalModelInput): Promise<{ id: string; operationId: string }>;
  /**
   * Throws HindsightError with status 404 for an unknown bank or model. `options.timeoutMs` replaces the client's
   * request timeout for this call. A call that runs longer throws HindsightError with no status.
   */
  getMentalModel(bankId: string, id: string, options?: { timeoutMs?: number }): Promise<MentalModel>;
  /** Models that carry every tag in `options.tags` (`tags_match: "all"`), or every model. */
  listMentalModels(bankId: string, options?: { tags?: readonly string[] }): Promise<MentalModel[]>;
  /** Queues a refresh; throws HindsightError with status 404 for an unknown model. */
  refreshMentalModel(bankId: string, id: string): Promise<{ operationId: string }>;
  /** Most recent first; throws HindsightError with status 404 for an unknown model. */
  getMentalModelHistory(bankId: string, id: string): Promise<MentalModelVersion[]>;
  /** Throws HindsightError with status 404 for an unknown model. */
  deleteMentalModel(bankId: string, id: string): Promise<void>;
  /** `POST /memories/recall` with `tag_groups` (Hindsight ANDs the groups), `max_tokens`, `budget: "mid"`. */
  recall(bankId: string, query: RecallQuery): Promise<RecallHit[]>;
  /**
   * `POST /reflect` with `include: { facts: {} }`. Throws HindsightError for any failure, and when Hindsight
   * answers with `structured_output_error`.
   */
  reflect(bankId: string, input: ReflectInput): Promise<ReflectResult>;
  /** Task I1: `POST /v1/default/banks/{bankId}/import`. Hindsight makes the bank when it is missing. */
  importTemplate(bankId: string, template: BankTemplate): Promise<BankTemplateResult>;
  /** `GET /directives`, every page. */
  listDirectives(bankId: string): Promise<Directive[]>;
  /** Lists first, then `PATCH /directives/{id}` for the directive with this name, or `POST /directives` when none has it. */
  upsertDirective(bankId: string, directive: Omit<Directive, "id">): Promise<Directive>;
  /** Lists first, then `DELETE /directives/{id}`. It does nothing when no directive has this name. */
  deleteDirectiveByName(bankId: string, name: string): Promise<void>;
  /** `PATCH /directives/{id}` when `id` is set, else `POST /directives`. It does not list, so the caller lists once first. */
  writeDirective(bankId: string, directive: Omit<Directive, "id">, id: string | null): Promise<Directive>;
  /** `DELETE /directives/{id}`. It does not list. A directive that is gone already is no error. */
  deleteDirective(bankId: string, id: string): Promise<void>;
  /**
   * The id of the folder with this name under `parentId` (null: the top of the tree). It reads the tree first and
   * makes the folder only when it is missing, because Hindsight makes a second folder with a name already used.
   */
  ensureFolder(bankId: string, folder: { name: string; parentId: string | null }): Promise<string>;
  /** `POST /knowledge-base/pages`. Throws HindsightError with status 409 for a name already used in the folder. */
  createPage(bankId: string, input: PageInput): Promise<{ pageId: string; modelId: string }>;
  /** The page with this name in the folder `parentId` (null: the top of the tree), read from the tree. Null when none. */
  findPage(bankId: string, page: { name: string; parentId: string | null }): Promise<{ pageId: string; modelId: string } | null>;
  /** Throws HindsightError with status 404 for an unknown page. */
  getPage(bankId: string, pageId: string): Promise<KnowledgePage>;
  /** `PATCH /knowledge-base/nodes/{pageId}` with only the fields given. Throws HindsightError with status 404 for an unknown page. */
  updatePage(bankId: string, pageId: string, update: PageUpdate): Promise<void>;
  /** `GET /knowledge-base/search`: the best pages for `q`, at most `limit`. */
  searchPages(bankId: string, q: string, limit: number): Promise<PageHit[]>;
}
