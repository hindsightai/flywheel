import { fireEvent, screen, within } from "@testing-library/react";
import type { FunctionProgress, ProgressMeasure } from "@hindsight-os/shared";
import { agent, api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, functionIds, measureIds } from "@/components/teams/test-fixtures";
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

describe("TeamProgress", () => {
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
    // The number with no readings is still there to pick.
    fireEvent.click(pills.getByRole("button", { name: "Video views" }));
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
  });

  /** Task 9: the list of changes under the chart is gone. Each marker is a button, so the keyboard reaches it. */
  it("draws a marker on the time axis for each change, as a button, and no list under the chart", async () => {
    renderProgress();
    const chart = await screen.findByTestId("progress-chart");
    const markers = screen.getAllByTestId("progress-marker");
    expect(markers).toHaveLength(2);
    expect(chart).toHaveAccessibleName(/with 2 changes$/);
    expect(within(chart).getByRole("button", { name: /^Change 1: .* changed the plan: Revision 2\.$/ })).toBe(markers[0]);
    expect(within(chart).getByRole("button", { name: /^Change 2: .* added a rule: Ask me before a video goes out\.$/ })).toBe(markers[1]);
    expect(screen.queryByTestId("progress-changes")).toBeNull();
    fireEvent.keyDown(markers[0]!, { key: "Enter" });
    expect(within(screen.getByTestId("progress-change")).getByText("Reason: The Ford video got the most views.")).toBeInTheDocument();
  });

  /** The live dashboard drew three changes of the last day on top of each other at the right edge. */
  it("keeps markers on the last day apart, inside the chart", async () => {
    const late = (minute: number) => ({ at: `2026-10-20T23:${minute}:00.000Z`, kind: "plan" as const, title: null, revisionNumber: minute, agent: null, reason: null, author: { kind: "agent" as const, id: ids.cmo } });
    renderProgress(progress({ changes: [late(10), late(20), late(30)] }));
    await screen.findByTestId("progress-chart");
    const centres = screen.getAllByTestId("progress-marker").map((marker) => Number(marker.querySelectorAll("circle")[1]!.getAttribute("cx")));
    for (let i = 1; i < centres.length; i++) expect(centres[i]! - centres[i - 1]!).toBeGreaterThanOrEqual(18);
    expect(Math.max(...centres)).toBeLessThanOrEqual(720 - 9);
  });

  it("names a charter change by the agent and the revision", async () => {
    renderProgress(progress({ changes: [{ at: "2026-10-18T09:00:00.000Z", kind: "charter", title: null, revisionNumber: 3, agent: { id: ids.cmo, name: "Editor" }, reason: null, author: { kind: "user", id: ids.operator } }] }));
    await screen.findByTestId("progress-chart");
    expect(screen.getByRole("button", { name: /^Change 1: .* changed a charter: Editor, revision 3\.$/ })).toBeInTheDocument();
  });

  it("opens a marker to show the change's title, reason and author", async () => {
    renderProgress();
    await screen.findByTestId("progress-chart");
    expect(screen.queryByTestId("progress-change")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByTestId("progress-marker")[0]!);
    const detail = screen.getByTestId("progress-change");
    expect(within(detail).getByText(/changed the plan: Revision 2\./)).toBeInTheDocument();
    expect(within(detail).getByText("Reason: The Ford video got the most views.")).toBeInTheDocument();
    expect(within(detail).getByText(/^By .+, /)).toBeInTheDocument();

    // A change with no reason says so.
    fireEvent.click(screen.getAllByTestId("progress-marker")[1]!);
    expect(within(screen.getByTestId("progress-change")).getByText("No reason given.")).toBeInTheDocument();
  });

  it("says so when the team has recorded no readings", async () => {
    renderProgress(
      progress({
        measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views", lastReadAt: null }, [null, null, null, null])],
      }),
    );
    expect(await screen.findByText("No readings yet. The team records them as it works.")).toBeInTheDocument();
    expect(screen.queryByTestId("progress-chart")).not.toBeInTheDocument();
    // Task 9: no list of plan revisions and rules in place of the chart.
    expect(screen.queryByText(/changed the plan/)).toBeNull();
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
    expect(await screen.findByText(/^Chris Latimer, read from LinkedIn on /)).toBeInTheDocument();
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "impressions");
  });
});
