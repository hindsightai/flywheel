import { screen, waitFor, within } from "@testing-library/react";
import { api, company, ids, keyResult, keyResultSummary, measuredKeyResult } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ObjectiveScoreboard } from "./objective-scoreboard";

const base = api(`/companies/${ids.company}`);
const node = (keyResults: ReturnType<typeof keyResultSummary>[]) => ({
  id: ids.goal,
  slug: "become-the-channel",
  title: "Become the channel runners come back to",
  description: "",
  status: "active" as const,
  targetDate: null,
  keyResults,
  children: [],
});
const render = (keyResults: ReturnType<typeof keyResultSummary>[]) => {
  mockFetch([{ path: new RegExp("/goals/tree"), body: { roots: keyResults.length ? [node(keyResults)] : [] } }]);
  renderWithProviders(<ObjectiveScoreboard companyId={ids.company} slug="acme" />, { company: company() });
};

/**
 * Whether the company is winning, on the page the Boss opens first.
 *
 * The dashboard carried agent cards, spend, approvals and three charts of run activity. At a moment when five
 * of six numbers were at target it had no way to say so, and he had to open the objectives board and compare
 * twelve figures in his head.
 */
describe("ObjectiveScoreboard", () => {
  it("leads with how many numbers are at target, counting a ceiling as met while it is under", async () => {
    render([
      keyResultSummary(measuredKeyResult({ id: ids.keyResult1, metric: "Subscribers", current: 1000, target: 1000 })),
      keyResultSummary(measuredKeyResult({ id: ids.keyResult2, metric: "Page ceiling", current: 24, target: 40, direction: "at_most" })),
      keyResultSummary(measuredKeyResult({ id: ids.keyResult3, metric: "Watch hours", current: 10, target: 100 })),
    ]);
    expect(await screen.findByTestId("scoreboard-headline")).toHaveTextContent("2 of 3 numbers at target");
    // A ceiling reads as what it is, not as a target it has failed to reach.
    expect(screen.getAllByTestId("scoreboard-row")[1]).toHaveTextContent("24, under 40");
  });

  it("counts the numbers nobody has ever read, and marks each one", async () => {
    render([
      keyResultSummary(measuredKeyResult({ id: ids.keyResult1, metric: "Subscribers", current: 1000, target: 1000 })),
      keyResultSummary(keyResult({ id: ids.keyResult2, metric: "Citations", current: 0, target: 100, latestProgress: null })),
    ]);
    expect(await screen.findByText("1 never measured")).toBeInTheDocument();
    const rows = screen.getAllByTestId("scoreboard-row");
    expect(within(rows[1]!).getByText("Not measured")).toBeInTheDocument();
    expect(within(rows[0]!).queryByText("Not measured")).toBeNull();
  });

  it("shows nothing at all before there is an objective to score", async () => {
    render([]);
    // The tree has to have been fetched before "nothing rendered" means anything.
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/goals/tree"), expect.anything()));
    expect(screen.queryByTestId("objective-scoreboard")).toBeNull();
  });

  /**
   * The label beside a number names its sub-objective, and disappears when every row would carry the same one.
   *
   * It used to name the root objective, carried down the whole tree, so all seven rows on a live company read
   * "I want a printable field guide to edible seaweeds of the Pacific Northwest": seventy-three characters,
   * the widest thing on the row, identical on every row.
   */
  it("names the sub-objective a number serves, and says nothing when there is only one", async () => {
    const root = {
      ...node([]),
      title: "I want a printable field guide to edible seaweeds of the Pacific Northwest",
      children: [
        { ...node([keyResultSummary(measuredKeyResult({ id: ids.keyResult1, metric: "Species profiles", current: 8, target: 8 }))]), id: ids.childGoal, slug: "species", title: "Build reliable beginner species content" },
        { ...node([keyResultSummary(measuredKeyResult({ id: ids.keyResult2, metric: "Guide pages", current: 29, target: 30 }))]), id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f82", slug: "deliver", title: "Validate and deliver the printable guide" },
      ],
    };
    mockFetch([{ path: new RegExp("/goals/tree"), body: { roots: [root] } }]);
    renderWithProviders(<ObjectiveScoreboard companyId={ids.company} slug="acme" />, { company: company() });
    const rows = await screen.findAllByTestId("scoreboard-row");
    expect(rows[0]).toHaveTextContent("Build reliable beginner species content");
    expect(rows[1]).toHaveTextContent("Validate and deliver the printable guide");
    // Never the root: that is the heading, and it is the same on every row.
    expect(rows[0]).not.toHaveTextContent("printable field guide to edible seaweeds");
  });

  it("drops the sub-objective label when every number sits under the same one", async () => {
    render([
      keyResultSummary(measuredKeyResult({ id: ids.keyResult1, metric: "Species profiles", current: 8, target: 8 })),
      keyResultSummary(measuredKeyResult({ id: ids.keyResult2, metric: "Guide pages", current: 29, target: 30 })),
    ]);
    const rows = await screen.findAllByTestId("scoreboard-row");
    expect(rows[0]).not.toHaveTextContent("Become the channel runners come back to");
  });

  /**
   * A ceiling nobody has read is not at target.
   *
   * `current` starts at zero and zero is under every ceiling, so a live board opened on "1 of 9 numbers at
   * target" four minutes old, the one at target being "pages per battlecard, 0, under 1", green, with no
   * battlecard in existence, on a row that also read "Not measured".
   */
  it("does not count an unmeasured ceiling as at target", async () => {
    render([
      { ...keyResultSummary(measuredKeyResult({ id: ids.keyResult1, metric: "Pages per battlecard", direction: "at_most", current: 0, target: 1 })), lastMeasuredAt: null },
      { ...keyResultSummary(measuredKeyResult({ id: ids.keyResult2, metric: "Cards delivered", current: 0, target: 7 })), lastMeasuredAt: null },
    ]);
    expect(await screen.findByTestId("scoreboard-headline")).toHaveTextContent("0 of 2 numbers at target");
  });

  /**
   * Which way a number last moved.
   *
   * A number falling looks exactly like a regression and often is not. One company reported assets with
   * verified reuse rights at 100 percent, looked harder, and reported 29, because twelve of seventeen files
   * had only API-level licence confirmation. The board went from five of seven to four of seven, and that was
   * the company getting more honest rather than losing ground.
   */
  it("says a number fell and what it fell from, and says nothing when it has not moved", async () => {
    render([
      { ...keyResultSummary(measuredKeyResult({ id: ids.keyResult1, metric: "Reuse rights", current: 29, target: 100, unit: "%" })), previous: 100 },
      { ...keyResultSummary(measuredKeyResult({ id: ids.keyResult2, metric: "Species profiles", current: 8, target: 8 })), previous: 4 },
      { ...keyResultSummary(measuredKeyResult({ id: ids.keyResult3, metric: "Panels", current: 2, target: 2 })), previous: 2 },
    ]);
    const rows = await screen.findAllByTestId("scoreboard-row");
    expect(within(rows[0]!).getByTestId("scoreboard-moved")).toHaveTextContent("down from 100%");
    expect(within(rows[1]!).getByTestId("scoreboard-moved")).toHaveTextContent("up from 4");
    // Unchanged is not news, and a board of "no change" marks says nothing.
    expect(within(rows[2]!).queryByTestId("scoreboard-moved")).toBeNull();
  });
});
