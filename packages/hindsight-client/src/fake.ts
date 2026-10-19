import type { Disposition } from "@hindsight-os/shared";
import type { BankStats, EnsureBankInput, HindsightBanks } from "./banks";
import { HindsightError } from "./errors";

export interface FakeBank {
  reflectMission: string;
  disposition: Disposition;
  /** One entry per document: its tags. */
  documents: string[][];
  mentalModels: number;
  stats: BankStats;
}

export interface FakeCall {
  operation: keyof HindsightBanks;
  bankId: string;
}

export interface FakeHindsight extends HindsightBanks {
  readonly banks: Map<string, FakeBank>;
  readonly calls: FakeCall[];
  /** While set, every operation throws HindsightError as if Hindsight were down; `null` restores it. */
  setUnreachable(reason: string | null): void;
  /** Forget every bank and recorded call and clear the unreachable flag. Call between tests. */
  reset(): void;
  /** Test helper: a document with these tags exists in the bank (creating the bank if needed). */
  addDocument(bankId: string, tags: readonly string[]): void;
  setMentalModels(bankId: string, count: number): void;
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

  const touch = (operation: keyof HindsightBanks, bankId: string) => {
    calls.push({ operation, bankId });
    if (unreachable !== null) {
      throw new HindsightError({ operation, bankId, message: `Hindsight unreachable: ${unreachable}` });
    }
  };
  /** touch(), then the bank, or the 404 HindsightError Hindsight's `_require_bank_exists` raises for an unknown one. */
  const existing = (operation: keyof HindsightBanks, bankId: string): FakeBank => {
    touch(operation, bankId);
    const bank = banks.get(bankId);
    if (!bank) throw new HindsightError({ operation, bankId, status: 404, message: `Hindsight ${operation} failed with HTTP 404: bank ${bankId} not found` });
    return bank;
  };
  const bankOrNew = (bankId: string): FakeBank =>
    banks.get(bankId) ?? {
      reflectMission: "",
      disposition: { skepticism: 3, literalism: 3, empathy: 3 },
      documents: [],
      mentalModels: 0,
      stats: emptyStats(),
    };

  return {
    banks,
    calls,
    setUnreachable(reason) {
      unreachable = reason;
    },
    reset() {
      banks.clear();
      calls.length = 0;
      unreachable = null;
    },
    addDocument(bankId, tags) {
      const bank = bankOrNew(bankId);
      bank.documents.push([...tags]);
      bank.stats.totalDocuments = bank.documents.length;
      banks.set(bankId, bank);
    },
    setMentalModels(bankId, count) {
      const bank = bankOrNew(bankId);
      bank.mentalModels = count;
      banks.set(bankId, bank);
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
      return { reflectMission: bank.reflectMission, disposition: { ...bank.disposition } };
    },
    async deleteBank(bankId) {
      touch("deleteBank", bankId);
      banks.delete(bankId);
    },
    async getBankStats(bankId) {
      return { ...existing("getBankStats", bankId).stats };
    },
    async countMentalModels(bankId) {
      return existing("countMentalModels", bankId).mentalModels;
    },
    async countDocuments(bankId, tags) {
      return existing("countDocuments", bankId).documents.filter((doc) => tags.every((tag) => doc.includes(tag))).length;
    },
  };
}
