import { screen } from "@testing-library/react";
import { agent, api, company, ids, liveRun, me, taskDetail } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AgentOnIt } from "./agent-on-it";

const taskId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f61";
const runId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f91";
const base = api(`/companies/${ids.company}`);

const routes = (runs: ReturnType<typeof liveRun>[]): MockRoute[] => [
  { path: `${base}/tasks/${taskId}`, body: taskDetail({ id: taskId, identifier: "ACME-12", assignee: { kind: "agent", id: ids.cmo } }) },
  { path: `${base}/tasks/${taskId}/runs`, body: { items: runs, nextCursor: null } },
  { path: new RegExp(`/runs/${runId}/events`), body: { items: [], nextAfter: null } },
  { path: `${base}/tasks/${taskId}/thread`, body: { items: [] } },
  { path: `${base}/agents`, body: { items: [agent({ name: "Watcher" })] } },
  { path: `${base}/projects`, body: { items: [] } },
  { path: api("/me"), body: me() },
  { path: new RegExp(`${base}/artifacts\\?taskId=${taskId}$`), body: { items: [], groups: [], total: 0 } },
];

describe("AgentOnIt", () => {
  it("shows the live run of the work item's task, and a box to message the agent", async () => {
    mockFetch(routes([liveRun({ id: runId, agentId: ids.cmo, taskId })]));
    renderWithProviders(<AgentOnIt companyId={ids.company} taskId={taskId} />, { company: company() });
    expect(await screen.findByText("Watcher is on it")).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: "Watcher is working" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveAttribute("placeholder", expect.stringMatching(/Message Watcher/));
  });

  it("says what the agent did once no run is live", async () => {
    mockFetch(routes([]));
    renderWithProviders(<AgentOnIt companyId={ids.company} taskId={taskId} />, { company: company() });
    expect(await screen.findByText("What the agent did")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Comment" })).toBeInTheDocument();
  });
});
