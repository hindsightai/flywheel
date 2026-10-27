import type { CostStatus } from "../api/costs";
import type { RunBilling } from "../api/runtime";
import { findRate, RATE_CARD, type Rate } from "./rate-card";

/** The wire enum in `api/costs` holds the one list of statuses. An alias of it cannot diverge from it. */
export type CostStatusValue = CostStatus;

/** `provider` and `model` are nullable because P2's `RunUsage` has them nullable (the fake harness reports both; a bootstrap failure neither). */
export interface UsageToPrice {
  provider: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  /** P2's `FinishInput.costCents` / `Run.costCents`: the adapter's integer cents, or null when it does not price. */
  reportedCostCents: number | null;
  /** How the run was paid for. A subscription has already been paid, so the run adds nothing to a budget. */
  billing?: RunBilling | null | undefined;
}

export interface AppliedPricing extends Rate {
  version: string;
}

export interface PricedUsage {
  status: CostStatusValue;
  /** Cents, fractional (six decimals are kept by the column). */
  costCents: number;
  pricing: AppliedPricing | null;
}

/** A subscription run first, then the adapter-reported cost, then the rate card, otherwise unpriced at zero. */
export function priceUsage(usage: UsageToPrice): PricedUsage {
  /*
   * The CLI's own cost is an API list price, and under a subscription the operator is not charged it: counting it
   * stopped a company every twenty minutes on money nobody spent.
   */
  if (usage.billing === "subscription") return { status: "included", costCents: 0, pricing: null };
  if (usage.reportedCostCents !== null) return { status: "reported", costCents: usage.reportedCostCents, pricing: null };
  if (!usage.provider || !usage.model) return { status: "unpriced", costCents: 0, pricing: null };
  const rate = findRate(usage.provider, usage.model);
  const card = RATE_CARD[usage.provider];
  if (!rate || !card) return { status: "unpriced", costCents: 0, pricing: null };
  const perMillion = (tokens: number, cents: number) => (tokens * cents) / 1_000_000;
  const costCents =
    perMillion(usage.inputTokens, rate.inputPerMillion) +
    perMillion(usage.cachedInputTokens, rate.cachedInputPerMillion) +
    perMillion(usage.cacheWriteTokens, rate.cacheWritePerMillion) +
    perMillion(usage.outputTokens, rate.outputPerMillion);
  return { status: "estimated", costCents: Number(costCents.toFixed(6)), pricing: { version: card.version, ...rate } };
}
