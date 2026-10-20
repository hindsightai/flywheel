/**
 * Static rate cards, whole cents per million tokens. Updated by editing this file and bumping `version`;
 * cost events keep the rates they were priced with, so an update never re-prices history.
 */
export interface Rate {
  model: string;
  inputPerMillion: number;
  cachedInputPerMillion: number;
  cacheWritePerMillion: number;
  outputPerMillion: number;
}

export interface ProviderRateCard {
  version: string;
  rates: readonly Rate[];
}

const anthropic = (model: string, input: number, output: number, cached = input / 10): Rate => ({
  model,
  inputPerMillion: input,
  cachedInputPerMillion: cached,
  cacheWritePerMillion: input * 1.25,
  outputPerMillion: output,
});

export const RATE_CARD: Readonly<Record<string, ProviderRateCard | undefined>> = Object.freeze({
  anthropic: {
    version: "anthropic-2026-10",
    rates: [
      anthropic("claude-fable-5-1", 1000, 5000, 25),
      anthropic("claude-fable-5", 1000, 5000),
      anthropic("claude-opus-5", 500, 2500),
      anthropic("claude-opus-4-8", 500, 2500),
      anthropic("claude-opus-4-7", 500, 2500),
      anthropic("claude-opus-4-6", 500, 2500),
      anthropic("claude-sonnet-5", 200, 1000),
      anthropic("claude-sonnet-4-6", 300, 1500),
      anthropic("claude-haiku-4-5", 100, 500),
    ],
  },
  // openai and google rows arrive with their adapters (P4); until then their models are unpriced.
});

/** Exact model id first, then the longest rate whose id is a prefix of a dated alias (`claude-sonnet-5-20260401`). */
export function findRate(provider: string, model: string): Rate | null {
  const card = RATE_CARD[provider];
  if (!card) return null;
  const exact = card.rates.find((rate) => rate.model === model);
  if (exact) return exact;
  const prefixed = card.rates.filter((rate) => model.startsWith(`${rate.model}-`)).sort((a, b) => b.model.length - a.model.length);
  return prefixed[0] ?? null;
}
