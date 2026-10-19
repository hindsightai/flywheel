import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, ids, writer } from "@/test/fixtures";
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
    expect(screen.getByText("Hire your first agent to start building the org chart.")).toBeInTheDocument();
  });

  it("lists name, title, status, manager, and a dash for open tasks", async () => {
    mockFetch([{ path: agentsPath, body: { items: [cmo(), writer()] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: "Wren Ito" })).closest("tr");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLTableRowElement);
    expect(cells.getByText("Staff writer")).toBeInTheDocument();
    expect(cells.getByText("Active")).toBeInTheDocument();
    expect(cells.getByText("Casey Morgan")).toBeInTheDocument();
    expect(cells.getByText("—")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Wren Ito" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
    expect(within(screen.getByRole("link", { name: "Casey Morgan" }).closest("tr") as HTMLTableRowElement).getByText("No manager")).toBeInTheDocument();
  });

  it("hires an agent from the dialog", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      { method: "POST", path: agentsPath, body: writer() },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "Casey Morgan" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    await user.type(within(dialog).getByLabelText("Name"), "Wren Ito");
    await user.type(within(dialog).getByLabelText("Title"), "Staff writer");
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito hired"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "Wren Ito", title: "Staff writer", charter: "", reportsToAgentId: null });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows the server's field errors inline in the Hire dialog and keeps it open", async () => {
    const user = userEvent.setup();
    mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      { method: "POST", path: agentsPath, status: 400, body: apiError("validation_failed", "Request validation failed", { fields: [{ path: "title", message: "Title must be at most 120 characters" }] }) },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "Casey Morgan" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    await user.type(within(dialog).getByLabelText("Name"), "Wren Ito");
    await user.type(within(dialog).getByLabelText("Title"), "Staff writer");
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Title must be at most 120 characters");
    expect(alert).toHaveAttribute("id", "hire-title-message");
    expect(within(dialog).getByLabelText("Title")).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByLabelText("Title")).toHaveAttribute("aria-describedby", "hire-title-message");
    expect(within(dialog).getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
    expect(toast.error).toHaveBeenCalledWith("Request validation failed", undefined);
    expect(screen.getByRole("dialog", { name: "Hire agent" })).toBeInTheDocument();
  });
});
