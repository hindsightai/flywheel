import { screen, within } from "@testing-library/react";
import { company } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { aGoal, outcomeIds } from "../../../src/components/teams/outcome-fixtures";
import { GoalTiles } from "../../../src/components/teams/goal-tiles";

const units = new Map([["video-views", { name: "Video views", unit: "count" as const }]]);
const pace = (status: "on-pace" | "behind" | "far-behind" | "no-data") => ({ ...aGoal().pace!, status });

describe("GoalTiles (PRD 5.2, Task L1)", () => {
  it("shows the measure, current against target, the end day, the status in words and the hypothesis", () => {
    renderWithProviders(<GoalTiles goals={[aGoal()]} measures={units} />, { company: company() });
    const tile = screen.getByTestId("goal-tile");
    expect(tile).toHaveTextContent("Video views");
    expect(tile).toHaveTextContent("9,000 of 20,000");
    expect(tile).toHaveTextContent("Ends 31 Dec 2026");
    expect(tile).toHaveTextContent("On pace");
    expect(tile).toHaveTextContent("Hypothesis: Household names");
  });

  it("says each status in words", () => {
    const goals = (["behind", "far-behind", "no-data"] as const).map((status, n) => aGoal({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b0${n}`, pace: pace(status) }));
    renderWithProviders(<GoalTiles goals={goals} measures={units} />, { company: company() });
    expect(screen.getAllByTestId("goal-status").map((node) => node.textContent)).toEqual(["Behind", "Far behind", "Too few readings"]);
  });

  it("a proposed goal says it waits for your approval, with a link to the request", () => {
    renderWithProviders(<GoalTiles goals={[aGoal({ id: outcomeIds.proposedGoal, status: "proposed", pace: null, request: { id: outcomeIds.request, taskIdentifier: "VIDEO-12" } })]} measures={units} />, { company: company() });
    const tile = screen.getByTestId("goal-tile");
    expect(within(tile).getByRole("link", { name: "Waits for your approval" })).toHaveAttribute("href", "/c/acme/tasks/VIDEO-12");
    expect(tile).toHaveTextContent("5,000 of 20,000");
  });
});
