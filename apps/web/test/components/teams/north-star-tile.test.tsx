import { screen, within } from "@testing-library/react";
import { company } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { aNorthStar } from "../../../src/components/teams/outcome-fixtures";
import { NorthStarTile } from "../../../src/components/teams/north-star-tile";

const measures = new Map([
  ["video-views", { name: "Video views", unit: "count" as const }],
  ["watch-time", { name: "Watch time", unit: "percent" as const }],
]);

describe("NorthStarTile (PRD 5.2, Task L1)", () => {
  it("shows the statement, the measure, the current value, the trend and the done value with its day", () => {
    renderWithProviders(<NorthStarTile northStar={aNorthStar()} measures={measures} setHref="/settings" />, { company: company() });
    const tile = screen.getByTestId("north-star-tile");
    expect(tile).toHaveTextContent("The channel pays for itself.");
    expect(tile).toHaveTextContent("Video views");
    expect(tile).toHaveTextContent("9,000");
    expect(tile).toHaveTextContent("+120 a day");
    expect(tile).toHaveTextContent("Done at 100,000, about 1 Nov 2028 at this rate.");
  });

  it("says when the trend does not reach the done value, and when there is no trend", () => {
    renderWithProviders(<NorthStarTile northStar={aNorthStar({ values: { day: "2026-10-20", measures: [{ measureKey: "video-views", current: 9_000, trend: null }], projectedDoneOn: null } })} measures={measures} setHref="/settings" />, { company: company() });
    const tile = screen.getByTestId("north-star-tile");
    expect(tile).toHaveTextContent("Too few readings for a trend");
    expect(tile).toHaveTextContent("Done at 100,000. At this rate the team does not reach it.");
  });

  it("shows the body, and each measure in order with its own value and trend", () => {
    const northStar = aNorthStar({
      body: "For people who buy what the business sells.\n\nNo video that reads like an advert.",
      measureKeys: ["watch-time", "video-views"],
      doneValue: null,
      values: { day: "2026-10-20", measures: [{ measureKey: "watch-time", current: 41, trend: 0.5 }, { measureKey: "video-views", current: null, trend: null }], projectedDoneOn: null },
    });
    renderWithProviders(<NorthStarTile northStar={northStar} measures={measures} setHref="/settings" />, { company: company() });
    const tile = screen.getByTestId("north-star-tile");
    expect(tile).toHaveTextContent("For people who buy what the business sells.");
    expect(tile).toHaveTextContent("No video that reads like an advert.");
    const rows = within(tile).getAllByTestId("north-star-measure");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Watch time41%+0.5% a day");
    expect(rows[1]).toHaveTextContent("Video viewsNot read yetToo few readings for a trend");
  });

  it("with no north star, links to the function's settings to set one", () => {
    renderWithProviders(<NorthStarTile northStar={null} measures={new Map()} setHref="/c/acme/teams/video-production/settings/functions" />, { company: company() });
    expect(screen.getByRole("link", { name: "Set the north star" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/functions");
  });
});
