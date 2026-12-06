import { screen, within } from "@testing-library/react";
import { company } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { aHypothesis } from "../../../src/components/teams/outcome-fixtures";
import { HypothesesList } from "../../../src/components/teams/hypotheses-list";

describe("HypothesesList (PRD 5.2, Task L1)", () => {
  it("groups the hypotheses by status, testing first, and shows the decision of a decided one", () => {
    const list = [
      aHypothesis({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c01", title: "Short titles", status: "held", decision: "Views rose by 40 percent.", decidedOn: "2026-10-15" }),
      aHypothesis({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c02", title: "Household names", status: "testing" }),
      aHypothesis({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c03", title: "Long intros", status: "testing" }),
    ];
    renderWithProviders(<HypothesesList hypotheses={list} />, { company: company() });
    const groups = screen.getAllByTestId("hypothesis-group");
    expect(groups.map((group) => group.getAttribute("data-status"))).toEqual(["testing", "held"]);
    expect(within(groups[0]!).getByText("Testing")).toBeInTheDocument();
    expect(within(groups[0]!).getAllByTestId("hypothesis-row")).toHaveLength(2);
    expect(groups[1]).toHaveTextContent("Views rose by 40 percent.");
  });

  it("shows the prediction and distinguishes the expected date from a scheduled test review", () => {
    const row = aHypothesis({ status: "proposed", evidence: [{ kind: "finding", ref: "baseline", note: "Earlier work averaged 400 views." }] });
    const progress = {
      businessFunctionId: row.businessFunctionId, from: "2026-10-01", to: "2026-11-01", choice: null,
      measures: [], changes: [], northStar: null, goals: [], hypotheses: [row], nextStartsAt: null,
      latestStrategyReview: { identifier: "VIDEO-20" }, runningHypothesisTests: [],
    };
    renderWithProviders(<HypothesesList hypotheses={[row]} progress={progress} />, { company: company() });
    expect(screen.getByText("Ideas to test")).toBeInTheDocument();
    expect(screen.getByText(/Expected by/)).toBeInTheDocument();
    expect(screen.getByText("No active test or goal linked")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /latest strategy review/ })).toHaveAttribute("href", expect.stringContaining("/tasks/VIDEO-20"));
    expect(screen.getByText(/Earlier work averaged 400 views/)).toBeInTheDocument();
  });

  it("surfaces a linked running test even when the original proposal still says proposed", () => {
    const row = aHypothesis({ status: "proposed" });
    renderWithProviders(<HypothesesList hypotheses={[row]} compactIdeas progress={{
      businessFunctionId: row.businessFunctionId, from: "2026-11-01", to: "2026-11-30", choice: null,
      measures: [], changes: [], northStar: null, goals: [], hypotheses: [row], nextStartsAt: null,
      runningHypothesisTests: [{ hypothesisId: row.id, title: "Compare the opening lines", reviewOn: "2026-11-18" }],
    }} />, { company: company() });
    expect(screen.getByTestId("hypothesis-group")).toHaveAttribute("data-status", "testing");
    expect(screen.getByText(/Compare the opening lines/)).toBeVisible();
    expect(screen.getByText(/Expected by/)).toBeVisible();
    expect(screen.queryByText("Ideas to test")).toBeNull();
  });

  it("says when the team has no hypothesis", () => {
    renderWithProviders(<HypothesesList hypotheses={[]} />, { company: company() });
    expect(screen.getByTestId("hypotheses")).toHaveTextContent("No hypothesis yet.");
  });
});
