import type { Disposition } from "@hindsight-os/shared";
import type { BankTemplate, Directive, EnsureBankInput, HindsightBanks, ReflectInput, ReflectResult } from "./banks";
import { HindsightError } from "./errors";

export interface FakeBank {
  reflectMission: string;
  disposition: Disposition;
  /** The directives of the bank, by name. */
  directives: Map<string, Directive>;
}

export type FakeCallInput = ReflectInput | Omit<Directive, "id"> | { name: string } | BankTemplate;

export interface FakeCall {
  operation: keyof HindsightBanks;
  bankId: string;
  /** The input of a reflect call, the directive a write sent, the template of an import, or the id a delete got. */
  input?: FakeCallInput;
}

export interface FakeHindsight extends HindsightBanks {
  readonly banks: Map<string, FakeBank>;
  readonly calls: FakeCall[];
  /** While set, every operation throws HindsightError as if Hindsight were down; `null` restores it. */
  setUnreachable(reason: string | null): void;
  /** Forget every bank and recorded call and clear the unreachable flag. Call between tests. */
  reset(): void;
  /** Test helper: reflect on this bank returns `result` for the first answer whose `match` accepts the query. Answers set earlier come first. */
  setReflectAnswer(bankId: string, match: (query: string) => boolean, result: ReflectResult): void;
  /** Test helper: the next reflect on this bank throws `error`. Later calls work again. */
  setReflectError(bankId: string, error: Error): void;
}

/**
 * In-memory stand-in for Hindsight. Like the real client, a reflect or a directive call against an unknown bank
 * throws HindsightError with status 404.
 */
export function createFakeHindsight(): FakeHindsight {
  const banks = new Map<string, FakeBank>();
  const calls: FakeCall[] = [];
  let unreachable: string | null = null;
  const reflectAnswers = new Map<string, { match: (query: string) => boolean; result: ReflectResult }[]>();
  const reflectErrors = new Map<string, Error>();

  const touch = (operation: keyof HindsightBanks, bankId: string, input?: FakeCallInput) => {
    calls.push({ operation, bankId, ...(input ? { input: structuredClone(input) } : {}) });
    if (unreachable !== null) {
      throw new HindsightError({ operation, bankId, message: `Hindsight unreachable: ${unreachable}` });
    }
  };
  /** touch(), then the bank, or the 404 HindsightError Hindsight's `_require_bank_exists` raises for an unknown one. */
  const existing = (operation: keyof HindsightBanks, bankId: string, input?: FakeCallInput): FakeBank => {
    touch(operation, bankId, input);
    const bank = banks.get(bankId);
    if (!bank) throw new HindsightError({ operation, bankId, status: 404, message: `Hindsight ${operation} failed with HTTP 404: bank ${bankId} not found` });
    return bank;
  };
  const bankOrNew = (bankId: string): FakeBank => banks.get(bankId) ?? { reflectMission: "", disposition: { skepticism: 3, literalism: 3, empathy: 3 }, directives: new Map() };

  let nextDirective = 1;

  return {
    banks,
    calls,
    setUnreachable(reason) {
      unreachable = reason;
    },
    setReflectAnswer(bankId, match, result) {
      reflectAnswers.set(bankId, [...(reflectAnswers.get(bankId) ?? []), { match, result }]);
    },
    setReflectError(bankId, error) {
      reflectErrors.set(bankId, error);
    },
    reset() {
      banks.clear();
      calls.length = 0;
      unreachable = null;
      reflectAnswers.clear();
      reflectErrors.clear();
      nextDirective = 1;
    },
    async ensureBank(input: EnsureBankInput) {
      touch("ensureBank", input.bankId);
      const bank = bankOrNew(input.bankId);
      bank.reflectMission = input.reflectMission;
      bank.disposition = { ...input.disposition };
      banks.set(input.bankId, bank);
    },
    async deleteBank(bankId) {
      touch("deleteBank", bankId);
      banks.delete(bankId);
    },
    async reflect(bankId, input) {
      existing("reflect", bankId, input);
      const error = reflectErrors.get(bankId);
      if (error) {
        reflectErrors.delete(bankId);
        throw error;
      }
      const found = reflectAnswers.get(bankId)?.find((answer) => answer.match(input.query));
      const result = found?.result ?? { text: "", structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } };
      return structuredClone(result);
    },
    async listDirectives(bankId) {
      return [...existing("listDirectives", bankId).directives.values()].map((d) => structuredClone(d));
    },
    /** Like Hindsight: it makes a missing bank, updates a directive by name, and creates the rest. */
    async importTemplate(bankId, template) {
      touch("importTemplate", bankId, template);
      const bank = bankOrNew(bankId);
      banks.set(bankId, bank);
      for (const directive of template.directives) {
        const id = bank.directives.get(directive.name)?.id;
        bank.directives.set(directive.name, { ...structuredClone(directive), id: id ?? `fake-directive-${nextDirective++}` });
      }
    },
    async writeDirective(bankId, directive, id) {
      const bank = existing("writeDirective", bankId, directive);
      if (id !== null) {
        const found = [...bank.directives.entries()].find(([, d]) => d.id === id);
        if (!found) throw new HindsightError({ operation: "writeDirective", bankId, status: 404, message: `Hindsight writeDirective failed with HTTP 404: directive ${id} not found` });
        bank.directives.delete(found[0]);
      }
      const made: Directive = { ...structuredClone(directive), id: id ?? `fake-directive-${nextDirective++}` };
      bank.directives.set(directive.name, made);
      return structuredClone(made);
    },
    async deleteDirective(bankId, id) {
      const bank = existing("deleteDirective", bankId, { name: id });
      for (const [name, d] of bank.directives) if (d.id === id) bank.directives.delete(name);
    },
  };
}
