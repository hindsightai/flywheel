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

/**
 * A zero nobody has read is not a result.
 *
 * One company's board read 4 of 7 for hours when it was really 6 of 7: two numbers were already earned and
 * nobody had typed them in. Nothing on the row told the Boss which zeros were work and which were silence.
 */
it("marks a number nobody has ever read, and leaves a measured one alone", () => {
  // The same tree, with the first number never read and the second read this morning. Both are owned, because
  // "nobody has read this" only means anything once somebody's job it is.
  const owner = { kind: "agent" as const, id: ids.writer };
  const marked = roots().map((root) => ({
    ...root,
    children: root.children.map((child) => ({
      ...child,
      keyResults: child.keyResults.map((kr, i) => ({ ...kr, owner, lastMeasuredAt: i === 0 ? null : "2026-10-26T12:00:00.000Z" })),
      children: child.children.map((leaf) => ({ ...leaf, keyResults: leaf.keyResults.map((kr) => ({ ...kr, owner, lastMeasuredAt: null })) })),
    })),
  }));
  render(<GoalTree roots={marked} slug="acme" />);
  const leaf = screen.getByRole("link", { name: "Earn a place in the Partner Programme" }).closest("li") as HTMLLIElement;
  const rows = within(leaf).getAllByTestId("tree-key-result");
  expect(within(rows[0]!).getByTestId("tree-never-measured")).toHaveTextContent("Not measured");
  // The second has a reading, so it carries no mark: its number is a result, whatever it says.
  expect(within(rows[1]!).queryByTestId("tree-never-measured")).toBeNull();
});

/**
 * Nobody's number is nobody's job.
 *
 * Five of six numbers on a live company reached target. The sixth read zero and had never been measured once,
 * because it had no owner. The board said "Not measured", which reads as "nobody has counted it yet" and sends
 * the Boss to ask for a count. The real answer was that nobody was ever going to.
 */
it("marks a number nobody owns, separately from one nobody has counted", () => {
  const marked = roots().map((root) => ({
    ...root,
    children: root.children.map((child) => ({
      ...child,
      keyResults: child.keyResults.map((kr, i) => ({ ...kr, owner: i === 0 ? null : { kind: "agent" as const, id: ids.writer }, lastMeasuredAt: "2026-10-26T12:00:00.000Z" })),
      children: child.children.map((leaf) => ({ ...leaf, keyResults: [] })),
    })),
  }));
  render(<GoalTree roots={marked} slug="acme" />);
  const leaf = screen.getByRole("link", { name: "Earn a place in the Partner Programme" }).closest("li") as HTMLLIElement;
  const rows = within(leaf).getAllByTestId("tree-key-result");
  expect(within(rows[0]!).getByTestId("tree-no-owner")).toHaveTextContent("No owner");
  // Both rows have been counted, so neither carries the measurement mark: the two say different things.
  expect(within(rows[0]!).queryByTestId("tree-never-measured")).toBeNull();
  expect(within(rows[1]!).queryByTestId("tree-no-owner")).toBeNull();
});

/**
 * Eighteen warnings on a two-minute-old board: nine "Not measured" and nine "No owner", on a tree where both
 * were the expected state. Nobody owns a number until the Boss approves a team, and nothing is measured until
 * somebody owns it. A warning that is true of every row says nothing about any row.
 */
describe("a board that is still waiting for its team", () => {
  const unowned = () =>
    roots().map((root) => ({
      ...root,
      children: root.children.map((child) => ({
        ...child,
        keyResults: child.keyResults.map((kr) => ({ ...kr, owner: null, lastMeasuredAt: null })),
        children: child.children.map((leaf) => ({ ...leaf, keyResults: leaf.keyResults.map((kr) => ({ ...kr, owner: null, lastMeasuredAt: null })) })),
      })),
    }));

  it("says it once at the top and marks no row, while nobody owns anything", () => {
    render(<GoalTree roots={unowned()} slug="acme" />);
    expect(screen.getByTestId("tree-waiting-for-team")).toHaveTextContent("Nobody owns these numbers yet. Approve a team and each owner starts on theirs.");
    expect(screen.queryAllByTestId("tree-no-owner")).toHaveLength(0);
    expect(screen.queryAllByTestId("tree-never-measured")).toHaveLength(0);
  });

  it("marks the rows again as soon as one number has an owner, and drops the sentence", () => {
    const [first, ...rest] = unowned();
    const hired = [
      {
        ...first!,
        children: first!.children.map((child, index) => (index > 0 ? child : { ...child, keyResults: child.keyResults.map((kr, i) => (i > 0 ? kr : { ...kr, owner: { kind: "agent" as const, id: ids.writer } })) })),
      },
      ...rest,
    ];
    render(<GoalTree roots={hired} slug="acme" />);
    expect(screen.queryByTestId("tree-waiting-for-team")).toBeNull();
    // The one owned row is marked as unread; every row still without an owner is marked as such.
    expect(screen.getAllByTestId("tree-never-measured")).toHaveLength(1);
    expect(screen.getAllByTestId("tree-no-owner").length).toBeGreaterThan(0);
  });
});
