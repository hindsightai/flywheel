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
    expect(pacingOf({ planAheadDays: 0 }).planAheadDays).toBe(PACING_DEFAULTS.planAheadDays);
  });
  it("a layer that is not an object gives the defaults", () => {
    expect(pacingOf(null, "x")).toEqual(PACING_DEFAULTS);
  });
  it("caps the north star section of a prompt in characters", () => {
    expect(PACING_DEFAULTS.outcomePromptChars).toBe(6000);
    expect(PacingChange.safeParse({ outcomePromptChars: 499 }).success).toBe(false);
    expect(PacingChange.safeParse({ outcomePromptChars: 2000 }).success).toBe(true);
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
    expect(mergePacing(PacingChange, { maxActiveGoals: 2, trendDays: 0, nonsense: 1 }, { planAheadDays: 21 })).toEqual({ maxActiveGoals: 2, planAheadDays: 21 });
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
    expect(pacingWords({ reviewsPerWeek: 3, planAheadDays: 21 })).toBe("Days the team plans ahead to 21, Times a week the lead reviews the strategy to 3");
  });

  it("a setting of the time the server judged a goal is no setting now, and a stored value of one is dropped", () => {
    for (const key of ["minReadingsForPace", "farBehindShare", "behindDays"]) {
      expect(PacingChange.safeParse({ [key]: 1 }).success, key).toBe(false);
      expect(pacingOf({ [key]: 5 }), key).not.toHaveProperty(key);
      expect(mergePacing(PacingChange, { [key]: 5, planAheadDays: 21 }, {}), key).toEqual({ planAheadDays: 21 });
    }
  });

  it("the days between 2 strategy reviews are no setting now, a stored value of one is dropped, and the default is 2 reviews a week", () => {
    for (const key of ["reviewEveryDays", "reviewGapDays"]) {
      expect(PacingChange.safeParse({ [key]: 28 }).success, key).toBe(false);
      expect(pacingOf({ [key]: 28 }), key).not.toHaveProperty(key);
      expect(mergePacing(PacingChange, { [key]: 28, planAheadDays: 21 }, {}), key).toEqual({ planAheadDays: 21 });
    }
    expect(pacingOf({ reviewEveryDays: 28, reviewGapDays: 14 }).reviewsPerWeek).toBe(2);
    expect(PacingChange.safeParse({ reviewsPerWeek: 7 }).success).toBe(true);
    expect(PacingChange.safeParse({ reviewsPerWeek: 8 }).success).toBe(false);
  });
});
