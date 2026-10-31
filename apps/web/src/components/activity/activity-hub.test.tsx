import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { agent, api, company, ids } from "@/test/fixtures";
import { team, teamIds } from "@/components/teams/test-fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AgentActionsTab, TimelineTab } from "./activity-hub";

const base = api(`/companies/${ids.company}`);

const action = (overrides: Record<string, unknown> = {}) => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51",
  agentId: ids.writer,
  agentName: "Wren Ito",
  action: "POST /agents/me/tasks",
  status: 201,
  result: "allowed",
  runId: null,
  taskId: null,
  taskIdentifier: null,
  createdAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const entry = (overrides: Record<string, unknown> = {}) => ({
  kind: "task",
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f61",
  at: "2026-10-22T00:00:00.000Z",
  summary: "ACME-1 created: Ship it",
  actorName: null,
  href: "tasks/ACME-1",
  ...overrides,
});

describe("the timeline tab", () => {
  const routes = (items = [entry()], extra: MockRoute[] = []): MockRoute[] => [...extra, { path: new RegExp("/timeline(\\?|$)"), body: { items, nextCursor: null } }];

  it("shows one feed across kinds, with a link where the entry has one", async () => {
    mockFetch(routes([entry(), entry({ kind: "run", id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f62", summary: "run failed on ACME-1", actorName: "Wren Ito" })]));
    renderWithProviders(<TimelineTab />, { company: company() });
    expect(await screen.findByText("ACME-1 created: Ship it")).toBeInTheDocument();
    expect(screen.getByText("run failed on ACME-1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ACME-1 created: Ship it" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
  });

  it("renders a note as plain text, because a note has nowhere to go", async () => {
    mockFetch(routes([entry({ kind: "note", summary: "Standup moved to 10.", href: null })]));
    renderWithProviders(<TimelineTab />, { company: company() });
    expect(await screen.findByText("Standup moved to 10.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Standup moved to 10." })).toBeNull();
  });

  it("writes a note and clears the box", async () => {
    const calls = mockFetch(routes([], [{ method: "POST", path: `${base}/timeline/notes`, status: 201, body: entry({ kind: "note", summary: "Noted", href: null }) }]));
    renderWithProviders(<TimelineTab />, { company: company() });
    const box = await screen.findByLabelText("Note");
    await userEvent.type(box, "Standup moved to 10.");
    await userEvent.click(screen.getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(box).toHaveValue("");
  });

  it("says nothing happened rather than showing an empty frame", async () => {
    mockFetch(routes([]));
    renderWithProviders(<TimelineTab />, { company: company() });
    expect(await screen.findByText("Nothing yet")).toBeInTheDocument();
  });
});

describe("the agent actions tab", () => {
  const routes = (items = [action()]): MockRoute[] => [{ path: new RegExp("/audit/agent-actions"), body: { items, nextCursor: null } }];

  it("shows who did what, and marks a refusal as one", async () => {
    mockFetch(routes([action(), action({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f52", result: "missing_claim", status: 403 })]));
    renderWithProviders(<AgentActionsTab />, { company: company() });
    await waitFor(() => expect(screen.getAllByTestId("agent-action-sentence").map((row) => row.textContent)).toEqual(["Wren Ito created a task", "Wren Ito tried to create a task. Refused: the agent does not have the permission for this."]));
    expect(screen.getByText("Refused", { selector: "span:not(button span)" })).toBeInTheDocument();
  });

  /** Task 3.2: the log holds every team's agents, so an agent's team follows its role. */
  it("names the agent's team after its role when there is more than one team", async () => {
    mockFetch([
      ...routes([action({ agentName: "Writer" })]),
      { path: `${base}/agents`, body: { items: [agent({ id: ids.writer, name: "Writer", title: "Writer" })] } },
      { path: `${base}/teams`, body: { items: [team({ id: teamIds.video, name: "Battlecards", agentIds: [ids.writer] }), team({ id: teamIds.marketing, name: "Run social media", slug: "run-social-media-team", agentIds: [] })] } },
    ]);
    renderWithProviders(<AgentActionsTab />, { company: company() });
    await waitFor(() => expect(screen.getByTestId("agent-action-sentence")).toHaveTextContent("Writer · Battlecards created a task"));
  });

  /**
   * The filter is the reason this surface is worth having: an agent repeatedly trying something it is not
   * allowed to do is the signal, and a log where it sits among ten thousand successes hides it.
   */
  it("asks the server for only the refusals when that filter is chosen", async () => {
    mockFetch(routes());
    renderWithProviders(<AgentActionsTab />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Refused" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("result=refused"), expect.anything()));
    expect(screen.getByRole("button", { name: "Refused" })).toHaveAttribute("aria-pressed", "true");
  });

  /** A plain download link: the page never holds ten thousand rows twice. */
  it("offers the CSV as a download rather than fetching it", async () => {
    mockFetch(routes());
    renderWithProviders(<AgentActionsTab />, { company: company() });
    const link = await screen.findByRole("link", { name: /Download CSV/ });
    expect(link).toHaveAttribute("download");
    expect(link).toHaveAttribute("href", `/api/v1/companies/${ids.company}/audit/agent-actions.csv`);
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining(".csv"), expect.anything());
  });
});
