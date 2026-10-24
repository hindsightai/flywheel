import { Assumption, AssumptionCreate, AssumptionResolve, AssumptionStatus } from "./assumptions";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const NOW = "2026-10-24T12:00:00.000Z";

describe("AssumptionCreate", () => {
  it("takes a statement on its own, and the task that will settle it when there is one", () => {
    expect(AssumptionCreate.parse({ statement: "Runners will watch a twelve-minute gear review to the end" })).toEqual({
      statement: "Runners will watch a twelve-minute gear review to the end",
    });
    expect(AssumptionCreate.parse({ statement: "Gear affiliates pay four percent", testTaskId: ID }).testTaskId).toBe(ID);
  });

  it("rejects an empty statement and a test task that is not an id", () => {
    expect(AssumptionCreate.safeParse({ statement: "  " }).success).toBe(false);
    expect(AssumptionCreate.safeParse({ statement: "x", testTaskId: "task-1" }).success).toBe(false);
  });
});

describe("AssumptionResolve", () => {
  it("settles an assumption one way or the other, and refuses to leave it open", () => {
    expect(AssumptionResolve.parse({ status: "confirmed", findingId: ID })).toEqual({ status: "confirmed", findingId: ID });
    expect(AssumptionResolve.parse({ status: "refuted" })).toEqual({ status: "refuted" });
    expect(AssumptionResolve.safeParse({ status: "open" }).success).toBe(false);
  });
});

describe("AssumptionStatus", () => {
  it("keeps a refuted assumption as a state, not as a deletion", () => {
    expect(AssumptionStatus.options).toEqual(["open", "confirmed", "refuted"]);
  });
});

describe("Assumption", () => {
  it("reads back open with no test task and nothing that settled it", () => {
    const parsed = Assumption.parse({
      id: ID,
      companyId: ID,
      statement: "Runners will watch a twelve-minute gear review to the end",
      testTaskId: null,
      status: "open",
      resolvedByFindingId: null,
      raisedBy: { kind: "agent", id: ID },
      createdAt: NOW,
      resolvedAt: null,
    });
    expect(parsed.status).toBe("open");
    expect(parsed.resolvedAt).toBeNull();
  });
});
