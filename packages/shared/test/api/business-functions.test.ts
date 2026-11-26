import { BusinessFunctionCreate, CommitmentUpsert, DeliverableField, DeliverableTypeCreate, FunctionTraits, NO_TRAITS, TRAIT_NAMES } from "../../src/api/business-functions";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("FunctionTraits", () => {
  it("names the seven traits and answers no to each by default", () => {
    expect(TRAIT_NAMES).toEqual(["reviewableOutput", "owedToAPerson", "hasStages", "waitsOutside", "hasWindow", "hasArms", "manyInstances"]);
    expect(Object.keys(NO_TRAITS).sort()).toEqual([...TRAIT_NAMES].sort());
    expect(Object.values(NO_TRAITS).every((value) => value === false)).toBe(true);
  });

  /** The artifact preset, as a solution declares it. Expanding the name is instantiation's job, not the shape's. */
  it("takes any subset of the seven and leaves the rest false", () => {
    expect(FunctionTraits.parse({ reviewableOutput: true, hasStages: true, owedToAPerson: true })).toEqual({
      ...NO_TRAITS,
      reviewableOutput: true,
      hasStages: true,
      owedToAPerson: true,
    });
  });
});

describe("DeliverableType", () => {
  it("takes the six field kinds and refuses anything else", () => {
    for (const kind of ["text", "number", "date", "money", "file", "boolean"]) {
      expect(DeliverableField.safeParse({ name: "duration-seconds", kind }).success, kind).toBe(true);
    }
    expect(DeliverableField.safeParse({ name: "duration-seconds", kind: "choice" }).success).toBe(false);
    // Part 4: a choice is a flag on a field, not a seventh kind. A field is no choice by default.
    expect(DeliverableField.parse({ name: "sha256" })).toEqual({ name: "sha256", kind: "text", required: false, identity: false, choice: false });
  });

  /** Run three filed a second Mem0 card. The identity field says which open card a new one replaces. */
  it("takes at most one identity field per type", () => {
    const fields = [
      { name: "competitor", identity: true },
      { name: "what-changed", identity: true },
    ];
    expect(DeliverableTypeCreate.safeParse({ key: "battlecard", label: "Battlecard", fields: fields.slice(0, 1) }).success).toBe(true);
    expect(DeliverableTypeCreate.safeParse({ key: "battlecard", label: "Battlecard", fields }).success).toBe(false);
  });

  /** Decision 3: the limit is the type's own. A type that names none leaves the deliverable ceiling in place. */
  it("defaults to a deliverable with no limit of its own", () => {
    expect(DeliverableTypeCreate.parse({ key: "short-video", label: "Short video" })).toEqual({
      key: "short-video",
      label: "Short video",
      fields: [],
      completedBy: null,
      deliverableMedia: null,
      maxBytes: null,
      needsDocument: null,
      isDeliverable: true,
      resultAfterHours: null,
    });
  });
});

describe("CommitmentUpsert", () => {
  it("takes the three timing shapes and leaves the fields the kind does not use null", () => {
    expect(CommitmentUpsert.parse({ kind: "clock_slot", times: ["10:00", "16:00"], timezone: "Europe/Lisbon", wipCap: 3 })).toEqual({
      kind: "clock_slot",
      times: ["10:00", "16:00"],
      timezone: "Europe/Lisbon",
      count: null,
      periodMinutes: null,
      withinMinutes: null,
      wipCap: 3,
    });
    expect(CommitmentUpsert.parse({ kind: "rate", count: 50, periodMinutes: 1440 })).toMatchObject({ count: 50, periodMinutes: 1440, times: [] });
    expect(CommitmentUpsert.safeParse({ kind: "hourly" }).success).toBe(false);
    for (const bad of ["8:00", "25:00", "18:60", "evening"]) expect(CommitmentUpsert.safeParse({ kind: "clock_slot", times: [bad] }).success, bad).toBe(false);
  });
});

describe("BusinessFunctionCreate", () => {
  it("needs a team, and starts setting up with no traits, no types and no promise", () => {
    expect(BusinessFunctionCreate.parse({ teamId: ID, name: "Example channel", slug: "example-channel" })).toEqual({
      teamId: ID,
      name: "Example channel",
      slug: "example-channel",
      solutionKey: "",
      status: "setting_up",
      pipelineId: null,
      traits: NO_TRAITS,
      deliverableTypes: [],
      commitment: null,
    });
    expect(BusinessFunctionCreate.safeParse({ name: "No team", slug: "no-team" }).success).toBe(false);
  });
});
