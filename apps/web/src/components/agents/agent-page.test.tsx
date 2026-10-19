import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { agentMemory, api, cmo, company, ids, me, task, writer } from "@/test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AgentPage } from "./agent-page";

const base = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [
  { path: `${base}/agents/${ids.writer}`, body: writer() },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/agents/${ids.writer}/memory`, body: agentMemory() },
];

describe("AgentPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(screen.getByTestId("page-skeleton")).toBeInTheDocument();
  });

  it("renders the profile, the properties pane, and the memory scope card", async () => {
    mockFetch(routes());
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Wren Ito" })).toBeInTheDocument();
    expect(screen.getAllByText("Staff writer").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Active").length).toBeGreaterThan(0);
    expect(await screen.findByRole("combobox", { name: "Manager" })).toHaveTextContent("Casey Morgan");
    expect(screen.getByText("No direct reports")).toBeInTheDocument();

    const card = await screen.findByTestId("memory-scope-card");
    await within(card).findByText("Reads");
    // Twice in the tag lists (reads, writes to) and once more as the default write tag.
    expect(within(card).getAllByText("agent:writer")).toHaveLength(3);
    expect(within(card).getAllByText("team:cmo")).toHaveLength(2);
    expect(within(card).getByText("3")).toBeInTheDocument();
    expect(within(card).getByText("hos-acme")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Open in Hindsight" })).toHaveAttribute("href", "http://localhost:3001/banks/hos-acme");
  });

  it("saves the charter", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: `${base}/agents/${ids.writer}`, body: (body: unknown) => writer({ charter: (body as { charter: string }).charter }) }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    const editor = await screen.findByRole("textbox", { name: "Charter" });
    expect(screen.getByRole("button", { name: "Save charter" })).toBeDisabled();
    await user.type(editor, "Write clearly.");
    await user.click(screen.getByRole("button", { name: "Save charter" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Charter saved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ charter: "Write clearly." });
  });

  it("retires the agent after confirmation and names where reports go", async () => {
    const user = userEvent.setup();
    // The hook invalidates the company after retiring, so the GET routes must serve the retired agent from then on.
    let current = writer();
    const calls = mockFetch([
      { path: `${base}/agents/${ids.writer}`, body: () => current },
      { path: `${base}/agents`, body: () => ({ items: [cmo(), current] }) },
      { path: `${base}/agents/${ids.writer}/memory`, body: agentMemory() },
      { method: "POST", path: `${base}/agents/${ids.writer}/retire`, status: 200, body: () => (current = writer({ status: "retired", reportsToAgentId: null })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Retire agent" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Retire Wren Ito?" });
    expect(dialog).toHaveTextContent("Direct reports move to Casey Morgan.");
    await user.click(within(dialog).getByRole("button", { name: "Retire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito retired"));
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/retire"))).toBe(true);
    expect(await screen.findAllByText("Retired")).not.toHaveLength(0);
  });

  it("explains when the memory scope needs Hindsight", async () => {
    mockFetch([...routes().slice(0, 2), { path: `${base}/agents/${ids.writer}/memory`, status: 502, body: apiError("hindsight_unavailable", "Hindsight unreachable: connect ECONNREFUSED", { operation: "countDocuments" }) }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByText("Hindsight unreachable")).toBeInTheDocument();
    expect(screen.getByText("Hindsight unreachable: connect ECONNREFUSED")).toBeInTheDocument();
  });

  it("keeps an unsaved charter draft when the manager changes", async () => {
    const user = userEvent.setup();
    // Stateful: the PATCH moves the agent to a newer updatedAt, as the server would, and the GETs serve it from then on.
    let current = writer();
    mockFetch([
      { path: `${base}/agents/${ids.writer}`, body: () => current },
      { path: `${base}/agents`, body: () => ({ items: [cmo(), current] }) },
      { path: `${base}/agents/${ids.writer}/memory`, body: agentMemory() },
      { method: "PATCH", path: `${base}/agents/${ids.writer}`, body: (body: unknown) => (current = writer({ ...(body as Partial<ReturnType<typeof writer>>), updatedAt: "2026-10-18T13:00:00.000Z" })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    const editor = await screen.findByRole("textbox", { name: "Charter" });
    await user.type(editor, "Keep me.");
    await user.click(await screen.findByRole("combobox", { name: "Manager" }));
    await user.click(await screen.findByRole("option", { name: "No manager" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Manager updated"));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Manager" })).toHaveTextContent("No manager"));
    expect(screen.getByRole("textbox", { name: "Charter" })).toHaveValue("Keep me.");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("disables Retire until the agents list has loaded, since the dialog names where reports go", async () => {
    mockFetch([
      { path: `${base}/agents/${ids.writer}`, body: writer() },
      { path: `${base}/agents`, body: new Promise<never>(() => {}) },
      { path: `${base}/agents/${ids.writer}/memory`, body: agentMemory() },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByRole("button", { name: "Retire agent" })).toBeDisabled();
  });

  it("renders the memory scope card without a link when the bank has no Hindsight URL", async () => {
    mockFetch([...routes().slice(0, 2), { path: `${base}/agents/${ids.writer}/memory`, body: { ...agentMemory(), hindsightUrl: undefined } }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    const card = await screen.findByTestId("memory-scope-card");
    expect(await within(card).findByText("hos-acme")).toBeInTheDocument();
    expect(within(card).queryByRole("link", { name: "Open in Hindsight" })).toBeNull();
  });

  it("lists the tasks assigned to the agent on the Tasks tab", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(), { path: `${base}/tasks?assignee=agent%3A${ids.writer}`, body: { items: [task()], nextCursor: null } }, { path: api("/me"), body: me() }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    await user.click(await screen.findByRole("tab", { name: "Tasks" }));
    expect(await screen.findByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(screen.getByText("Write the script")).toBeInTheDocument();
  });

  it("shows the agent's documents on the Documents tab", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(), { path: `${base}/documents?ownerKind=agent&ownerId=${ids.writer}`, body: { items: [] } }, { path: api("/me"), body: me() }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    await user.click(await screen.findByRole("tab", { name: "Documents" }));
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
  });
});
