import { findRate, RATE_CARD } from "../../src/pricing/rate-card";
import { priceUsage } from "../../src/pricing/price";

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

/**
 * A run the Boss's subscription already paid for costs him nothing more. It is zero because it is free, which
 * is a different fact from zero because nothing could price it, and the budget reads the two differently.
 */
describe("a subscription run", () => {
  const tokens = { inputTokens: 1000, outputTokens: 500, cachedInputTokens: 0, cacheWriteTokens: 0 };

  it("is included at zero, whatever the adapter said it would have cost", () => {
    const priced = priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", billing: "subscription", reportedCostCents: 243 });
    expect(priced).toEqual({ status: "included", costCents: 0, pricing: null });
  });

  it("is included even when nothing could have priced it", () => {
    expect(priceUsage({ ...tokens, provider: "openai", model: null, billing: "subscription", reportedCostCents: null }).status).toBe("included");
  });

  it("leaves an API-key run priced exactly as before", () => {
    expect(priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", billing: "api", reportedCostCents: 243 })).toMatchObject({ status: "reported", costCents: 243 });
    expect(priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", billing: "api", reportedCostCents: null }).status).toBe("estimated");
  });

  it("prices a run whose billing nothing reported the way it always did", () => {
    expect(priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", reportedCostCents: 243 }).status).toBe("reported");
  });

  it("prices a run whose billing is null the way it always did", () => {
    expect(priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", billing: null, reportedCostCents: 243 })).toMatchObject({ status: "reported", costCents: 243 });
    expect(priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", billing: null, reportedCostCents: null }).status).toBe("estimated");
  });
});
