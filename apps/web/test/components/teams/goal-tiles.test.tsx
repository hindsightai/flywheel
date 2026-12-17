import { screen, within } from "@testing-library/react";
import { company } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { aGoal, outcomeIds } from "../../../src/components/teams/outcome-fixtures";
import { GoalTiles } from "../../../src/components/teams/goal-tiles";

const units = new Map([["video-views", { name: "Video views", unit: "count" as const }]]);

describe("GoalTiles (PRD 5.2, Task L1)", () => {
  it("shows the measure, current against target, the end day, the latest reading with its day and the hypothesis", () => {
    renderWithProviders(<GoalTiles goals={[aGoal()]} measures={units} />, { company: company() });
    const tile = screen.getByTestId("goal-tile");
    expect(tile).toHaveTextContent("Video views");
    expect(tile).toHaveTextContent("9,000 of 20,000");
    expect(tile).toHaveTextContent("Ends 31 Dec 2026");
    expect(screen.getByTestId("goal-latest-reading")).toHaveTextContent("Latest reading: 9,400 on Oct 20, 2026");
    expect(tile).toHaveTextContent("Hypothesis: Household names");
  });

  it("does not judge a goal: no tile says on pace, behind or far behind", () => {
    renderWithProviders(<GoalTiles goals={[aGoal({ current: 100, target: 20_000 })]} measures={units} />, { company: company() });
    expect(screen.getByTestId("goal-tile")).not.toHaveTextContent(/pace|behind|too few/i);
    expect(screen.queryByTestId("goal-status")).toBeNull();
  });

  it("marks a latest reading that is early, shows a yes/no reading as a word, and says when a goal has no reading", () => {
    const yesNo = new Map([["video-views", { name: "Page in the search index", unit: "yes_no" as const }]]);
    const goals = [
      aGoal({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b00", current: 0, target: 1, latestReading: { value: 1, readAt: "2026-10-20T09:00:00.000Z", early: true } }),
      aGoal({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b01", current: null, latestReading: null }),
    ];
    renderWithProviders(<GoalTiles goals={goals} measures={yesNo} />, { company: company() });
    const [first, second] = screen.getAllByTestId("goal-tile");
    expect(first).toHaveTextContent("no of yes");
    expect(first).toHaveTextContent("Latest reading: yes on Oct 20, 2026, an early reading");
    expect(second).toHaveTextContent("No reading yet");
  });

  it("a proposed goal says it waits for your approval, with a link to the request", () => {
    renderWithProviders(<GoalTiles goals={[aGoal({ id: outcomeIds.proposedGoal, status: "proposed", current: null, latestReading: null, request: { id: outcomeIds.request, taskIdentifier: "VIDEO-12" } })]} measures={units} />, { company: company() });
    const tile = screen.getByTestId("goal-tile");
    expect(within(tile).getByRole("link", { name: "Waits for your approval" })).toHaveAttribute("href", "/c/acme/tasks/VIDEO-12");
    expect(tile).toHaveTextContent("— of 20,000");
    expect(tile).toHaveTextContent("Starting value 5,000");
  });
});
