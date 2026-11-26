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

  it("says when the team has no hypothesis", () => {
    renderWithProviders(<HypothesesList hypotheses={[]} />, { company: company() });
    expect(screen.getByTestId("hypotheses")).toHaveTextContent("No hypothesis yet.");
  });
});
