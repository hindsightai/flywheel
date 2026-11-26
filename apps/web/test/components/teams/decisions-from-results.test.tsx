import { screen, within } from "@testing-library/react";
import type { DecisionList, DecisionRow } from "@hindsight-os/shared";
import { company } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { DecisionsList } from "../../../src/components/teams/decisions-from-results";

const row = (overrides: Partial<DecisionRow> = {}): DecisionRow => ({
  kind: "goal",
  subjectId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8d01",
  title: "video-views to 20000 by 2026-10-31",
  decidedOn: "2026-10-31",
  decision: "met. Views doubled.",
  measureKey: "video-views",
  before: 9_000,
  after: 14_000,
  settled: true,
  effect: "helped",
  ...overrides,
});
const list = (items: DecisionRow[], over: Partial<DecisionList> = {}): DecisionList => ({ items, decisions: items.length, gains: items.filter((item) => item.effect === "helped").length, windowDays: 28, ...over });

describe("DecisionsList (PRD 4.11, Task L2)", () => {
  it("shows each decision with its date, kind, decision, and the north star before and after, with the effect", () => {
    renderWithProviders(<DecisionsList list={list([row()])} northStarName="Video views" unit="count" />, { company: company() });
    const [first] = screen.getAllByTestId("decision-row");
    expect(first).toHaveTextContent("31 Oct 2026");
    expect(first).toHaveTextContent("Goal");
    expect(first).toHaveTextContent("met. Views doubled.");
    expect(first).toHaveTextContent("Video views: 9,000 in the 28 days before, 14,000 in the 28 days after");
    expect(within(first!).getByTestId("decision-effect")).toHaveTextContent("Gain");
  });

  it("says not settled before the days after the decision settle", () => {
    renderWithProviders(<DecisionsList list={list([row({ kind: "team-test", settled: false, effect: null, after: 12_000 })])} northStarName="Video views" unit="count" />, { company: company() });
    expect(screen.getByTestId("decision-effect")).toHaveTextContent("Not settled");
    expect(screen.getByTestId("decision-row")).toHaveTextContent("Team test");
  });

  it("says too few readings when a settled row has no median before or after, and no direction only when both exist", () => {
    renderWithProviders(
      <DecisionsList
        list={list([row({ effect: null, before: null }), row({ subjectId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8d03", effect: null, after: null }), row({ subjectId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8d04", effect: null })])}
        northStarName="Video views"
        unit="count"
      />,
      { company: company() },
    );
    const effects = screen.getAllByTestId("decision-effect");
    expect(effects[0]).toHaveTextContent("Too few readings to compare.");
    expect(effects[1]).toHaveTextContent("Too few readings to compare.");
    expect(effects[2]).toHaveTextContent("No effect: the north star gives no direction");
  });

  it("gives the two counts: decisions, and decisions followed by a gain", () => {
    renderWithProviders(<DecisionsList list={list([row(), row({ subjectId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8d02", effect: "no-change" })])} northStarName="Video views" unit="count" />, { company: company() });
    expect(screen.getByTestId("decision-counts")).toHaveTextContent("1 of 2 decisions were followed by a gain in the north star.");
  });

  it("says when there is no decision yet", () => {
    renderWithProviders(<DecisionsList list={list([])} northStarName={null} unit="count" />, { company: company() });
    expect(screen.getByTestId("decisions")).toHaveTextContent("No decision from results yet.");
  });
});
