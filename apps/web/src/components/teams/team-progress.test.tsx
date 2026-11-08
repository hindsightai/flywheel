import { fireEvent, screen, within } from "@testing-library/react";
import type { BusinessFunction, FunctionProgress, OverviewMeasure, ProgressMeasure } from "@hindsight-os/shared";
import { agent, api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, deliverableType, functionIds, measureIds, solution } from "@/components/teams/test-fixtures";
import { TeamProgress } from "./team-progress";

const days = ["2026-10-17", "2026-10-18", "2026-10-19", "2026-10-20"];

const series = (overrides: Partial<ProgressMeasure> & Pick<ProgressMeasure, "measureId" | "key" | "name">, values: Array<number | null>): ProgressMeasure => ({
  unit: "count",
  from: "YouTube Studio",
  points: days.map((day, index) => ({ day, value: values[index] ?? null, readings: values[index] === null || values[index] === undefined ? 0 : 1 })),
  lastReadAt: "2026-10-20T16:45:00.000Z",
  choices: null,
  ...overrides,
});

const progress = (overrides: Partial<FunctionProgress> = {}): FunctionProgress => ({
  businessFunctionId: functionIds.shorts,
  from: days[0]!,
  to: days.at(-1)!,
  choice: null,
  measures: [
    series({ measureId: measureIds.views, key: "video-views", name: "Video views" }, [1_200, 3_400, 52_600, 9_000]),
    series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [12, null, 30, 41]),
  ],
  changes: [
    { at: "2026-10-18T09:00:00.000Z", kind: "plan", title: null, revisionNumber: 2, agent: null, reason: "The Ford video got the most views.", author: { kind: "agent", id: ids.cmo } },
    { at: "2026-10-19T15:00:00.000Z", kind: "rule_added", title: "Ask me before a video goes out.", revisionNumber: null, agent: null, reason: null, author: { kind: "user", id: ids.operator } },
  ],
  ...overrides,
});

function renderProgress(body: FunctionProgress = progress()) {
  mockFetch([
    { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body },
    { path: api("/me"), body: me() },
    { path: api(`/companies/${ids.company}/agents`), body: { items: [agent()] } },
  ]);
  renderWithProviders(<TeamProgress functions={[businessFunction()]} />, { company: company() });
}

/** Two functions, each with its own progress. */
function renderTwo(first: FunctionProgress, other: BusinessFunction, second: FunctionProgress, main: OverviewMeasure | null = null) {
  mockFetch([
    { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: first },
    { path: api(`/companies/${ids.company}/business-functions/${other.id}/progress`), body: second },
    { path: api("/me"), body: me() },
  ]);
  renderWithProviders(<TeamProgress functions={[businessFunction(), other]} main={main} />, { company: company() });
}

/** The main measure as the organization overview answers it: the views of the video function. */
const mainViews = (overrides: Partial<OverviewMeasure> = {}): OverviewMeasure => ({
  id: measureIds.views,
  businessFunctionId: functionIds.shorts,
  businessFunctionName: "YouTube Shorts",
  name: "Video views",
  unit: "count",
  latest: { value: 9_000, readAt: "2026-10-20T16:45:00.000Z" },
  previous: { value: 52_600, readAt: "2026-10-19T16:45:00.000Z" },
  trend: [],
  ...overrides,
});

