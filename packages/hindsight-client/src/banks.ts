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
  /** Resolves when the bank is absent; a real implementation must treat Hindsight's 404 as success. */
  deleteBank(bankId: string): Promise<void>;
  /** Throws HindsightError with status 404 for an unknown bank (Hindsight's `_require_bank_exists`). */
  getBankStats(bankId: string): Promise<BankStats>;
  /** listMentalModels with limit 1, reading `total`; throws HindsightError with status 404 for an unknown bank. */
  countMentalModels(bankId: string): Promise<number>;
  /** Documents carrying every tag in `tags` (`tags_match: "all_strict"`, limit 1, reading `total`); throws HindsightError with status 404 for an unknown bank. */
  countDocuments(bankId: string, tags: readonly string[]): Promise<number>;
  /**
   * `POST /memories` with `async: false` unless `options.async`; every item carries the OS-stamped tags and scopes.
   * An item with a document id replaces the document that has that id (`update_mode: "replace"`).
   */
  retain(bankId: string, items: RetainItem[], options?: { async?: boolean }): Promise<void>;
  /** `POST /mental-models`; resolves when Hindsight accepts the model. The first content arrives with the refresh it queues. */
  createMentalModel(bankId: string, input: MentalModelInput): Promise<{ id: string; operationId: string }>;
  /** Throws HindsightError with status 404 for an unknown bank or model. */
  getMentalModel(bankId: string, id: string): Promise<MentalModel>;
  /** Models that carry every tag in `options.tags` (`tags_match: "all"`), or every model. */
  listMentalModels(bankId: string, options?: { tags?: readonly string[] }): Promise<MentalModel[]>;
  /** Queues a refresh; throws HindsightError with status 404 for an unknown model. */
  refreshMentalModel(bankId: string, id: string): Promise<{ operationId: string }>;
  /** Most recent first; throws HindsightError with status 404 for an unknown model. */
  getMentalModelHistory(bankId: string, id: string): Promise<MentalModelVersion[]>;
  /** Throws HindsightError with status 404 for an unknown model. */
  deleteMentalModel(bankId: string, id: string): Promise<void>;
  /** `POST /memories/recall` with `tag_groups` (OR of any_strict leaves), `max_tokens`, `budget: "mid"`. */
  recall(bankId: string, query: RecallQuery): Promise<RecallHit[]>;
}
