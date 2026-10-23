import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { agent, api, blocked, cmo, company, hired, ids, writer } from "@/test/fixtures";
import { apiError, mockFetch, pendingFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AgentsPage } from "./agents-page";

const agentsPath = api(`/companies/${ids.company}/agents`);

describe("AgentsPage", () => {
  it("shows a table skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<AgentsPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hire agent" })).toBeInTheDocument();
  });

  it("says what to do first when nobody is hired", async () => {
    mockFetch([{ path: agentsPath, body: { items: [] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    expect(await screen.findByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByText("Hire your first agent. Pick a role; the rest is filled in.")).toBeInTheDocument();
  });

  it("lists name, role, title, status, and manager", async () => {
    mockFetch([{ path: agentsPath, body: { items: [cmo(), writer()] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: "Wren Ito" })).closest("tr");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLTableRowElement);
    expect(cells.getByText("Engineer")).toBeInTheDocument();
    expect(cells.getByText("Staff writer")).toBeInTheDocument();
    expect(cells.getByText("Active")).toBeInTheDocument();
    expect(cells.getByText("Casey Morgan")).toBeInTheDocument();
    expect(cells.queryByText("—")).toBeNull();
    expect(screen.getByRole("link", { name: "Wren Ito" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
    expect(within(screen.getByRole("link", { name: "Casey Morgan" }).closest("tr") as HTMLTableRowElement).getByText("No manager")).toBeInTheDocument();
  });

  it("hires from the role alone: no title field, nothing but the role in the request", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      { method: "POST", path: agentsPath, body: hired(writer({ name: "Engineer", slug: "engineer", title: "Software Engineer", reportsToAgentId: null })) },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "Casey Morgan" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).queryByLabelText("Title")).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: "Manager" })).toBeNull();
    expect(within(dialog).getAllByRole("radio")).toHaveLength(13);
    await user.click(within(dialog).getByRole("radio", { name: "Engineer" }));
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "Engineer");
    expect(within(dialog).getByLabelText("Name")).toHaveAccessibleDescription("Optional. Defaults to Engineer.");
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Engineer hired"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ role: "engineer" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("names the agent when typed and sends the manager chosen behind More", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      { method: "POST", path: agentsPath, body: hired() },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "Casey Morgan" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    await user.click(within(dialog).getByRole("radio", { name: "Engineer" }));
    await user.type(within(dialog).getByLabelText("Name"), "Wren Ito");
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Manager" }));
    await user.click(await screen.findByRole("option", { name: /Casey Morgan/ }));
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito hired"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ role: "engineer", name: "Wren Ito", reportsToAgentId: ids.cmo });
  });

  it("defaults the role to CEO until the company has one, then to Generalist reporting to the CEO", async () => {
    const user = userEvent.setup();
    mockFetch([{ path: agentsPath, body: { items: [] } }]);
    const first = renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByText("No agents yet");
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    let dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).getByRole("radio", { name: "CEO" })).toBeChecked();
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "CEO");
    first.unmount();

    mockFetch([{ path: agentsPath, body: { items: [agent({ role: "ceo", name: "CEO", slug: "ceo", title: "Chief Executive Officer" })] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "CEO" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).getByRole("radio", { name: "Generalist" })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    expect(within(dialog).getByRole("combobox", { name: "Manager" })).toHaveTextContent("CEO");
  });

  it("shows the server's field errors inline in the Hire dialog and keeps it open", async () => {
    const user = userEvent.setup();
    mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      {
        method: "POST",
        path: agentsPath,
        status: 400,
        body: apiError("validation_failed", "Request validation failed", { fields: [{ path: "name", message: "Provide a name with at least two letters or digits" }] }),
      },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "Casey Morgan" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    await user.type(within(dialog).getByLabelText("Name"), "!");
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Provide a name with at least two letters or digits");
    expect(alert).toHaveAttribute("id", "hire-name-message");
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("aria-describedby", "hire-name-message");
    expect(toast.error).toHaveBeenCalledWith("Request validation failed", undefined);
    expect(screen.getByRole("dialog", { name: "Hire agent" })).toBeInTheDocument();
  });

  it("puts the agent's reason sentence under its status badge", async () => {
    const stuck = writer({ status: "paused", runtime: { ...writer().runtime, pausedAt: "2026-10-19T10:00:00.000Z", blockedReason: blocked("agent_paused", { agent: "Wren Ito" }) } });
    mockFetch([{ path: agentsPath, body: { items: [cmo(), stuck] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: "Wren Ito" })).closest("tr") as HTMLTableRowElement;
    expect(within(row).getByText("Paused")).toBeInTheDocument();
    expect(within(row).getByRole("status")).toHaveTextContent("Wren Ito is paused. Resume the agent to continue.");
    expect(within(screen.getByRole("link", { name: "Casey Morgan" }).closest("tr") as HTMLTableRowElement).queryByRole("status")).toBeNull();
  });

  it("hires with no key screen: the key issued at hire is returned to API clients and never shown here", async () => {
    const user = userEvent.setup();
    const hire = hired();
    mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      { method: "POST", path: agentsPath, body: hire },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "Casey Morgan" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).getAllByRole("textbox")).toHaveLength(1); // the optional name; nothing about how the agent runs
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito hired"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(hire.apiKey.token)).toBeNull();
    expect(screen.queryByDisplayValue(hire.apiKey.token)).toBeNull();
  });
});
