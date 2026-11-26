import { screen } from "@testing-library/react";
import { company } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { aNorthStar } from "../../../src/components/teams/outcome-fixtures";
import { NorthStarTile } from "../../../src/components/teams/north-star-tile";

const measure = { name: "Video views", unit: "count" as const };

describe("NorthStarTile (PRD 5.2, Task L1)", () => {
  it("shows the statement, the measure, the current value, the trend and the done value with its day", () => {
    renderWithProviders(<NorthStarTile northStar={aNorthStar()} measure={measure} setHref="/settings" />, { company: company() });
    const tile = screen.getByTestId("north-star-tile");
    expect(tile).toHaveTextContent("The channel pays for itself.");
    expect(tile).toHaveTextContent("Video views");
    expect(tile).toHaveTextContent("9,000");
    expect(tile).toHaveTextContent("+120 a day");
    expect(tile).toHaveTextContent("Done at 100,000, about 1 Nov 2028 at this rate.");
  });

  it("says when the trend does not reach the done value, and when there is no trend", () => {
    renderWithProviders(<NorthStarTile northStar={aNorthStar({ values: { day: "2026-10-20", current: 9_000, trend: null, projectedDoneOn: null } })} measure={measure} setHref="/settings" />, { company: company() });
    const tile = screen.getByTestId("north-star-tile");
    expect(tile).toHaveTextContent("Too few readings for a trend");
    expect(tile).toHaveTextContent("Done at 100,000. At this rate the team does not reach it.");
  });

  it("with no north star, links to the function's settings to set one", () => {
    renderWithProviders(<NorthStarTile northStar={null} measure={null} setHref="/c/acme/teams/video-production/settings/functions" />, { company: company() });
    expect(screen.getByRole("link", { name: "Set the north star" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/functions");
  });
});
