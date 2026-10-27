import { AgentProjectCreate, Project, ProjectCreate, ProjectPatch, ProjectScheduleKind } from "./projects";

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
      scheduleKind: "asap",
      parentProjectId: null,
      deliverable: "",
      deliverableArtifactId: null,
    });
    for (const bad of ["ops", "O", "OPERATIONS", "OP1"]) expect(ProjectCreate.safeParse({ key: bad, name: "x" }).success, bad).toBe(false);
  });

  /**
   * P10c R15. A person opens a project and fills it in later: the Boss made five of them by hand on the walk, and
   * refusing them now would be the shape telling him he had used his own product wrong.
   */
  it("still takes a key and a name alone, with no deliverable and no dates", () => {
    expect(ProjectCreate.safeParse({ key: "LFVP", name: "Launch the channel" }).success).toBe(true);
  });

  /** P10c R11: six hundred characters is a deliverable; more than that is a brief, and a brief belongs in the summary. */
  it("holds a deliverable of up to six hundred characters and refuses six hundred and one", () => {
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations", deliverable: "x".repeat(600) }).deliverable).toHaveLength(600);
    expect(ProjectCreate.safeParse({ key: "OPS", name: "Operations", deliverable: "x".repeat(601) }).success).toBe(false);
  });
});

/**
 * P10c R13, R14. What an agent must give to open a project.
 *
 * The Boss walked into four projects named after metrics, with no dates, no deliverable and twenty-eight tasks
 * between them. A project an agent opens is a bounded piece of work or it is a folder, so the shape asks for the
 * three fields that bound it rather than leaving them to the model's judgement.
 */
describe("AgentProjectCreate", () => {
  it("refuses a project with no deliverable and no start date, naming both fields", () => {
    const parsed = AgentProjectCreate.safeParse({ name: "Launch the channel", keyResultId: ID });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path.join(".")).sort()).toEqual(["deliverable", "startDate"]);
  });

  /**
   * R15 reversed on the Boss's call. An agent cannot know when a project ends: the team runs in minutes and the
   * world does not, so a required end date made the Chief invent a month, and the board then reported a date
   * nobody had chosen. R14 still holds wherever there is an end to check.
   */
  it("takes a project with no end date, and still refuses one that ends before it starts", () => {
    const open = AgentProjectCreate.parse({ name: "Launch the channel", deliverable: "A live channel and video one", startDate: "2026-10-24" });
    expect(open.targetDate).toBeNull();
    const backwards = AgentProjectCreate.safeParse({ name: "Launch the channel", deliverable: "A live channel", startDate: "2026-10-24", targetDate: "2026-10-23", scheduleKind: "by_date" });
    expect(backwards.success).toBe(false);
    expect(backwards.error?.issues.map((issue) => issue.path.join("."))).toEqual(["targetDate"]);
  });

  it("takes a deliverable, both dates, and an optional parent, and leaves the key for the server to derive", () => {
    expect(AgentProjectCreate.parse({ name: "Launch the channel", deliverable: "A live channel and video one", startDate: "2026-10-24", targetDate: "2026-11-21", scheduleKind: "by_date" })).toEqual({
      name: "Launch the channel",
      summary: "",
      deliverable: "A live channel and video one",
      startDate: "2026-10-24",
      targetDate: "2026-11-21",
      scheduleKind: "by_date",
      goalId: null,
      keyResultId: null,
      parentProjectId: null,
      leadAgentId: null,
    });
  });

  /** R14: a project that ends before it starts is not a date mistake the Boss should have to find on the page. */
  it("refuses a target date before the start date, and allows the two to be the same day", () => {
    const dates = (startDate: string, targetDate: string) => AgentProjectCreate.safeParse({ name: "Ship it", deliverable: "The thing", startDate, targetDate, scheduleKind: "by_date" });
    expect(dates("2026-10-24", "2026-10-23").success).toBe(false);
    expect(dates("2026-10-24", "2026-10-23").error?.issues[0]?.path.join(".")).toBe("targetDate");
    expect(dates("2026-10-24", "2026-10-24").success).toBe(true);
  });

  /** A blank deliverable is the same folder the Boss walked into, so whitespace alone is refused like an absent field. */
  it("refuses a blank deliverable and one over six hundred characters", () => {
    const withDeliverable = (deliverable: string) => AgentProjectCreate.safeParse({ name: "Ship it", deliverable, startDate: "2026-10-24", targetDate: "2026-11-21", scheduleKind: "by_date" });
    expect(withDeliverable("   ").success).toBe(false);
    expect(withDeliverable("x".repeat(601)).success).toBe(false);
    expect(withDeliverable("x".repeat(600)).success).toBe(true);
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

  /** P10c R9, R11, R12: the three new fields are editable, so a project opened before the phase can be given an end. */
  it("sets the parent, the deliverable and the artifact that satisfies it, and clears the two ids again", () => {
    expect(ProjectPatch.parse({ parentProjectId: ID, deliverable: "The ranked topic list", deliverableArtifactId: ID })).toEqual({
      parentProjectId: ID,
      deliverable: "The ranked topic list",
      deliverableArtifactId: ID,
    });
    expect(ProjectPatch.parse({ parentProjectId: null, deliverableArtifactId: null })).toEqual({ parentProjectId: null, deliverableArtifactId: null });
    expect(ProjectPatch.safeParse({ deliverable: "x".repeat(601) }).success).toBe(false);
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
      scheduleKind: "asap",
      parentProjectId: null,
      deliverable: "",
      deliverableArtifactId: null,
      nextTaskNumber: 1,
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    });
    expect(p.lead?.kind).toBe("agent");
  });

  /** P10c R9, R11, R12: the row the Boss reads says what this project hands over, and what it is part of. */
  it("carries a parent, a deliverable, and the artifact that satisfies it", () => {
    const p = Project.parse({
      id: ID,
      companyId: ID,
      key: "PTB",
      name: "Pitch the ten brands",
      summary: "",
      status: "active",
      pauseReason: null,
      goalId: null,
      keyResultId: null,
      lead: null,
      startDate: "2026-10-24",
      targetDate: "2026-11-21",
      scheduleKind: "by_date",
      parentProjectId: ID,
      deliverable: "Ten pitches sent and three replies read",
      deliverableArtifactId: ID,
      nextTaskNumber: 1,
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    });
    expect(p.deliverable).toBe("Ten pitches sent and three replies read");
    expect(p.parentProjectId).toBe(ID);
    expect(p.deliverableArtifactId).toBe(ID);
  });
});

