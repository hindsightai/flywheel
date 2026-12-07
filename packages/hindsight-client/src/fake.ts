import type { Disposition } from "@hindsight-os/shared";
import type { EnsureBankInput, HindsightBanks, RetainDocumentInput } from "./banks";
import { HindsightError } from "./errors";

export interface FakeBank {
  reflectMission: string;
  disposition: Disposition;
}

export interface FakeCall {
  operation: keyof HindsightBanks;
  bankId: string;
}

export interface FakeHindsight extends HindsightBanks {
  readonly documents: Map<string, Map<string, RetainDocumentInput>>;
  readonly banks: Map<string, FakeBank>;
  readonly calls: FakeCall[];
  /** While set, every operation throws HindsightError as if Hindsight were down; `null` restores it. */
  setUnreachable(reason: string | null): void;
  /** Forget every bank and recorded call and clear the unreachable flag. Call between tests. */
  reset(): void;
}

/** In-memory stand-in for Hindsight. */
export function createFakeHindsight(): FakeHindsight {
  const documents = new Map<string, Map<string, RetainDocumentInput>>();
  const banks = new Map<string, FakeBank>();
  const calls: FakeCall[] = [];
  let unreachable: string | null = null;

  const touch = (operation: keyof HindsightBanks, bankId: string) => {
    calls.push({ operation, bankId });
    if (unreachable !== null) {
      throw new HindsightError({ operation, bankId, message: `Hindsight unreachable: ${unreachable}` });
    }
  };

  return {
    documents,
    banks,
    calls,
    setUnreachable(reason) {
      unreachable = reason;
    },
    reset() {
      documents.clear();
      banks.clear();
      calls.length = 0;
      unreachable = null;
    },
    async retainDocument(input) {
      touch("retainDocument", input.bankId);
      const entries = documents.get(input.bankId) ?? new Map<string, RetainDocumentInput>();
      entries.set(input.documentId, structuredClone(input));
      documents.set(input.bankId, entries);
    },
    async recallDocuments({ bankId, tags, query, maxTokens }, signal) {
      signal?.throwIfAborted();
      touch("recallDocuments", bankId);
      if (!tags.length || !Number.isSafeInteger(maxTokens) || maxTokens <= 0) {
        throw new HindsightError({ operation: "recallDocuments", bankId, message: "Scoped Recall needs tags and a positive token budget" });
      }
      const terms = new Set(query.toLowerCase().match(/\w+/g));
      let remaining = maxTokens;
      return [...documents.get(bankId)?.values() ?? []]
        .filter((doc) => tags.every((tag) => doc.tags.includes(tag)))
        .map((doc) => ({ doc, score: (doc.content.toLowerCase().match(/\w+/g) ?? []).filter((term) => terms.has(term)).length }))
        .sort((a, b) => b.score - a.score)
        .flatMap(({ doc }) => {
          const words = doc.content.split(/\s+/).slice(0, remaining);
          remaining -= words.length;
          return words.length ? [{ documentId: doc.documentId, text: words.join(" ") }] : [];
        });
    },
    async getDocumentRevision({ bankId, documentId, includeProof }, signal) {
      signal?.throwIfAborted();
      touch("getDocumentRevision", bankId);
      const document = documents.get(bankId)?.get(documentId);
      return document ? {
        revision: document.metadata.summary_revision ?? null,
        ...(includeProof && { proof: { content: document.content, tags: [...document.tags], metadata: { ...document.metadata } } }),
      } : null;
    },
    async removeDocument({ bankId, documentId }, signal) {
      signal?.throwIfAborted();
      touch("removeDocument", bankId);
      documents.get(bankId)?.delete(documentId);
    },
    async reflect({ bankId, tags }) {
      touch("reflect", bankId);
      const sources = Array.from(documents.get(bankId)?.values() ?? [])
        .filter((document) => tags.every((tag) => document.tags.includes(tag)))
        .map(({ documentId, content }) => ({ documentId, text: content }));
      return { text: sources.map((source) => source.text).join("\n"), sources };
    },
    async ensureBank(input: EnsureBankInput) {
      touch("ensureBank", input.bankId);
      banks.set(input.bankId, { reflectMission: input.reflectMission, disposition: { ...input.disposition } });
    },
    async deleteBank(bankId) {
      touch("deleteBank", bankId);
      banks.delete(bankId);
      documents.delete(bankId);
    },
  };
}
