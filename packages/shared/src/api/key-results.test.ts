import { KeyResultCreate, KeyResultPatch } from "./key-results";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("KeyResultCreate", () => {
  it("defaults current to 0 and keeps the rest", () => {
    expect(KeyResultCreate.parse({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01" })).toEqual({
      metric: "Subscribers",
      unit: "count",
      current: 0,
      target: 1000,
      dueDate: "2027-04-01",
    });
  });

  it("rejects a target of zero: a key result has a number to reach", () => {
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: 0, dueDate: "2027-04-01" }).success).toBe(false);
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: -5, dueDate: "2027-04-01" }).success).toBe(false);
  });

  it("rejects a create without a due date, or with a datetime where a date belongs", () => {
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: 1000 }).success).toBe(false);
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01T00:00:00Z" }).success).toBe(false);
  });

  it("rejects an unknown unit and an empty metric", () => {
    expect(KeyResultCreate.safeParse({ metric: "Subscribers", unit: "miles", target: 1, dueDate: "2027-04-01" }).success).toBe(false);
    expect(KeyResultCreate.safeParse({ metric: "   ", unit: "count", target: 1, dueDate: "2027-04-01" }).success).toBe(false);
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
});
