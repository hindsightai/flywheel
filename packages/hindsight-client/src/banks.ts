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
 * The provisioning and counting surface the server uses (spec §7). Implementations throw
 * `HindsightError { operation, bankId }` for transport and HTTP failures, which the server
 * maps to 502 `hindsight_unavailable`. The real client over the sibling checkout lands in
 * phase 6; phase 2 ships `createFakeHindsight()`.
 */
export interface HindsightBanks {
  /** createBank (PUT, create-or-update) then updateBankConfig; idempotent, so no existence probe. */
  ensureBank(input: EnsureBankInput): Promise<void>;
  /** Resolves when the bank is absent; a real implementation must treat Hindsight's 404 as success. */
  deleteBank(bankId: string): Promise<void>;
  getBankStats(bankId: string): Promise<BankStats>;
  /** listMentalModels with limit 1, reading `total`. */
  countMentalModels(bankId: string): Promise<number>;
  /** Documents carrying every tag in `tags` (`tags_match: "all_strict"`, limit 1, reading `total`). */
  countDocuments(bankId: string, tags: readonly string[]): Promise<number>;
}
