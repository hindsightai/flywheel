import type { Disposition } from "@hindsight-os/shared";
import type { BankStats, EnsureBankInput, HindsightBanks, RetainItem } from "./banks";
import { HindsightError } from "./errors";

export interface FakeBank {
  reflectMission: string;
  disposition: Disposition;
  /** One entry per document: its tags. */
  documents: string[][];
  mentalModels: number;
  stats: BankStats;
  /** Every item retained into the bank, oldest first. */
  retained: RetainItem[];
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
      retained: [],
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
    async retain(bankId, items) {
      touch("retain", bankId);
      const bank = bankOrNew(bankId);
      bank.retained.push(...items.map((item) => ({ ...item, tags: [...item.tags], scopes: item.scopes.map((s) => [...s]) })));
      bank.stats.totalDocuments = bank.documents.length + bank.retained.filter((item) => item.documentId !== null).length;
      bank.stats.lastMemoryWriteAt = new Date().toISOString();
      banks.set(bankId, bank);
    },
    /** Substring recall: an item matches when its tags intersect any group (any_strict) and it shares a word with the query; newest first. */
    async recall(bankId, query) {
      const bank = existing("recall", bankId);
      const words = query.query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
      const inScope = (item: RetainItem) => query.tagGroups.length === 0 || query.tagGroups.some((g) => g.tags.some((t) => item.tags.includes(t)));
      const relevant = (item: RetainItem) => words.length === 0 || words.some((w) => item.content.toLowerCase().includes(w));
      return bank.retained
        .filter((item) => inScope(item) && relevant(item))
        .reverse()
        .map((item, index) => ({ id: `fake-${index}`, text: item.content, type: "world" }));
    },
  };
}
