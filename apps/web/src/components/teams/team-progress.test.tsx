import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { FunctionProgress, ProgressMeasure } from "@hindsight-os/shared";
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

/** True once the section asked the server for the progress of the video function. */
const fetchedProgress = () =>
  (globalThis.fetch as jest.Mock).mock.calls.some(([url]) => String(url).includes(`/business-functions/${functionIds.shorts}/progress`));

describe("TeamProgress", () => {
  /** The dashboard names the main measure in one line. The chart opens on the same number, and says when lower is better. */
  it("opens on the team's main measure, and says Lower is better on a measure where lower is better", async () => {
    const reports = [{ name: "Video engagement", does: "", source: "count" as const, from: "video rows", origin: null, readAt: null, unit: "count" as const, better: "lower" as const }];
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress() },
      { path: api("/solutions/run-a-youtube-channel"), body: solution({ reports }) },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} main={{ functionId: functionIds.shorts, measureId: measureIds.engaged }} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(await screen.findByTestId("lower-is-better")).toHaveTextContent("Lower is better");
    // Video views gets better as it goes up, so its view says nothing about direction.
    fireEvent.click(within(screen.getByRole("group", { name: "Pick the number" })).getByRole("button", { name: "Video views" }));
    expect(screen.queryByTestId("lower-is-better")).toBeNull();
  });

  it("draws one chart per measure, and the pills pick the measure", async () => {
    renderProgress();
    const chart = await screen.findByTestId("progress-chart");
    expect(chart).toHaveAttribute("data-measure", "video-views");
    expect(chart).toHaveAccessibleName(/^Video views per day/);
    expect(screen.getByText("Video views went from 1,200 on Oct 17, 2026 to 9,000 on Oct 20, 2026.")).toBeInTheDocument();

    const pills = within(screen.getByRole("group", { name: "Pick the number" }));
    expect(pills.getByRole("button", { name: "Video views" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(pills.getByRole("button", { name: "Video engagement" }));
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(screen.getByTestId("progress-chart")).toHaveAccessibleName(/^Video engagement per day/);
  });

  it("opens on the first measure that has readings in the window, not the first measure", async () => {
    renderProgress(
      progress({
        measures: [
          series({ measureId: measureIds.views, key: "video-views", name: "Video views", lastReadAt: null }, [null, null, null, null]),
          series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [12, null, 30, 41]),
        ],
      }),
    );
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    const pills = within(screen.getByRole("group", { name: "Pick the number" }));
    expect(pills.getByRole("button", { name: "Video engagement" })).toHaveAttribute("aria-pressed", "true");
    // The number with no readings is still there to pick. It has no chart.
    fireEvent.click(pills.getByRole("button", { name: "Video views" }));
    expect(screen.getByText("Video views: no reading yet.")).toBeInTheDocument();
    expect(screen.queryByTestId("progress-chart")).toBeNull();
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

  /** Task 9: the source line and the note about platforms are internal text. */
  it("draws no source line and no note about platforms", async () => {
    renderProgress();
    await screen.findByTestId("progress-chart");
    expect(screen.queryByText(/read from YouTube Studio on/)).toBeNull();
    expect(screen.queryByText("Each function has its own chart. This chart never adds numbers from different platforms.")).toBeNull();
  });

  /** One reading draws no chart, and a team with no chart draws no section. */
  it("draws no section when no measure has two readings", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "delivered", name: "Delivered battlecards" }, [null, null, null, 3])] }));
    await waitFor(() => expect(fetchedProgress()).toBe(true));
    expect(screen.queryByTestId("team-progress")).toBeNull();
  });

  /** Task 9: the x axis starts at the first reading, not at the start of the window. */
  it("starts the x axis at the first reading", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views" }, [null, 3_400, null, 9_000])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).getByText("18 Oct")).toBeInTheDocument();
    expect(within(chart).queryByText("17 Oct")).toBeNull();
    expect(chart).toHaveAccessibleName(/Oct 18, 2026 to Oct 20, 2026$/);
  });

  it("draws no section when the team has recorded no readings", async () => {
    renderProgress(
      progress({
        measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views", lastReadAt: null }, [null, null, null, null])],
      }),
    );
    await waitFor(() => expect(fetchedProgress()).toBe(true));
    expect(screen.queryByTestId("team-progress")).toBeNull();
    expect(screen.queryByText(/No readings yet/)).toBeNull();
  });

  it("draws no section when the function reports no numbers", async () => {
    renderProgress(progress({ measures: [] }));
    await waitFor(() => expect(fetchedProgress()).toBe(true));
    expect(screen.queryByTestId("team-progress")).toBeNull();
  });

  /** A function with nothing to draw gets no pill. */
  it("gives a pill only to a function that has a chart", async () => {
    const other = businessFunction({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f99", name: "Chris Latimer", slug: "chris-latimer" });
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress() },
      { path: api(`/companies/${ids.company}/business-functions/${other.id}/progress`), body: progress({ businessFunctionId: other.id, measures: [] }) },
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/agents`), body: { items: [agent()] } },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction(), other]} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    expect(screen.queryByRole("group", { name: "Pick the business function" })).toBeNull();
  });

  it("starts the y axis below zero when a value is negative", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "net-subscribers", name: "Net subscribers" }, [30, -20, 10, 40])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).getByText("-20")).toBeInTheDocument();
    expect(within(chart).getByText("0")).toBeInTheDocument();
  });

  it("gives each function its own chart, picked with a pill", async () => {
    const other = businessFunction({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f99", name: "Chris Latimer", slug: "chris-latimer" });
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress() },
      { path: api(`/companies/${ids.company}/business-functions/${other.id}/progress`), body: progress({ businessFunctionId: other.id, measures: [series({ measureId: measureIds.watched, key: "impressions", name: "Impressions", from: "LinkedIn" }, [10, 20, 30, 40])] }) },
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/agents`), body: { items: [agent()] } },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction(), other]} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    fireEvent.click(within(screen.getByRole("group", { name: "Pick the business function" })).getByRole("button", { name: "Chris Latimer" }));
    expect(await screen.findByText("Impressions went from 10 on Oct 17, 2026 to 40 on Oct 20, 2026.")).toBeInTheDocument();
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "impressions");
  });
});
