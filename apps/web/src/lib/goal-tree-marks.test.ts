import type { GoalTreeNode, KeyResultSummary } from "@hindsight-os/shared";
import { allKeyResults, keyResultMarks, nobodyOwnsAnything } from "./goal-tree-marks";

const kr = (id: string, owner: KeyResultSummary["owner"] = null, lastMeasuredAt: string | null = null) => ({ id, owner, lastMeasuredAt }) as KeyResultSummary;
const node = (keyResults: KeyResultSummary[], children: GoalTreeNode[] = []) => ({ keyResults, children }) as GoalTreeNode;
const agent = { kind: "agent" as const, id: "a1" };

describe("allKeyResults", () => {
  it("finds the numbers on every leaf, however deep", () => {
    const tree = [node([kr("1")], [node([kr("2")], [node([kr("3")])])]), node([kr("4")])];
    expect(allKeyResults(tree).map((row) => row.id)).toEqual(["1", "2", "3", "4"]);
  });

  it("answers nothing for a tree with no numbers", () => {
    expect(allKeyResults([node([], [node([])])])).toEqual([]);
  });
});

describe("nobodyOwnsAnything", () => {
  it("is true while every number on the tree is unowned", () => {
    expect(nobodyOwnsAnything([node([kr("1")], [node([kr("2")])])])).toBe(true);
  });

  it("is false as soon as one number has an owner, however deep it sits", () => {
    expect(nobodyOwnsAnything([node([kr("1")], [node([kr("2", agent)])])])).toBe(false);
  });

  /** An empty tree is not a board waiting for a team; there is nothing to say a sentence about. */
  it("is false for a tree with no numbers at all", () => {
    expect(nobodyOwnsAnything([])).toBe(false);
    expect(nobodyOwnsAnything([node([])])).toBe(false);
  });
});

describe("keyResultMarks", () => {
  it("marks nothing on an unowned row before the team is hired", () => {
    expect(keyResultMarks(kr("1"), false)).toEqual({ noOwner: false, neverMeasured: false });
  });

  it("marks an unowned row once the team exists, and says nothing about its reading", () => {
    expect(keyResultMarks(kr("1"), true)).toEqual({ noOwner: true, neverMeasured: false });
  });

  it("marks an owned row that nobody has read, which is the case where the words mean what they say", () => {
    expect(keyResultMarks(kr("1", agent), true)).toEqual({ noOwner: false, neverMeasured: true });
  });

  it("marks nothing on an owned row that has a reading", () => {
    expect(keyResultMarks(kr("1", agent, "2026-10-26T12:00:00.000Z"), true)).toEqual({ noOwner: false, neverMeasured: false });
  });
});
