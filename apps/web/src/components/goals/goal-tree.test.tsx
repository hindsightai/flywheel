import { render, screen, within } from "@testing-library/react";
import { draftTree, draftTreeNumbers, ids, keyResultSummary } from "@/test/fixtures";
import { GoalTree } from "./goal-tree";

const roots = () => draftTree().roots;

describe("GoalTree", () => {
  it("hangs each leaf's numbers under it, with what the number is for and where it stands", () => {
    render(<GoalTree roots={roots()} slug="acme" />);
    const leaf = (screen.getByRole("link", { name: "Earn a place in the Partner Programme" }).closest("li") as HTMLLIElement) ?? null;
    const rows = within(leaf).getAllByTestId("tree-key-result");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Returning viewers per video");
    expect(rows[0]).toHaveTextContent("0 → 500");
    expect(rows[0]).toHaveTextContent("gate");
    expect(rows[1]).toHaveTextContent("0% → 55%");
    expect(rows[1]).toHaveTextContent("leading");
  });

  it("marks a number nobody is reading and one whose fact has moved, and nothing else", () => {
    render(<GoalTree roots={roots()} slug="acme" />);
    const deeper = screen.getByRole("link", { name: "Keep a week of videos in hand" }).closest("li") as HTMLLIElement;
    expect(within(deeper).getByTestId("tree-unmeasured")).toHaveTextContent("unmeasured");
    expect(within(deeper).getByTestId("tree-stale")).toHaveTextContent("stale");
    expect(screen.getAllByTestId("tree-unmeasured")).toHaveLength(1);
    expect(screen.getAllByTestId("tree-stale")).toHaveLength(1);
  });

  it("puts no numbers on an objective that has children: a parent is measured by its children", () => {
    render(<GoalTree roots={roots()} slug="acme" />);
    const root = screen.getByRole("link", { name: "Launch video 1" }).closest("li") as HTMLLIElement;
    const parent = screen.getByRole("link", { name: "Publish every week without fail" }).closest("li") as HTMLLIElement;
    // Three in the whole tree, all of them under leaves; the two parents carry none of their own.
    expect(within(root).getAllByTestId("tree-key-result")).toHaveLength(3);
    expect(within(parent).getAllByTestId("tree-key-result")).toHaveLength(1);
    expect(within(parent).getByTestId("tree-key-result")).toHaveTextContent("Videos published");
  });

  it("shows no key result list at all for a leaf nobody has put a number on", () => {
    const bare = draftTree().roots.map((root) => ({ ...root, children: root.children.map((child) => ({ ...child, keyResults: [], children: [] })) }));
    render(<GoalTree roots={bare} slug="acme" />);
    expect(screen.queryAllByTestId("tree-key-result")).toHaveLength(0);
    expect(screen.queryByRole("list", { name: "Key results" })).toBeNull();
  });

  it("reads the same summary the tree route carries, so the board and the goals page cannot disagree", () => {
    const first = draftTreeNumbers()[ids.childGoal]![0]!;
    expect(keyResultSummary(first)).toMatchObject({ id: first.id, metric: first.metric, kind: "gate", current: 0, target: 500, unmeasured: false, stale: false });
  });
});
