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
  /** `POST /memories` with `async: false` unless `options.async`; every item carries the OS-stamped tags and scopes. */
  retain(bankId: string, items: RetainItem[], options?: { async?: boolean }): Promise<void>;
  /** `POST /memories/recall` with `tag_groups` (OR of any_strict leaves), `max_tokens`, `budget: "mid"`. */
  recall(bankId: string, query: RecallQuery): Promise<RecallHit[]>;
}
