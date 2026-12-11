import { screen, waitFor, within } from "@testing-library/react";
import type { KpiReading, Measure, ReportSource } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { functionIds, kpi, kpiIds, kpiReading, measure, measureIds, youtubeMeasures, youtubeReadings } from "@/components/teams/test-fixtures";
import { KpiTiles } from "../../../src/components/teams/kpi-tiles";

const render = (readings: KpiReading[], measures: Measure[], published?: number, onlyRead?: boolean) => {
  mockFetch([
    { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/kpis`), body: { items: readings } },
    { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/measures`), body: { items: measures } },
  ]);
  return renderWithProviders(<KpiTiles functionId={functionIds.shorts} published={published} onlyRead={onlyRead} />, { company: company() });
};

/** One reading of video views, read by `source` at 11:45 UTC on 28 October 2026. */
const readBy = (source: ReportSource, from = "YouTube Studio"): KpiReading =>
  kpiReading({ from, reading: { value: 22_140, readAt: "2026-10-28T11:45:00.000Z", source, verified: source !== "agent", factCount: 1 } });

describe("KpiTiles", () => {
  it("shows the value, the target and the time it was read", async () => {
    render([kpiReading({ kpi: kpi({ target: 25_000 }), reading: { value: 22_140, readAt: "2026-10-28T11:45:00.000Z", source: "browser", verified: true, factCount: 1 } })], [measure()]);
    const tile = await screen.findByTestId("kpi-tile");
    expect(within(tile).getByText("Video views")).toBeInTheDocument();
    expect(within(tile).getByText("22,140")).toBeInTheDocument();
    expect(within(tile).getByText("Target 25,000")).toBeInTheDocument();
    expect(within(tile).getByText("Read from the YouTube Studio page at Oct 28, 2026, 11:45 AM.")).toBeInTheDocument();
  });

  it("shows the day the target is due", async () => {
    render([kpiReading({ kpi: kpi({ target: 1_000, targetBy: "2027-02-01", baseline: 631, baselineAt: "2026-11-07" }), reading: { value: 700, readAt: "2026-11-09T11:45:00.000Z", source: "browser", verified: true, factCount: 1 } })], [measure()]);
    const tile = await screen.findByTestId("kpi-tile");
    expect(within(tile).getByText("Target 1,000 by 1 Feb 2027")).toBeInTheDocument();
  });

  /** Four sources, four sentences. Each one names the act that supplied the number. An agent's own measure names no source: Task 11. */
  it.each<[ReportSource, string, string]>([
    ["connector", "YouTube Studio", "Read from YouTube Studio at Oct 28, 2026, 11:45 AM."],
    ["browser", "YouTube Studio", "Read from the YouTube Studio page at Oct 28, 2026, 11:45 AM."],
    ["count", "video rows", "Counted at Oct 28, 2026, 11:45 AM."],
    ["agent", "YouTube Studio", "An agent reported it at Oct 28, 2026, 11:45 AM."],
  ])("names what a %s read, and when", async (source, from, line) => {
    render([readBy(source, from)], [measure({ source, from, origin: source === "browser" ? "https://studio.youtube.com" : null })]);
    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  /** Spec section 6.2 rule 1: nothing read, no number, and the line names what would fill it. */
  it("says a number has never been read and names what would fill it", async () => {
    render(youtubeReadings(), youtubeMeasures());
    const tiles = await screen.findAllByTestId("kpi-tile");
    expect(tiles).toHaveLength(3);
    expect(within(tiles[0]!).getByText("Never read")).toBeInTheDocument();
    expect(within(tiles[0]!).getByText("Never read. The team reads the YouTube Studio page to fill it.")).toBeInTheDocument();
    expect(within(tiles[2]!).getByText("Never counted yet.")).toBeInTheDocument();
    // Never zero. A nought is a number somebody could act on.
    expect(screen.queryByText("0")).toBeNull();
  });

  /** Task 9: the dashboard card shows a number only when something read it. */
  it("leaves out a number nothing read when asked for read numbers only", async () => {
    const [, watched] = youtubeReadings();
    render([readBy("browser"), watched!], youtubeMeasures(), undefined, true);
    const tiles = await screen.findAllByTestId("kpi-tile");
    expect(tiles).toHaveLength(1);
    expect(within(tiles[0]!).getByText("22,140")).toBeInTheDocument();
    expect(screen.queryByText(/Never read/)).toBeNull();
  });

  /**
   * Task 6.3: the published count needs no reading. The screen holds the published work items already.
   *
   * A tile that said "Never counted" beside "3 published" contradicted the card it sat on.
   */
  it("shows the published count on a count tile that has no reading", async () => {
    const published = measure({ key: "battlecards-published", name: "Battlecards published", sourceBinding: { capability: "publications_confirmed" }, source: "count", from: "battlecard rows", origin: null, readAtClock: null });
    render([kpiReading({ kpi: kpi({ key: "battlecards-published", name: "Battlecards published" }), measureKey: "battlecards-published", from: "battlecard rows" })], [published], 3);
    const tile = await screen.findByTestId("kpi-tile");
    expect(within(tile).getByText("3")).toBeInTheDocument();
    expect(within(tile).getByText("Counted from the published work.")).toBeInTheDocument();
    expect(within(tile).queryByText(/Never counted/)).toBeNull();
  });

  it("marks a number an agent supplied, and says the page did not supply it", async () => {
    render([readBy("agent")], [measure()]);
    const tile = await screen.findByTestId("kpi-tile");
    // One account of the number: who reported it, then what nothing proved. Never "an agent read YouTube Studio".
    expect(within(tile).getByText("An agent reported it at Oct 28, 2026, 11:45 AM.")).toBeInTheDocument();
    expect(screen.getByTestId("kpi-unverified")).toHaveTextContent("Nothing proved it came from YouTube Studio.");
    expect(tile).not.toHaveTextContent(/read YouTube Studio/);
  });

  /** The same number from a measure an agent reads. Nothing checked it, and the mark claims no source. */
  it("marks an agent's own number, and names no other source", async () => {
    render([readBy("agent")], [measure({ source: "agent", origin: null })]);
    expect(await screen.findByTestId("kpi-unverified")).toHaveTextContent("Nothing checked it.");
  });

  /** Task 11: a measure an agent reads holds the agent's instructions. The tile does not show them. */
  it("names no instructions on a number from a measure an agent reads", async () => {
    const how = "Battlecard release records; read after each release. Use server counts when supplied.";
    render([readBy("agent", how)], [measure({ source: "agent", from: how, origin: null })]);
    const tile = await screen.findByTestId("kpi-tile");
    expect(within(tile).getByText("An agent reported it at Oct 28, 2026, 11:45 AM.")).toBeInTheDocument();
    expect(tile).not.toHaveTextContent(/release records/);
  });

  /** A count whose own facts came from our rows, resting on a measure nothing has read. */
  it("marks a count whose own dependency is unverified", async () => {
    const reading = kpiReading({
      kpi: kpi({ id: kpiIds.engaged, key: "engaged-views", name: "Engaged views", measureId: measureIds.engaged, dependsOn: ["video-views"] }),
      from: "video rows",
      reading: { value: 12_200, readAt: "2026-10-28T11:45:00.000Z", source: "count", verified: false, factCount: 3 },
    });
    render([reading], [measure({ id: measureIds.engaged, key: "engaged-views", name: "Engaged views", source: "count", from: "video rows", origin: null })]);
    expect(await screen.findByTestId("kpi-unverified")).toHaveTextContent("A number this one rests on is an agent's word, or nothing has read it.");
  });

  it("leaves no mark on a number a page or a connector supplied", async () => {
    render([readBy("browser")], [measure()]);
    expect(await screen.findByText("22,140")).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-unverified")).toBeNull();
  });

  /** The measures endpoint names what a function reports before a KPI row exists. */
  it("names what the function reports when it has no KPI yet", async () => {
    render([], youtubeMeasures());
    const tiles = await screen.findAllByTestId("kpi-tile");
    expect(tiles).toHaveLength(3);
    expect(within(tiles[1]!).getByText("Average percent watched")).toBeInTheDocument();
    expect(within(tiles[1]!).getByText("Never read. The team reads the YouTube Studio page to fill it.")).toBeInTheDocument();
  });

  /** Task 11: one read number fills its row. Three fixed columns left a grey box beside it. */
  it("draws one column per tile, up to three", async () => {
    const [, watched] = youtubeReadings();
    render([readBy("browser"), watched!], youtubeMeasures(), undefined, true);
    const row = await screen.findByTestId("kpi-tiles");
    expect(row.className).toMatch(/sm:grid-cols-1/);
    expect(row.className).not.toMatch(/sm:grid-cols-3/);
  });

  it("draws no row for a function that reports nothing", async () => {
    const { container } = render([], []);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    expect(container).toBeEmptyDOMElement();
  });
});
