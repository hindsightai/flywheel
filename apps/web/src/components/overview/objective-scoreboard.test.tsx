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
