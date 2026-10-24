import { KeyResultCreate, KeyResultPatch, KeyResultProgressCreate, KeyResultSummary } from "./key-results";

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
    const summary = { id: ID, metric: "Watch hours", unit: "count", kind: "gate", current: 1200, target: 4000, dueDate: "2027-04-01", unmeasured: true, stale: false };
    expect(KeyResultSummary.parse(summary).unmeasured).toBe(true);
    const { stale: _stale, ...noStale } = summary;
    expect(KeyResultSummary.safeParse(noStale).success).toBe(false);
  });
});
