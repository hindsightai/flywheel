import type { Disposition } from "@hindsightai/shared";

export interface EnsureBankInput {
  bankId: string;
  /** Becomes the bank's `reflect_mission` (spec §7). */
  reflectMission: string;
  /** Becomes `disposition_skepticism`, `disposition_literalism`, `disposition_empathy`. */
  disposition: Disposition;
}

export interface RetainDocumentInput {
  bankId: string;
  documentId: string;
  content: string;
  timestamp: string;
  tags: string[];
  metadata: Record<string, string>;
}

export interface RecallDocumentsInput {
  bankId: string;
  query: string;
  tags: string[];
  maxTokens: number;
}

export interface RemoveDocumentInput {
  bankId: string;
  documentId: string;
}

export interface HindsightDocumentProof {
  content: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
}
export interface ReflectInput {
  bankId: string;
  question: string;
  tags: string[];
}

export interface ReflectResult {
  text: string;
  sources: { documentId: string; text: string }[];
}

/**
 * The calls the server makes to Hindsight (spec §7). Implementations throw `HindsightError { operation, bankId }`
 * for transport and HTTP failures, which the server maps to 502 `hindsight_unavailable`. `createRealHindsight()`
 * implements it over the sibling checkout's client; `createFakeHindsight()` is the in-memory stand-in for tests and
 * `FLYWHEEL_HINDSIGHT_MODE=fake`.
 */
export interface HindsightBanks {
  retainDocument(input: RetainDocumentInput, signal?: AbortSignal): Promise<void>;
  recallDocuments(input: RecallDocumentsInput, signal?: AbortSignal): Promise<{ documentId: string; text: string }[]>;
  getDocumentRevision(input: RemoveDocumentInput & { includeProof?: boolean }, signal?: AbortSignal): Promise<{ revision: string | null; proof?: HindsightDocumentProof } | null>;
  removeDocument(input: RemoveDocumentInput, signal?: AbortSignal): Promise<void>;
  reflect(input: ReflectInput): Promise<ReflectResult>;
  /** createBank (PUT, create-or-update) then updateBankConfig; idempotent, so no existence probe. */
  ensureBank(input: EnsureBankInput): Promise<void>;
  /** Resolves when the bank is absent; a real implementation must treat Hindsight's 404 as success. */
  deleteBank(bankId: string): Promise<void>;
}