const linkedIn = businessFunction({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f99", name: "LinkedIn posts", slug: "linkedin-posts", deliverableTypes: [deliverableType({ label: "Post" })] });
const impressionsId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa9";

const tab = (name: RegExp) => screen.getByRole("tab", { name });
const row = (key: string) => screen.getAllByTestId(/^measure-(button|row)$/).find((element) => element.dataset.measure === key)!;
const verdicts = () => screen.getAllByTestId("function-verdict").map((element) => element.textContent);

describe("TeamProgress", () => {
  /**
   * The verdict compares the latest reading with the first reading on the chart. A rise on the last day of a fall
   * is not Better. The line over the chart says the same change as the row.
   */
  it("judges the main measure over the period, and the chart says the same change as the row", async () => {
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress() },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} main={mainViews({ latest: { value: 900, readAt: "2026-10-20T16:45:00.000Z" }, previous: { value: 800, readAt: "2026-10-19T16:45:00.000Z" } })} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    expect(screen.getByRole("heading", { name: "Is this team getting better?" })).toBeInTheDocument();
    const views = tab(/Video views/);
    expect(views).toHaveAttribute("aria-selected", "true");
    expect(within(views).getByTestId("measure-value")).toHaveTextContent("900");
    expect(within(views).getByTestId("measure-change")).toHaveTextContent("Down 300, worse");
    expect(within(views).getByTestId("measure-change")).toHaveClass("text-danger-text");
    expect(screen.getByTestId("chart-change")).toHaveTextContent("Down 300 since 17 Oct");
    expect(screen.queryByText(/since the last reading/)).toBeNull();
    expect(screen.getByTestId("progress-chart")).toHaveAccessibleName(/^Video views per day/);
    expect(screen.getByText("Show the numbers")).toBeInTheDocument();
  });

  /** The chart names the measure and its function. */
  it("titles the chart with the measure and the function", async () => {
    renderProgress();
    await screen.findByTestId("progress-chart");
    expect(screen.getByTestId("chart-title")).toHaveTextContent("Video views · Generated Genius AI");
    fireEvent.click(tab(/Video engagement/));
    expect(screen.getByTestId("chart-title")).toHaveTextContent("Video engagement · Generated Genius AI");
  });

  /** Every measure with a trend is a tab, in a fixed order. The pressed tab is selected and has the focus. */
  it("makes one tab per measure with a trend, and keeps the order when another is pressed", async () => {
    renderProgress();
    await screen.findByTestId("progress-chart");
    const names = () => screen.getAllByRole("tab").map((element) => element.dataset.measure);
    expect(screen.getByRole("tablist", { name: "Measures" })).toBeInTheDocument();
    expect(names()).toEqual(["video-views", "video-engagement"]);
    expect(tab(/Video views/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Video engagement/)).toHaveAttribute("aria-selected", "false");
    expect(tab(/Video engagement/)).toHaveAttribute("tabindex", "-1");
    expect(tab(/Video engagement/)).toHaveTextContent("41Up 29, better");
    fireEvent.click(tab(/Video engagement/));
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(tab(/Video engagement/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Video engagement/)).toHaveAttribute("tabindex", "0");
    expect(tab(/Video views/)).toHaveAttribute("aria-selected", "false");
    expect(names()).toEqual(["video-views", "video-engagement"]);
    expect(screen.getByTestId("chart-change")).toHaveTextContent("Up 29 since 17 Oct");
    fireEvent.keyDown(tab(/Video engagement/), { key: "ArrowUp" });
    expect(tab(/Video views/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Video views/)).toHaveFocus();
  });

  /** No screen sets a target yet. The card says so once, with no link. */
  it("says No target set once for the card, with no link", async () => {
    renderProgress();
    await screen.findByTestId("progress-chart");
    const lines = screen.getAllByTestId("no-target");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent("No target set");
    expect(within(lines[0]!).queryByRole("link")).toBeNull();
  });

  /** A position in search gets better as it falls. A fall over the period is Better, and the chart turns its axis over. */
  it("calls a fall Better on a measure where lower is better, and puts lower values at the top", async () => {
    const reports = [{ name: "Video engagement", does: "", source: "count" as const, from: "video rows", origin: null, readAt: null, unit: "count" as const, better: "lower" as const }];
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress({ measures: [series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [41, null, 30, 12])] }) },
      { path: api("/solutions/run-a-youtube-channel"), body: solution({ reports }) },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} />, { company: company() });
    expect(await screen.findByTestId("lower-is-better")).toHaveTextContent("Lower is better");
    expect(within(tab(/Video engagement/)).getByTestId("measure-change")).toHaveTextContent("Down 29, better");
    expect(within(tab(/Video engagement/)).getByTestId("measure-change")).toHaveClass("text-success-text");
    expect(verdicts()).toEqual(["Better on 1 measure since 17 Oct."]);
    const chart = screen.getByTestId("progress-chart");
    expect(chart).toHaveAttribute("data-axis", "inverted");
    // The smallest tick sits at the top of the plot.
    const ticks = within(chart).getAllByText(/^\d+$/).filter((element) => element.getAttribute("text-anchor") === "end");
    const y = (element: Element) => Number(element.getAttribute("y"));
    expect(y(ticks[0]!)).toBeLessThan(y(ticks.at(-1)!));
    expect(Number(ticks[0]!.textContent)).toBeLessThan(Number(ticks.at(-1)!.textContent));
  });

  /** A measure with no reading is a plain row. The card opens on the first measure with a trend. */
  it("opens on the first measure with a trend when no main measure is named, and leaves an unread measure plain", async () => {
    renderProgress(
      progress({
        measures: [
          series({ measureId: measureIds.views, key: "video-views", name: "Video views", lastReadAt: null }, [null, null, null, null]),
          series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [12, null, 30, 41]),
        ],
      }),
    );
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(row("video-views")).toHaveTextContent("No reading yet");
    expect(row("video-views")).not.toHaveAttribute("role");
    expect(screen.queryByRole("tab", { name: /Video views/ })).toBeNull();
    expect(verdicts()).toEqual(["Better on 1 measure since 17 Oct. 1 measure has no reading yet."]);
  });

  /** One reading gives no change and no chart. The row is plain, and the card shows one line where the chart goes. */
  it("leaves a measure with one reading plain, and shows a one-line note when no measure has a trend", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "delivered", name: "Delivered battlecards" }, [null, null, null, 3])] }));
    expect(await screen.findByTestId("no-chart")).toHaveTextContent("No measure has 2 readings yet. The chart starts at the second reading.");
    expect(row("delivered")).toHaveTextContent("Delivered battlecards3First reading, 20 Oct");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByTestId("progress-chart")).toBeNull();
    expect(screen.queryByTestId("change-since")).toBeNull();
    expect(verdicts()).toEqual(["First reading on 20 Oct. No trend yet."]);
  });

  it("says No measure yet when no function reports a number", async () => {
    renderProgress(progress({ measures: [] }));
    expect(await screen.findByText("No measure yet")).toBeInTheDocument();
    expect(screen.queryByTestId("measure-figure")).toBeNull();
  });

  /** The work block shows the published work. A count of published work that nothing read would only repeat it. */
  it("leaves out a count of published work that nothing has read", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "articles-published", name: "Articles published" }, [null, null, null, null]), series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [12, null, 30, 41])] }));
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(screen.queryByText(/Articles published/)).toBeNull();
  });

  /** The plot ends at the last reading. A reading two days old or newer gets no note. */
  it("ends the plot at the last reading, and says nothing of a recent reading", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views" }, [10, 20, null, null])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(chart).toHaveAccessibleName(/Oct 17, 2026 to Oct 18, 2026$/);
    expect(screen.queryByTestId("stale-reading")).toBeNull();
  });

  /** A reading more than two days before the end of the window is stale. The row says its day next to the value. */
  it("says Last read next to the value of a stale row, and not under the chart", async () => {
    const points = ["2026-10-17", "2026-10-18", "2026-10-19", "2026-10-20", "2026-10-21"].map((day, index) => ({ day, value: index < 2 ? 10 + index : null, readings: index < 2 ? 1 : 0 }));
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views", points }, [])] }));
    const note = await screen.findByTestId("stale-reading");
    expect(note).toHaveTextContent("Last read 18 Oct");
    expect(tab(/Video views/)).toContainElement(note);
    expect(screen.getByRole("tabpanel")).not.toHaveTextContent("Last read");
  });

  /** Task 9: the changes are internal records. The dashboard chart draws no marker for them. */
  it("draws no change markers and no list of changes", async () => {
    renderProgress();
    const chart = await screen.findByTestId("progress-chart");
    expect(screen.queryAllByTestId("progress-marker")).toHaveLength(0);
    expect(chart).not.toHaveAccessibleName(/change/);
    expect(screen.queryByText(/changed the plan/)).toBeNull();
    expect(screen.queryByText(/added a rule/)).toBeNull();
  });

  /** Task 9: the x axis starts at the first reading, not at the start of the window. */
  it("starts the x axis at the first reading", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views" }, [null, 3_400, null, 9_000])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).getByText("18 Oct")).toBeInTheDocument();
    expect(within(chart).queryByText("17 Oct")).toBeNull();
    expect(chart).toHaveAccessibleName(/Oct 18, 2026 to Oct 20, 2026$/);
  });

  it("starts the y axis below zero when a value is negative", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "net-subscribers", name: "Net subscribers" }, [30, -20, 10, 40])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).getByText("-20")).toBeInTheDocument();
    expect(within(chart).getByText("0")).toBeInTheDocument();
  });

  /** The axis fits the values. 594 to 827 on an axis from 0 to 1,500 drew a flat line. */
  it("fits the y axis to the values with a margin, and does not start it at zero", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "clicks", name: "Clicks" }, [827, 761, 594, 610])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).getByText("500")).toBeInTheDocument();
    expect(within(chart).getByText("900")).toBeInTheDocument();
    expect(within(chart).queryByText("0")).toBeNull();
    expect(tab(/Clicks/)).toHaveTextContent("610Down 217, worse");
  });

  /** A column per function: its name in bold, the date the change counts from, and its own measures. No suffix. */
  it("groups the measures by function, with no function suffix on the names", async () => {
    renderTwo(progress(), linkedIn, progress({ businessFunctionId: linkedIn.id, measures: [series({ measureId: impressionsId, key: "impressions", name: "Impressions", from: "LinkedIn" }, [10, 20, 30, 40])] }));
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    const columns = screen.getAllByTestId("function-measures");
    expect(columns.map((column) => within(column).getByTestId("function-name").textContent)).toEqual(["Generated Genius AI", "LinkedIn posts"]);
    expect(within(columns[0]!).getByTestId("function-name")).toHaveClass("font-semibold");
    expect(within(columns[0]!).getByTestId("change-since")).toHaveTextContent("Change since 17 Oct");
    expect(within(columns[0]!).getAllByRole("tab").map((element) => element.dataset.measure)).toEqual(["video-views", "video-engagement"]);
    expect(within(columns[1]!).getAllByRole("tab").map((element) => element.dataset.measure)).toEqual(["impressions"]);
    expect(screen.queryByText(/, Generated Genius AI|, LinkedIn posts/)).toBeNull();
    fireEvent.click(tab(/Impressions/));
    expect(screen.getByTestId("chart-title")).toHaveTextContent("Impressions · LinkedIn posts");
  });

  /** The function of the main measure comes first, and the main measure leads its column. */
  it("puts the function of the main measure first, with the main measure first in it", async () => {
    const main = mainViews({ id: impressionsId, businessFunctionId: linkedIn.id, businessFunctionName: "LinkedIn posts", name: "Impressions", latest: { value: 40, readAt: "2026-10-20T16:45:00.000Z" } });
    renderTwo(
      progress(),
      linkedIn,
      progress({
        businessFunctionId: linkedIn.id,
        measures: [series({ measureId: measureIds.watched, key: "clicks", name: "Clicks", from: "LinkedIn" }, [1, 2, 3, 4]), series({ measureId: impressionsId, key: "impressions", name: "Impressions", from: "LinkedIn" }, [10, 20, 30, 40])],
      }),
      main,
    );
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "impressions");
    const columns = screen.getAllByTestId("function-measures");
    expect(columns.map((column) => column.dataset.function)).toEqual(["linkedin-posts", "generated-genius-ai"]);
    expect(within(columns[0]!).getAllByRole("tab").map((element) => element.dataset.measure)).toEqual(["impressions", "clicks"]);
  });

  /** The arrow keys, Home and End run over every tab of every column, in the order of the columns. */
  it("moves between the tabs of all columns with the arrow keys, Home and End", async () => {
    renderTwo(progress(), linkedIn, progress({ businessFunctionId: linkedIn.id, measures: [series({ measureId: impressionsId, key: "impressions", name: "Impressions", from: "LinkedIn" }, [10, 20, 30, 40])] }));
    await screen.findByTestId("progress-chart");
    expect(screen.getAllByRole("tablist")).toHaveLength(1);
    fireEvent.keyDown(tab(/Video views/), { key: "ArrowDown" });
    expect(tab(/Video engagement/)).toHaveFocus();
    fireEvent.keyDown(tab(/Video engagement/), { key: "ArrowDown" });
    expect(tab(/Impressions/)).toHaveFocus();
    expect(tab(/Impressions/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "impressions");
    fireEvent.keyDown(tab(/Impressions/), { key: "ArrowRight" });
    expect(tab(/Video views/)).toHaveFocus();
    fireEvent.keyDown(tab(/Video views/), { key: "ArrowLeft" });
    expect(tab(/Impressions/)).toHaveFocus();
    fireEvent.keyDown(tab(/Impressions/), { key: "Home" });
    expect(tab(/Video views/)).toHaveFocus();
    fireEvent.keyDown(tab(/Video views/), { key: "End" });
    expect(tab(/Impressions/)).toHaveFocus();
    expect(screen.getAllByRole("tab").filter((element) => element.getAttribute("tabindex") === "0")).toHaveLength(1);
  });

  /** A leading repeat of the function name or of a type label goes. A days measure carries its unit. */
  it("shortens a name that repeats its function or its type, and gives a days measure its unit", async () => {
    const cards = businessFunction({ name: "Battlecards", slug: "battlecards", deliverableTypes: [deliverableType({ label: "Card" })] });
    mockFetch([
      {
        path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`),
        body: progress({
          measures: [
            series({ measureId: measureIds.views, key: "battlecards-approved-with-no-change", name: "Battlecards approved with no change", unit: "percent" }, [null, null, null, 0]),
            series({ measureId: measureIds.engaged, key: "cards-sent", name: "Cards sent" }, [null, null, null, 2]),
            series({ measureId: measureIds.watched, key: "days-from-a-change-to-a-published-card", name: "Days from a change to a published card" }, [null, null, 2, 1]),
          ],
        }),
      },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[cards]} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "days-from-a-change-to-a-published-card");
    expect(row("battlecards-approved-with-no-change")).toHaveTextContent(/^Approved with no change0%/);
    expect(row("cards-sent")).toHaveTextContent(/^Sent2/);
    expect(row("days-from-a-change-to-a-published-card")).toHaveTextContent("Days to publish a change1 day");
    expect(screen.getByTestId("chart-title")).toHaveTextContent("Days to publish a change · Battlecards");
    expect(screen.getByTestId("chart-change")).toHaveTextContent("Down 1 day since 19 Oct");
  });

  describe("the verdict line", () => {
    const three = (values: Array<Array<number | null>>) =>
      progress({
        measures: [
          series({ measureId: measureIds.views, key: "video-views", name: "Video views" }, values[0]!),
          series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, values[1]!),
          series({ measureId: measureIds.watched, key: "watch-time", name: "Watch time" }, values[2]!),
        ],
      });

    it("counts the worse measures when the verdicts are mixed", async () => {
      renderProgress(three([[10, 5], [10, 5], [10, 20]]));
      await screen.findByTestId("progress-chart");
      expect(verdicts()).toEqual(["Worse on 2 of 3 measures since 17 Oct."]);
    });

    it("says Better on all when every measure got better", async () => {
      renderProgress(three([[10, 20], [10, 20], [10, 20]]));
      await screen.findByTestId("progress-chart");
      expect(verdicts()).toEqual(["Better on all 3 measures since 17 Oct."]);
    });

    it("says Worse on both when two measures got worse, and names the measures with one reading and with none", async () => {
      renderProgress(progressWithUnread());
      await screen.findByTestId("progress-chart");
      expect(verdicts()).toEqual(["Worse on both measures since 17 Oct. 1 more has its first reading. 1 measure has no reading yet."]);
    });

    it("says First readings and no trend when no measure has two readings", async () => {
      renderProgress(three([[null, null, null, 1], [null, null, null, 2], [null, null, null, 3]]));
      await screen.findByTestId("no-chart");
      expect(verdicts()).toEqual(["First readings on 20 Oct. No trend yet."]);
    });

    function progressWithUnread() {
      return progress({
        measures: [
          series({ measureId: measureIds.views, key: "video-views", name: "Video views" }, [10, 5]),
          series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [10, 5]),
          series({ measureId: measureIds.watched, key: "watch-time", name: "Watch time" }, [null, null, null, 7]),
          series({ measureId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa8", key: "shares", name: "Shares" }, [null, null, null, null]),
        ],
      });
    }
  });
});
