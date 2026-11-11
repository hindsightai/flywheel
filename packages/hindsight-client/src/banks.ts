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
  /** UTC ISO time of the last refresh that finished, or null. */
  lastRefreshedAt: string | null;
}
/** One entry of a model's history: the content before a change, and when the change happened. */
export interface MentalModelVersion {
  previousContent: string | null;
  changedAt: string;
}
export interface RecallQuery {
  query: string;
  tagGroups: { tags: string[]; match: "any_strict" | "all_strict" | "any" | "all" }[];
  maxTokens: number;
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
}
