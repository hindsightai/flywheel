import { KeyResultCreate, keyResultMeasured, keyResultMet, KeyResultPatch, keyResultPercent, KeyResultProgressCreate, KeyResultSummary } from "./key-results";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

/** P10b: every key result says what it is for and what it rests on, so every create in these tests carries both. */
const bossBasis = { kind: "boss", note: "You said a thousand subscribers by April" };

describe("KeyResultCreate", () => {
  it("defaults current, the basis's blanks and the whole measurement, and keeps the rest", () => {
    expect(KeyResultCreate.parse({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "lagging", basis: bossBasis })).toEqual({
      metric: "Subscribers",
      unit: "count",
      current: 0,
      target: 1000,
      dueDate: "2027-04-01",
      kind: "lagging",
      direction: "at_least",
      basis: { kind: "boss", id: null, note: "You said a thousand subscribers by April" },
      measurement: { kind: "boss", cadence: "weekly", connectionId: null },
    });
  });

  it("rejects a target of zero: a key result has a number to reach", () => {
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: 0, dueDate: "2027-04-01", kind: "lagging", basis: bossBasis }).success).toBe(false);
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: -5, dueDate: "2027-04-01", kind: "lagging", basis: bossBasis }).success).toBe(false);
  });

  it("rejects a create without a due date, or with a datetime where a date belongs", () => {
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: 1000, kind: "lagging", basis: bossBasis }).success).toBe(false);
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01T00:00:00Z", kind: "lagging", basis: bossBasis }).success).toBe(false);
  });

  it("rejects an unknown unit and an empty metric", () => {
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "miles", target: 1, dueDate: "2027-04-01", kind: "lagging", basis: bossBasis }).success).toBe(false);
    expect(KeyResultCreate.safeParse({ metric: "   ", unit: "count", target: 1, dueDate: "2027-04-01", kind: "lagging", basis: bossBasis }).success).toBe(false);
  });

  it("rejects a create with no kind: a board of undifferentiated numbers cannot be reviewed", () => {
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", basis: bossBasis }).success).toBe(false);
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "vanity", basis: bossBasis }).success).toBe(false);
  });

  it("rejects a create with no basis at all: a target with no source behind it is a wish", () => {
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "lagging" }).success).toBe(false);
  });

  it("rejects a basis of kind boss whose note is empty, or only spaces", () => {
    const base = { metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "lagging" };
    expect(KeyResultCreate.safeParse({ ...base, basis: { kind: "boss" } }).success).toBe(false);
    expect(KeyResultCreate.safeParse({ ...base, basis: { kind: "boss", note: "   " } }).success).toBe(false);
    const refused = KeyResultCreate.safeParse({ ...base, basis: { kind: "boss", note: "" } });
    expect(refused.error?.issues[0]?.path).toEqual(["basis"]);
  });

  it("rejects a finding or assumption basis with no id, and takes one with an id", () => {
    const base = { metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "leading" };
    expect(KeyResultCreate.safeParse({ ...base, basis: { kind: "finding", note: "The Partner Program threshold" } }).success).toBe(false);
    expect(KeyResultCreate.safeParse({ ...base, basis: { kind: "assumption" } }).success).toBe(false);
    expect(KeyResultCreate.parse({ ...base, basis: { kind: "finding", id: ID } }).basis.id).toBe(ID);
  });

  it("takes a platform measurement with the connection it reads from, and a cadence outside the set is refused", () => {
    const base = { metric: "Watch hours", unit: "count", target: 4000, dueDate: "2027-04-01", kind: "gate", basis: bossBasis };
    expect(KeyResultCreate.parse({ ...base, measurement: { kind: "platform", connectionId: ID } }).measurement).toEqual({ kind: "platform", cadence: "weekly", connectionId: ID });
    expect(KeyResultCreate.safeParse({ ...base, measurement: { kind: "platform", cadence: "hourly" } }).success).toBe(false);
  });
});

describe("KeyResultPatch", () => {
  it("is strict: an unknown key fails, and so does an empty patch", () => {
    expect(KeyResultPatch.safeParse({ goalId: ID }).success).toBe(false);
    expect(KeyResultPatch.safeParse({ position: 2 }).success).toBe(false);
    expect(KeyResultPatch.safeParse({}).success).toBe(false);
  });

  it("accepts a single field, and an owner set or cleared", () => {
    expect(KeyResultPatch.parse({ target: 2000 })).toEqual({ target: 2000 });
    expect(KeyResultPatch.parse({ owner: { kind: "agent", id: ID } })).toEqual({ owner: { kind: "agent", id: ID } });
    expect(KeyResultPatch.parse({ owner: null })).toEqual({ owner: null });
  });

  it("connects a measurement, and refuses a basis that no longer holds together", () => {
    expect(KeyResultPatch.parse({ measurement: { kind: "platform", connectionId: ID } })).toEqual({ measurement: { kind: "platform", cadence: "weekly", connectionId: ID } });
    expect(KeyResultPatch.safeParse({ basis: { kind: "finding" } }).success).toBe(false);
    expect(KeyResultPatch.parse({ basis: { kind: "finding", id: ID } }).basis?.note).toBe("");
  });
});

describe("KeyResultProgressCreate", () => {
  it("keeps where the reading came from and lets a number fall", () => {
    expect(KeyResultProgressCreate.parse({ value: -12, source: "agent_report" })).toEqual({ value: -12, source: "agent_report", note: "" });
    expect(KeyResultProgressCreate.safeParse({ value: 12, source: "guess" }).success).toBe(false);
    expect(KeyResultProgressCreate.safeParse({ value: 12 }).success).toBe(false);
  });
});

