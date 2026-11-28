import type { Disposition } from "@hindsight-os/shared";

export interface EnsureBankInput {
  bankId: string;
  /** Becomes the bank's `reflect_mission` (spec §7). */
  reflectMission: string;
  /** Becomes `disposition_skepticism`, `disposition_literalism`, `disposition_empathy`. */
  disposition: Disposition;
}

export interface ReflectInput {
  /** All the context goes here. Hindsight deprecated the `context` field. */
  query: string;
  budget?: "low" | "mid" | "high" | undefined;
  maxTokens?: number | undefined;
  /** A JSON Schema. When set, the result carries `structured`. */
  responseSchema?: Record<string, unknown> | undefined;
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
 * What `POST /import` sends, camel-cased. Hindsight matches a directive by name. It updates a match and creates the
 * rest, so a second import makes no copy.
 */
export interface BankTemplate {
  directives: Omit<Directive, "id">[];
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
  /**
   * `POST /reflect` with `include: { facts: {} }`. Throws HindsightError for any failure, and when Hindsight
   * answers with `structured_output_error`.
   */
  reflect(bankId: string, input: ReflectInput): Promise<ReflectResult>;
  /** `POST /v1/default/banks/{bankId}/import`. Hindsight makes the bank when it is missing. */
  importTemplate(bankId: string, template: BankTemplate): Promise<void>;
  /** `GET /directives`, every page. */
  listDirectives(bankId: string): Promise<Directive[]>;
  /** `PATCH /directives/{id}` when `id` is set, else `POST /directives`. It does not list, so the caller lists once first. */
  writeDirective(bankId: string, directive: Omit<Directive, "id">, id: string | null): Promise<Directive>;
  /** `DELETE /directives/{id}`. It does not list. A directive that is gone already is no error. */
  deleteDirective(bankId: string, id: string): Promise<void>;
}
