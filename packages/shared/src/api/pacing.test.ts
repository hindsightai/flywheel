import { describe, expect, it } from "vitest";
import { PACING_DEFAULTS, PacingChange, PacingSettings, pacingOf } from "./pacing";

describe("pacingOf", () => {
  it("a stored value wins over the default, and an unknown key is dropped", () => {
    expect(pacingOf({ planAheadDays: 21, nonsense: 4 }).planAheadDays).toBe(21);
    expect(pacingOf({}).maxActiveGoals).toBe(PACING_DEFAULTS.maxActiveGoals);
    expect(pacingOf({ planAheadDays: 21 })).not.toHaveProperty("nonsense");
  });
  it("an organization value applies under a function value", () => {
    expect(pacingOf({}, { cleanApprovalsBeforeOffer: 8 }).cleanApprovalsBeforeOffer).toBe(8);
    expect(pacingOf({ cleanApprovalsBeforeOffer: 3 }, { cleanApprovalsBeforeOffer: 8 }).cleanApprovalsBeforeOffer).toBe(3);
  });
  it("a stored value out of range falls back to the default", () => {
    expect(pacingOf({ farBehindShare: 7 }).farBehindShare).toBe(PACING_DEFAULTS.farBehindShare);
  });
  it("a layer that is not an object gives the defaults", () => {
    expect(pacingOf(null, "x")).toEqual(PACING_DEFAULTS);
  });
  it("the defaults pass the schema", () => {
    expect(PacingSettings.safeParse(PACING_DEFAULTS).success).toBe(true);
  });
});

describe("PacingChange", () => {
  it("takes one setting and refuses an unknown key", () => {
    expect(PacingChange.safeParse({ planAheadDays: 7 }).success).toBe(true);
    expect(PacingChange.safeParse({ nonsense: 7 }).success).toBe(false);
  });
});