describe("KeyResultSummary", () => {
  it("carries the two derived marks the tree shows, and insists on both", () => {
    const summary = { id: ID, metric: "Watch hours", unit: "count", kind: "gate", direction: "at_least", current: 1200, target: 4000, dueDate: "2027-04-01", unmeasured: true, stale: false, owner: null, lastMeasuredAt: null, previous: null };
    expect(KeyResultSummary.parse(summary).unmeasured).toBe(true);
    const { stale: _stale, ...noStale } = summary;
    expect(KeyResultSummary.safeParse(noStale).success).toBe(false);
  });
});

/**
 * A ceiling is not a target.
 *
 * Agents wrote caps as targets because a target was all the product offered. One company's board read
 * "Maximum interior page count 0 of 128", so the book was 0% of the way to a limit it must never reach and
 * would read done at the moment it ran out of room. Another read "A5 booklet page ceiling 40 of 40" and
 * called it met.
 */
describe("which way a number is meant to go", () => {
  it("counts up to a target, and is met once it arrives", () => {
    expect(keyResultPercent({ current: 0, target: 40, direction: "at_least" })).toBe(0);
    expect(keyResultPercent({ current: 20, target: 40, direction: "at_least" })).toBe(50);
    expect(keyResultMet({ current: 39, target: 40, direction: "at_least" })).toBe(false);
    expect(keyResultMet({ current: 40, target: 40, direction: "at_least" })).toBe(true);
  });

  it("counts a ceiling as met while it is under it, and falls away as it climbs", () => {
    // Being under the ceiling is the whole job, so there is no partial credit for being far under it.
    expect(keyResultPercent({ current: 0, target: 40, direction: "at_most" })).toBe(100);
    expect(keyResultPercent({ current: 40, target: 40, direction: "at_most" })).toBe(100);
    expect(keyResultPercent({ current: 60, target: 40, direction: "at_most" })).toBe(50);
    expect(keyResultPercent({ current: 80, target: 40, direction: "at_most" })).toBe(0);
    expect(keyResultMet({ current: 40, target: 40, direction: "at_most" })).toBe(true);
    expect(keyResultMet({ current: 41, target: 40, direction: "at_most" })).toBe(false);
  });

  it("counts an exact number as met only on the number, and falls away on both sides", () => {
    // The board read "3 of 2" with a full bar and called it met, because at_least is happy with an overshoot.
    expect(keyResultMet({ current: 3, target: 2, direction: "exactly" })).toBe(false);
    expect(keyResultMet({ current: 2, target: 2, direction: "exactly" })).toBe(true);
    expect(keyResultMet({ current: 1, target: 2, direction: "exactly" })).toBe(false);
    expect(keyResultPercent({ current: 2, target: 2, direction: "exactly" })).toBe(100);
    expect(keyResultPercent({ current: 1, target: 2, direction: "exactly" })).toBe(50);
    expect(keyResultPercent({ current: 3, target: 2, direction: "exactly" })).toBe(50);
    expect(keyResultPercent({ current: 4, target: 2, direction: "exactly" })).toBe(0);
  });

  it("reads as reaching the target when a writer says nothing, which is what every number written before meant", () => {
    const parsed = KeyResultCreate.parse({
      metric: "Guide pages",
      unit: "count",
      target: 32,
      dueDate: "2027-01-01",
      kind: "lagging",
      basis: { kind: "boss", note: "You said thirty two" },
    });
    expect(parsed.direction).toBe("at_least");
  });
});

/**
 * A ceiling nobody has read is not met.
 *
 * `current` starts at zero and zero is under every ceiling, so one company's board opened on "1 of 9 numbers
 * at target" four minutes old, the one at target being "pages per battlecard, 0, under 1" with no battlecard
 * in existence, on a row that also read "Not measured".
 */
describe("keyResultMet, against a reading", () => {
  const ceiling = { current: 0, target: 1, direction: "at_most" as const };

  it("is not met while nobody has read it, whichever provenance the caller carries", () => {
    expect(keyResultMet({ ...ceiling, lastMeasuredAt: null })).toBe(false);
    expect(keyResultMet({ ...ceiling, latestProgress: null })).toBe(false);
  });

  it("is met once there is a reading", () => {
    expect(keyResultMet({ ...ceiling, lastMeasuredAt: "2026-10-26T00:00:00.000Z" })).toBe(true);
    expect(keyResultMet({ ...ceiling, latestProgress: { at: "2026-10-26T00:00:00.000Z" } })).toBe(true);
  });

  it("holds the same way for a target and an exact number", () => {
    expect(keyResultMet({ current: 40, target: 40, direction: "at_least", lastMeasuredAt: null })).toBe(false);
    expect(keyResultMet({ current: 40, target: 40, direction: "at_least", lastMeasuredAt: "2026-10-26T00:00:00.000Z" })).toBe(true);
    expect(keyResultMet({ current: 7, target: 7, direction: "exactly", lastMeasuredAt: null })).toBe(false);
  });

  /** A caller that says nothing about provenance is taken at its word, so the arithmetic callers still work. */
  it("answers the arithmetic alone when no provenance is given", () => {
    expect(keyResultMet(ceiling)).toBe(true);
    expect(keyResultMeasured({})).toBe(true);
  });
});
