import { fireEvent, screen, within } from "@testing-library/react";
import type { FunctionProgress, OverviewMeasure, ProgressMeasure } from "@hindsight-os/shared";
import { agent, api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, functionIds, measureIds, solution } from "@/components/teams/test-fixtures";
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

const figure = () => screen.getByTestId("measure-figure");
const others = () => within(screen.getByRole("group", { name: "Other measures" }));

describe("TeamProgress", () => {
  /** The owner's layout: the main measure leads in large figures, with the change and the verdict, and its chart is under it. */
  it("leads with the main measure, its change and Better or Worse, and draws its chart", async () => {
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress() },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} main={mainViews({ previous: { value: 8_000, readAt: "2026-10-19T16:45:00.000Z" } })} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    expect(screen.getByRole("heading", { name: "Is this team getting better?" })).toBeInTheDocument();
    expect(figure()).toHaveTextContent("Video views");
    expect(figure()).toHaveTextContent("9,000");
    expect(figure()).toHaveTextContent("Up 1,000 from 8,000");
    expect(within(figure()).getByText("Better")).toHaveClass("text-success-text");
    expect(screen.getByTestId("progress-chart")).toHaveAccessibleName(/^Video views per day/);
    // The chart keeps its numbers in text.
    expect(screen.getByText("Show the numbers")).toBeInTheDocument();
    // The other measure sits in the row under the chart, with its own value and verdict. The main value shows once,
    // outside the closed table of numbers.
    expect(others().getByRole("button", { name: /Video engagement/ })).toHaveTextContent("41Better");
    expect(screen.getAllByText("9,000").filter((element) => element.closest("details") === null)).toHaveLength(1);
  });

  /** A measure has no target field yet. The panel says so under the change, and links to the plan, where a target goes. */
  it("says No target set under the main measure, and links to the plan of its function", async () => {
    renderProgress();
    await screen.findByTestId("progress-chart");
    const line = within(figure()).getByTestId("no-target");
    expect(line).toHaveTextContent("No target set");
    expect(line).toHaveClass("text-muted-foreground");
    expect(within(line).getByRole("link", { name: "Set one in the plan" })).toHaveAttribute("href", `/c/acme/f/${businessFunction().slug}/plan`);
    // The verdict stays as it was: one line of change and verdict above, the target line under it.
    expect(figure().lastElementChild).toBe(line);
  });

  it("puts a measure in the large figures and on the chart when the person presses it", async () => {
    renderProgress();
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    fireEvent.click(others().getByRole("button", { name: /Video engagement/ }));
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(figure()).toHaveTextContent("Video engagement");
    expect(figure()).toHaveTextContent("Up 11 from 30");
    // The measure that led moves to the row.
    expect(others().getByRole("button", { name: /Video views/ })).toHaveTextContent("9,000Worse");
  });

  /** A position in search gets better as it falls. The figure and the row say so. */
  it("says Lower is better, and calls a fall Better, on a measure where lower is better", async () => {
    const reports = [{ name: "Video engagement", does: "", source: "count" as const, from: "video rows", origin: null, readAt: null, unit: "count" as const, better: "lower" as const }];
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress() },
      { path: api("/solutions/run-a-youtube-channel"), body: solution({ reports }) },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} main={mainViews({ id: measureIds.engaged, latest: { value: 41, readAt: "2026-10-20T16:45:00.000Z" }, previous: { value: 45, readAt: "2026-10-19T16:45:00.000Z" } })} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(await screen.findByTestId("lower-is-better")).toHaveTextContent("Lower is better");
    expect(within(figure()).getByText("Better")).toHaveClass("text-success-text");
    // Video views gets better as it goes up, so its figure says nothing about direction.
    fireEvent.click(others().getByRole("button", { name: /Video views/ }));
    expect(screen.queryByTestId("lower-is-better")).toBeNull();
    expect(others().getByRole("button", { name: /Video engagement/ })).toHaveTextContent("Lower is better");
  });

  it("opens on the first measure that has readings when no main measure is named", async () => {
    renderProgress(
      progress({
        measures: [
          series({ measureId: measureIds.views, key: "video-views", name: "Video views", lastReadAt: null }, [null, null, null, null]),
          series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [12, null, 30, 41]),
        ],
      }),
    );
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    // The measure with no reading is still there to press. It says so, and it draws no chart.
    expect(others().getByRole("button", { name: /Video views/ })).toHaveTextContent("No reading yet");
    fireEvent.click(others().getByRole("button", { name: /Video views/ }));
    expect(figure()).toHaveTextContent("Video viewsNo reading yet");
    expect(screen.queryByTestId("progress-chart")).toBeNull();
  });

  /** One value is in the large figures. A chart of one point says nothing more. */
  it("draws no chart for one reading, and names the day of the first reading", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "delivered", name: "Delivered battlecards" }, [null, null, null, 3])] }));
    expect(await screen.findByTestId("measure-figure")).toHaveTextContent("Delivered battlecards3First reading, 20 Oct");
    expect(screen.queryByTestId("progress-chart")).toBeNull();
  });

  it("says No measure yet when no function reports a number", async () => {
    renderProgress(progress({ measures: [] }));
    expect(await screen.findByText("No measure yet")).toBeInTheDocument();
    expect(screen.queryByTestId("measure-figure")).toBeNull();
  });

  /** Task 6.3: a published count with no reading shows the published count, so it agrees with the box of published work. */
  it("shows the published count for a count of published work that nothing has read", async () => {
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress({ measures: [series({ measureId: measureIds.views, key: "articles-published", name: "Articles published" }, [null, null, null, null])] }) },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} published={new Map([[functionIds.shorts, 2]])} />, { company: company() });
    expect(await screen.findByTestId("measure-figure")).toHaveTextContent("Articles published2Counted from the published work");
    expect(within(figure()).queryByText("Better")).toBeNull();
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

  /** With two functions, every measure of both is in the row, and each names its function. */
  it("puts the measures of every function in one row, each named with its function", async () => {
    const other = businessFunction({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f99", name: "LinkedIn posts", slug: "linkedin-posts" });
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress() },
      { path: api(`/companies/${ids.company}/business-functions/${other.id}/progress`), body: progress({ businessFunctionId: other.id, measures: [series({ measureId: measureIds.watched, key: "impressions", name: "Impressions", from: "LinkedIn" }, [10, 20, 30, 40])] }) },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction(), other]} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    expect(figure()).toHaveTextContent(`Video views, ${businessFunction().name}`);
    fireEvent.click(others().getByRole("button", { name: /Impressions, LinkedIn posts/ }));
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "impressions");
    expect(figure()).toHaveTextContent("Up 10 from 30");
  });
});
