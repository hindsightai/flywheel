import { GoalCreate, GoalPatch, GoalTree } from "./goals";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("GoalCreate", () => {
  it("defaults description, status, parent, owner, and target date", () => {
    expect(GoalCreate.parse({ title: "Launch video 1" })).toEqual({
      title: "Launch video 1",
      description: "",
      status: "active",
      parentGoalId: null,
      owner: null,
      targetDate: null,
    });
  });

  it("rejects a bad slug, a bad date, and a bad owner kind", () => {
    expect(GoalCreate.safeParse({ title: "x", slug: "Bad Slug" }).success).toBe(false);
    expect(GoalCreate.safeParse({ title: "x", targetDate: "2026-13-40" }).success).toBe(false);
    expect(GoalCreate.safeParse({ title: "x", targetDate: "2026-10-18T00:00:00Z" }).success).toBe(false);
    expect(GoalCreate.safeParse({ title: "x", owner: { kind: "robot", id: ID } }).success).toBe(false);
    expect(GoalCreate.safeParse({ title: "x", owner: { kind: "agent", id: ID }, targetDate: "2026-12-01" }).success).toBe(true);
  });
});

describe("GoalPatch", () => {
  it("requires at least one field, forbids the slug, and accepts null owner and parent", () => {
    expect(GoalPatch.safeParse({}).success).toBe(false);
    expect(GoalPatch.safeParse({ slug: "other" }).success).toBe(false);
    expect(GoalPatch.parse({ owner: null, parentGoalId: null })).toEqual({ owner: null, parentGoalId: null });
    expect(GoalPatch.parse({ status: "achieved" })).toEqual({ status: "achieved" });
  });
});

describe("GoalTree", () => {
  it("parses nested nodes", () => {
    const node = { id: ID, slug: "video-1", title: "Video 1", status: "active", targetDate: null };
    const tree = GoalTree.parse({ roots: [{ ...node, children: [{ ...node, slug: "script", children: [] }] }] });
    expect(tree.roots[0]?.children[0]?.slug).toBe("script");
  });
});