/**
 * D5. Most projects in this product have no outside day. The team runs in minutes and finishes the scope as fast
 * as it can, and the row used to show that as an empty date cell. The kind says it in a word the Boss can read.
 */
describe("ProjectScheduleKind", () => {
  it("defaults a created project to asap on both doors", () => {
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations" }).scheduleKind).toBe("asap");
    expect(AgentProjectCreate.parse({ name: "Ship it", deliverable: "The thing", startDate: "2026-10-24" }).scheduleKind).toBe("asap");
  });

  it("takes by_date with the day the world fixed, and recurring for work that repeats", () => {
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations", scheduleKind: "by_date", targetDate: "2026-12-01" }).scheduleKind).toBe("by_date");
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations", scheduleKind: "recurring" }).scheduleKind).toBe("recurring");
    expect(ProjectCreate.safeParse({ key: "OPS", name: "Operations", scheduleKind: "whenever" }).success).toBe(false);
  });

  /**
   * The agent door refuses the contradiction. This is the door that invented a month on the walk, and a project
   * that says asap and carries a day has told the Boss two different things about the same work.
   */
  it("refuses a target date on an asap schedule at the agent door, naming the date", () => {
    const parsed = AgentProjectCreate.safeParse({ name: "Ship it", deliverable: "The thing", startDate: "2026-10-24", targetDate: "2026-11-21" });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path.join("."))).toContain("targetDate");
  });

  it("takes a target date at the agent door when the schedule says by_date", () => {
    const parsed = AgentProjectCreate.parse({ name: "Ship it", deliverable: "The thing", startDate: "2026-10-24", targetDate: "2026-11-21", scheduleKind: "by_date" });
    expect(parsed).toMatchObject({ scheduleKind: "by_date", targetDate: "2026-11-21" });
  });

  /**
   * The Boss's door takes any pair he likes. He is looking at the project, and a product that refuses his own
   * date has told him he used it wrong. The asymmetry is the point: the rule holds where a model calls.
   */
  it("takes a target date on an asap project through the person's door, and through a patch", () => {
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations", targetDate: "2026-12-01" })).toMatchObject({ scheduleKind: "asap", targetDate: "2026-12-01" });
    expect(ProjectPatch.parse({ scheduleKind: "asap" })).toEqual({ scheduleKind: "asap" });
    expect(ProjectPatch.parse({ name: "Ops" })).toEqual({ name: "Ops" });
  });
});
