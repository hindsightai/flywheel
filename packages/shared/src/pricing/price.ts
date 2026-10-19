import { findRate, RATE_CARD, type Rate } from "./rate-card";

export type CostStatusValue = "reported" | "estimated" | "unpriced";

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

/** Adapter-reported cost first, then the rate card, otherwise unpriced at zero. */
export function priceUsage(usage: UsageToPrice): PricedUsage {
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
