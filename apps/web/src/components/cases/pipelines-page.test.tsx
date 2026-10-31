import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Pipeline } from "@hindsight-os/shared";
import { api, company, ids, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { PipelineSettingsPage } from "./pipeline-settings-page";
import { PipelinesPage } from "./pipelines-page";
import { pipeline, pipelineId, stage, stageIds } from "./test-fixtures";

const base = api(`/companies/${ids.company}`);

const listRoutes = (items: Pipeline[] = [pipeline()], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/pipelines`, body: { items } },
  { method: "POST" as const, path: `${base}/pipelines`, status: 201, body: pipeline() },
  { method: "PATCH" as const, path: `${base}/pipelines/${pipelineId}`, status: 200, body: pipeline({ enabled: false }) },
];

describe("PipelinesPage", () => {
  it("shows each pipeline's stages in order, with what is sitting in each", async () => {
    mockFetch(listRoutes([pipeline({ stages: [stage("triage", { openCount: 3 }), stage("working", { openCount: 1 }), stage("done")] })]));
    renderWithProviders(<PipelinesPage />, { company: company() });
    const row = await screen.findByTestId(`pipeline-${pipelineId}`);
    expect(within(row).getByText("Support")).toBeInTheDocument();
    expect(within(row).getByText("support")).toBeInTheDocument();
    const stages = within(row).getAllByRole("listitem");
    expect(stages.map((item) => item.textContent)).toEqual(["Triage(3)→", "Working(1)→", "Done(0)·"]);
  });

  it("says there are none rather than showing an empty list", async () => {
    mockFetch(listRoutes([]));
    renderWithProviders(<PipelinesPage />, { company: company() });
    expect(await screen.findByText("No pipelines yet.")).toBeInTheDocument();
  });

  it("turns one off from the row", async () => {
    const calls = mockFetch(listRoutes());
    renderWithProviders(<PipelinesPage />, { company: company() });
    const row = await screen.findByTestId(`pipeline-${pipelineId}`);
    await userEvent.click(within(row).getByLabelText("Not taking work items"));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ enabled: false });
  });

  /**
   * Stages typed as names, keyed automatically, and the last one is where a case finishes.
   *
   * Asking somebody to invent a slug per stage would be a field per stage that buys nothing, and a pipeline
   * with no terminal stage is one nothing ever leaves.
   */
  it("creates one from a list of stage names, keying them and marking the last terminal", async () => {
    const calls = mockFetch(listRoutes([]));
    renderWithProviders(<PipelinesPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "New pipeline" }));
    await userEvent.type(screen.getByLabelText("Key"), "support");
    await userEvent.type(screen.getByLabelText("Name"), "Support");
    await userEvent.click(screen.getByRole("button", { name: "Create pipeline" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const sent = calls.find((call) => call.method === "POST")?.body as { stages: { key: string; name: string; isTerminal: boolean; position: number }[] };
    expect(sent.stages.map((entry) => [entry.key, entry.name, entry.position, entry.isTerminal])).toEqual([
      ["triage", "Triage", 0, false],
      ["working", "Working", 1, false],
      ["done", "Done", 2, true],
    ]);
  });
});

const settingsRoutes = (current: Pipeline = pipeline(), extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/pipelines/${pipelineId}`, body: current },
  {
    path: `${base}/pipelines/${pipelineId}/health`,
    body: {
      pipelineId,
      stages: [
        { stageId: stageIds.triage, stageName: "Triage", openCount: 2, oldestEnteredAt: "2026-10-20T00:00:00.000Z", overdueCount: 1, blockedCount: 0 },
        { stageId: stageIds.working, stageName: "Working", openCount: 0, oldestEnteredAt: null, overdueCount: 0, blockedCount: 0 },
        { stageId: stageIds.done, stageName: "Done", openCount: 0, oldestEnteredAt: null, overdueCount: 0, blockedCount: 0 },
      ],
    },
  },
  { path: `${base}/agents`, body: { items: [writer()] } },
  { method: "PUT" as const, path: `${base}/pipelines/${pipelineId}/transitions`, status: 200, body: current },
  { method: "PATCH" as const, path: new RegExp("/stages/[0-9a-f-]+$"), status: 200, body: current },
  { method: "DELETE" as const, path: new RegExp("/stages/[0-9a-f-]+$"), status: 200, body: current },
  { method: "POST" as const, path: `${base}/pipelines/${pipelineId}/stages`, status: 201, body: current },
];

