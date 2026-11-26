import { RemovalPreview } from "../../src/api/removal";

const PREVIEW = {
  name: "Publish long-form content",
  agents: 3,
  openTasks: 2,
  closedTasks: 5,
  routines: 1,
  measures: 4,
  rules: 2,
  documents: 6,
  memoryDocuments: 12,
  toolsToOrganization: ["GitHub"],
};

describe("RemovalPreview", () => {
  it("takes the counts and the tools that go back to the organization", () => {
    expect(RemovalPreview.parse(PREVIEW)).toEqual(PREVIEW);
  });

  it("refuses a negative count and a count that is not a whole number", () => {
    expect(RemovalPreview.safeParse({ ...PREVIEW, agents: -1 }).success).toBe(false);
    expect(RemovalPreview.safeParse({ ...PREVIEW, routines: 1.5 }).success).toBe(false);
  });

  it("refuses a preview with no name", () => {
    const { name: _name, ...rest } = PREVIEW;
    expect(RemovalPreview.safeParse(rest).success).toBe(false);
  });
});
