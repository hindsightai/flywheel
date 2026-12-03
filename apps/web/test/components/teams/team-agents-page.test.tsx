import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, cmo, company, ids, writer } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { team } from "@/components/teams/test-fixtures";
import { TeamAgentsPage } from "../../../src/components/teams/team-agents-page";

const base = api(`/companies/${ids.company}`);
const ours = team({ agentIds: [ids.cmo, ids.writer], leadAgentId: ids.cmo, leadAgentName: "Casey Morgan" });

const render = () => {
  const calls = mockFetch([
    { path: `${base}/teams`, body: { items: [ours] } },
    { path: `${base}/agents`, body: { items: [cmo(), writer(), writer({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fe1", slug: "other", name: "Other team agent" })] } },
    { path: new RegExp(`^${api("/instance/harnesses")}`), body: { items: [] } },
    { path: `${base}/runs/live`, body: { items: [] } },
    { method: "PATCH", path: `${base}/teams/${ours.id}`, body: (patch: Record<string, unknown>) => ({ ...ours, ...patch }) },
  ]);
  renderWithProviders(<TeamAgentsPage teamSlug="video-production" />, { company: company() });
  return calls;
};

describe("TeamAgentsPage", () => {
  /** The rail's "All agents" opened the organization's list inside its settings. The team's agents are here. */
  it("lists the team's agents only, under the team's name, with each row opening the agent inside the team", async () => {
    render();
    expect(await screen.findByRole("heading", { level: 1, name: "Video Production agents" })).toBeInTheDocument();
    const header = screen.getByTestId("page-header");
    expect(within(header).getByRole("link", { name: "Video Production" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    expect(await screen.findByText("Wren Ito")).toBeInTheDocument();
    expect(screen.queryByText("Other team agent")).toBeNull();
    expect(screen.getByRole("link", { name: /Wren Ito/ })).toHaveAttribute("href", `/c/acme/teams/video-production/agents/${ids.writer}`);
  });

  it("puts the lead first, wherever its name falls", async () => {
    mockFetch([
      { path: `${base}/teams`, body: { items: [{ ...ours, leadAgentId: ids.writer, leadAgentName: "Wren Ito" }] } },
      { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
      { path: new RegExp(`^${api("/instance/harnesses")}`), body: { items: [] } },
      { path: `${base}/runs/live`, body: { items: [] } },
    ]);
    renderWithProviders(<TeamAgentsPage teamSlug="video-production" />, { company: company() });
    const list = await screen.findByRole("list", { name: "Agents" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Wren Ito"));
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("Casey Morgan");
  });

  it("makes an agent the lead with the team's PATCH", async () => {
    const calls = render();
    await userEvent.click(await screen.findByRole("button", { name: "Make lead" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ leadAgentId: ids.writer }));
  });

  it("asks once on the row, then takes the agent out of the team", async () => {
    const calls = render();
    await userEvent.click(await screen.findByRole("button", { name: "Remove Wren Ito from the team" }));
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    expect(screen.getByRole("group", { name: "Take Wren Ito out of the team?" })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("group", { name: "Take Wren Ito out of the team?" })).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ agentIds: [ids.cmo] }));
  });
});