describe("PipelineSettingsPage", () => {
  it("reports how each stage is doing, naming the late and the stuck", async () => {
    mockFetch(settingsRoutes());
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    const triage = await screen.findByTestId(`health-${stageIds.triage}`);
    expect(within(triage).getByText("2 open")).toBeInTheDocument();
    expect(within(triage).getByText("1 late")).toBeInTheDocument();
    expect(within(triage).getByText("none stuck")).toBeInTheDocument();
  });

  /**
   * The graph as a grid.
   *
   * The question somebody has is "can this go to that", and a grid answers it for every pair at once. The
   * diagonal is not a question: a stage following itself is a case that has not moved.
   */
  it("shows the legal moves as a grid, with no box on the diagonal", async () => {
    mockFetch(settingsRoutes());
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    expect(await screen.findByRole("checkbox", { name: "Triage → Working" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Triage → Done" })).not.toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Triage → Triage" })).toBeNull();
  });

  /** The whole graph in one write: a pipeline half-rewired routes work into a dead end. */
  it("sends the whole graph when one box is ticked", async () => {
    const calls = mockFetch(settingsRoutes());
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    await userEvent.click(await screen.findByRole("checkbox", { name: "Triage → Done" }));
    await userEvent.click(screen.getByRole("button", { name: "Save the graph" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    const sent = calls.find((call) => call.method === "PUT")?.body as { transitions: { fromStageId: string; toStageId: string }[] };
    expect(sent.transitions).toHaveLength(3);
    expect(sent.transitions.some((edge) => edge.fromStageId === stageIds.triage && edge.toStageId === stageIds.done)).toBe(true);
  });

  it("gives a stage an owner", async () => {
    const calls = mockFetch(settingsRoutes());
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    const triage = await screen.findByTestId(`stage-${stageIds.triage}`);
    await userEvent.click(within(triage).getByRole("combobox", { name: "Worked by" }));
    await userEvent.click(await screen.findByRole("option", { name: "Wren Ito" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ ownerAgentId: ids.writer });
  });

  it("turns a stage's automation on, with a title it fills in", async () => {
    const calls = mockFetch(settingsRoutes());
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    const triage = await screen.findByTestId(`stage-${stageIds.triage}`);
    await userEvent.click(within(triage).getByLabelText("Make a task"));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ automation: { kind: "create_task", taskTitle: "Work {case}", instructions: "", assignTo: "stage_owner" } });
  });

  it("names the title's placeholders literally on a stage that makes a task", async () => {
    const current = pipeline();
    current.stages[0]!.automation = { kind: "create_task", taskTitle: "Work {case}", instructions: "", assignTo: "stage_owner" };
    mockFetch(settingsRoutes(current));
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    const triage = await screen.findByTestId(`stage-${stageIds.triage}`);
    // Braces in a message are variables to the formatter unless quoted; the hint has to say {case} and {title} as such.
    expect(await within(triage).findByText("{case} and {title} are filled in.")).toBeInTheDocument();
  });

  it("adds a stage from a name alone", async () => {
    const calls = mockFetch(settingsRoutes());
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Add a stage" }));
    await userEvent.type(screen.getByLabelText("Stage name"), "Waiting on customer");
    await userEvent.click(screen.getAllByRole("button", { name: "Add a stage" })[1] as HTMLElement);
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({ key: "waiting-on-customer", name: "Waiting on customer", position: 3 });
  });
});
