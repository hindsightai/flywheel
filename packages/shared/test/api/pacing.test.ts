import { describe, expect, it } from "vitest";
import { mergePacing, PACING_LABELS, pacingWords, OrganizationPacingChange, organizationPacingOf, PACING_DEFAULTS, PacingChange, PacingSettings, pacingOf } from "../../src/api/pacing";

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
  it("caps the north star section of a prompt in characters", () => {
    expect(PACING_DEFAULTS.outcomePromptChars).toBe(6000);
    expect(PacingChange.safeParse({ outcomePromptChars: 499 }).success).toBe(false);
    expect(PacingChange.safeParse({ outcomePromptChars: 2000 }).success).toBe(true);
  });
  it("takes the most tokens in one page from 200 to 8000", () => {
    expect(PACING_DEFAULTS.pageMaxTokens).toBe(1500);
    expect(PacingChange.safeParse({ pageMaxTokens: 199 }).success).toBe(false);
    expect(PacingChange.safeParse({ pageMaxTokens: 200 }).success).toBe(true);
    expect(PacingChange.safeParse({ pageMaxTokens: 8000 }).success).toBe(true);
    expect(PacingChange.safeParse({ pageMaxTokens: 8001 }).success).toBe(false);
  });
  it("limits the attached documents that a prompt prints in full, from 1,000 to 200,000 characters", () => {
    expect(PACING_DEFAULTS.documentPromptChars).toBe(40_000);
    expect(PacingChange.safeParse({ documentPromptChars: 999 }).success).toBe(false);
    expect(PacingChange.safeParse({ documentPromptChars: 1000 }).success).toBe(true);
    expect(PacingChange.safeParse({ documentPromptChars: 200_000 }).success).toBe(true);
    expect(PacingChange.safeParse({ documentPromptChars: 200_001 }).success).toBe(false);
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

describe("mergePacing", () => {
  it("lays the change over the stored values, and drops a stored value out of range or a key the schema does not take", () => {
    expect(mergePacing(PacingChange, { maxActiveGoals: 2, farBehindShare: 7, nonsense: 1 }, { planAheadDays: 21 })).toEqual({ maxActiveGoals: 2, planAheadDays: 21 });
    expect(mergePacing(OrganizationPacingChange, { cleanApprovalsBeforeOffer: 3, planAheadDays: 21 }, { cleanApprovalsBeforeOffer: 8 })).toEqual({ cleanApprovalsBeforeOffer: 8 });
  });
  it("refuses a change out of range", () => {
    expect(() => mergePacing(PacingChange, {}, { planAheadDays: 0 })).toThrow();
  });
});

describe("the organization's settings", () => {
  it("hold only the count of clean approvals, with its default", () => {
    expect(organizationPacingOf({})).toEqual({ cleanApprovalsBeforeOffer: PACING_DEFAULTS.cleanApprovalsBeforeOffer });
    expect(organizationPacingOf({ cleanApprovalsBeforeOffer: 8, planAheadDays: 21 })).toEqual({ cleanApprovalsBeforeOffer: 8 });
    expect(OrganizationPacingChange.safeParse({ planAheadDays: 21 }).success).toBe(false);
  });
});

describe("the words of the settings", () => {
  it("name every setting, and a change reads in the order of the labels", () => {
    expect(Object.keys(PACING_LABELS).sort()).toEqual(Object.keys(PACING_DEFAULTS).sort());
    expect(pacingWords({ reviewEveryDays: 14, planAheadDays: 21 })).toBe("Days the team plans ahead to 21, Days between strategy reviews to 14");
  });
});
