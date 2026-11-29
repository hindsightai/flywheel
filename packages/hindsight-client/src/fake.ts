import type { Disposition } from "@hindsight-os/shared";
import type { EnsureBankInput, HindsightBanks } from "./banks";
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
  readonly banks: Map<string, FakeBank>;
  readonly calls: FakeCall[];
  /** While set, every operation throws HindsightError as if Hindsight were down; `null` restores it. */
  setUnreachable(reason: string | null): void;
  /** Forget every bank and recorded call and clear the unreachable flag. Call between tests. */
  reset(): void;
}

/** In-memory stand-in for Hindsight. */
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
    async ensureBank(input: EnsureBankInput) {
      touch("ensureBank", input.bankId);
      banks.set(input.bankId, { reflectMission: input.reflectMission, disposition: { ...input.disposition } });
    },
    async deleteBank(bankId) {
      touch("deleteBank", bankId);
      banks.delete(bankId);
    },
  };
}
