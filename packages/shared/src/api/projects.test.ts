import { Project, ProjectCreate, ProjectPatch } from "./projects";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("ProjectCreate", () => {
  it("defaults summary, status, goal, lead, and dates, and validates the key", () => {
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations" })).toEqual({
      key: "OPS",
      name: "Operations",
      summary: "",
      status: "planned",
      goalId: null,
      keyResultId: null,
      lead: null,
      startDate: null,
      targetDate: null,
    });
    for (const bad of ["ops", "O", "OPERATIONS", "OP1"]) expect(ProjectCreate.safeParse({ key: bad, name: "x" }).success, bad).toBe(false);
  });
});

describe("ProjectPatch", () => {
  it("requires at least one field and forbids the key", () => {
    expect(ProjectPatch.safeParse({}).success).toBe(false);
    expect(ProjectPatch.safeParse({ key: "NEW" }).success).toBe(false);
    expect(ProjectPatch.parse({ status: "active", lead: { kind: "user", id: ID } })).toEqual({ status: "active", lead: { kind: "user", id: ID } });
  });

  /** P10b D11: a hire's first project is against the key result it owns, and the link can be taken off again. */
  it("sets and clears the key result a project is against", () => {
    expect(ProjectPatch.parse({ keyResultId: ID })).toEqual({ keyResultId: ID });
    expect(ProjectPatch.parse({ keyResultId: null })).toEqual({ keyResultId: null });
    expect(ProjectPatch.safeParse({ keyResultId: "kr-1" }).success).toBe(false);
  });
});

describe("Project", () => {
  it("round-trips the §5 shape with dates and a lead", () => {
    const p = Project.parse({
      id: ID,
      companyId: ID,
      key: "OPS",
      name: "Operations",
      summary: "",
      status: "active",
      pauseReason: null,
      goalId: null,
      keyResultId: null,
      lead: { kind: "agent", id: ID },
      startDate: "2026-10-01",
      targetDate: null,
      nextTaskNumber: 1,
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    });
    expect(p.lead?.kind).toBe("agent");
  });
});
