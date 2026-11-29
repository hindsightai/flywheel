import type { Disposition } from "@hindsight-os/shared";

export interface EnsureBankInput {
  bankId: string;
  /** Becomes the bank's `reflect_mission` (spec §7). */
  reflectMission: string;
  /** Becomes `disposition_skepticism`, `disposition_literalism`, `disposition_empathy`. */
  disposition: Disposition;
}

/**
 * The calls the server makes to Hindsight (spec §7). Implementations throw `HindsightError { operation, bankId }`
 * for transport and HTTP failures, which the server maps to 502 `hindsight_unavailable`. `createRealHindsight()`
 * implements it over the sibling checkout's client; `createFakeHindsight()` is the in-memory stand-in for tests and
 * `HOS_HINDSIGHT_MODE=fake`.
 */
export interface HindsightBanks {
  /** createBank (PUT, create-or-update) then updateBankConfig; idempotent, so no existence probe. */
  ensureBank(input: EnsureBankInput): Promise<void>;
  /** Resolves when the bank is absent; a real implementation must treat Hindsight's 404 as success. */
  deleteBank(bankId: string): Promise<void>;
}
