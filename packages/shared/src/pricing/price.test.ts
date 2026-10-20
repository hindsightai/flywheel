import { findRate, RATE_CARD } from "./rate-card";
import { priceUsage } from "./price";

const usage = { inputTokens: 1_000_000, outputTokens: 100_000, cachedInputTokens: 500_000, cacheWriteTokens: 200_000 };

describe("rate card", () => {
  it("has a version and prices Opus 5 at $5 in, $25 out, cache read 10%, cache write 125%", () => {
    expect(RATE_CARD.anthropic?.version).toMatch(/^anthropic-\d{4}-\d{2}$/);
    expect(findRate("anthropic", "claude-opus-5")).toEqual({ model: "claude-opus-5", inputPerMillion: 500, cachedInputPerMillion: 50, cacheWritePerMillion: 625, outputPerMillion: 2500 });
  });
  it("matches a dated alias by prefix and returns null for an unknown model or provider", () => {
    expect(findRate("anthropic", "claude-sonnet-5-20260401")?.model).toBe("claude-sonnet-5");
    expect(findRate("anthropic", "claude-2")).toBeNull();
    expect(findRate("openai", "gpt-6-sol")).toBeNull();
  });
});

describe("priceUsage", () => {
  it("prefers the adapter's reported cost", () => {
    expect(priceUsage({ provider: "anthropic", model: "claude-opus-5", reportedCostCents: 123, ...usage })).toEqual({ status: "reported", costCents: 123, pricing: null });
  });
  it("prices tokens from the card as estimated, in cents with six decimals", () => {
    const priced = priceUsage({ provider: "anthropic", model: "claude-opus-5", reportedCostCents: null, ...usage });
    // input 1M×500 + cached 0.5M×50 + cacheWrite 0.2M×625 + output 0.1M×2500 = 500 + 25 + 125 + 250 cents
    expect(priced).toEqual({ status: "estimated", costCents: 900, pricing: { version: RATE_CARD.anthropic!.version, model: "claude-opus-5", inputPerMillion: 500, cachedInputPerMillion: 50, cacheWritePerMillion: 625, outputPerMillion: 2500 } });
    expect(priceUsage({ provider: "anthropic", model: "claude-haiku-4-5", reportedCostCents: null, inputTokens: 7, outputTokens: 3, cachedInputTokens: 0, cacheWriteTokens: 0 }).costCents).toBeCloseTo(0.0022, 6);
  });
  it("marks an unknown model or a missing provider unpriced with zero cost", () => {
    expect(priceUsage({ provider: "openai", model: "gpt-6-sol", reportedCostCents: null, ...usage })).toEqual({ status: "unpriced", costCents: 0, pricing: null });
    expect(priceUsage({ provider: null, model: null, reportedCostCents: null, ...usage }).status).toBe("unpriced");
  });
});
