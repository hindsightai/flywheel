import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, ids, me, project, writer } from "@/test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ProjectsPage } from "./projects-page";

const base = api(`/companies/${ids.company}`);
const routes = (items = [project()]): MockRoute[] => [
  { path: `${base}/projects`, body: { items } },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("ProjectsPage", () => {
  it("shows a table skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<ProjectsPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create project" })).toBeInTheDocument();
  });

  it("says what to do first when there are no projects", async () => {
    mockFetch(routes([]));
    renderWithProviders(<ProjectsPage />, { company: company() });
    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
  });

  it("lists key, name, status, goal, lead, and target", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectsPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: "OPS" })).closest("tr") as HTMLTableRowElement;
    expect(screen.getByRole("link", { name: "OPS" })).toHaveAttribute("href", `/c/acme/projects/${ids.project}`);
    expect(within(row).getByRole("link", { name: "Operations" })).toBeInTheDocument();
    expect(within(row).getByText("Active")).toBeInTheDocument();
    expect(await within(row).findByRole("link", { name: "Launch video 1" })).toHaveAttribute("href", "/c/acme/goals/video-1");
    expect(await within(row).findByText("Casey Morgan")).toBeInTheDocument();
    expect(within(row).getByText("—")).toBeInTheDocument();
  });

  it("creates a project with a key derived from the name", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes([]), { method: "POST", path: `${base}/projects`, body: project({ key: "OPERAT", goalId: null, lead: null }) }]);
    renderWithProviders(<ProjectsPage />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Create project" }));
    const dialog = await screen.findByRole("dialog", { name: "Create project" });
    await user.type(within(dialog).getByLabelText("Name"), "Operations");
    expect(within(dialog).getByLabelText("Key")).toHaveValue("OPERAT");
    await user.clear(within(dialog).getByLabelText("Key"));
    await user.type(within(dialog).getByLabelText("Key"), "acme");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The company already uses ACME.");
    await user.clear(within(dialog).getByLabelText("Key"));
    await user.type(within(dialog).getByLabelText("Key"), "operat");
    await user.click(within(dialog).getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Operations created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ key: "OPERAT", name: "Operations", summary: "", goalId: null, lead: null });
  });

  it("shows the server's duplicate-key conflict on the key field and clears it when the key changes", async () => {
    const user = userEvent.setup();
    mockFetch([...routes([]), { method: "POST", path: `${base}/projects`, status: 409, body: apiError("conflict", 'Project key "OPS" is already in use in this company', { field: "key" }) }]);
    renderWithProviders(<ProjectsPage />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Create project" }));
    const dialog = await screen.findByRole("dialog", { name: "Create project" });
    await user.type(within(dialog).getByLabelText("Name"), "Ops");
    await user.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent('Project key "OPS" is already in use in this company');
    expect(within(dialog).getByLabelText("Key")).toHaveAttribute("aria-invalid", "true");
    await user.type(within(dialog).getByLabelText("Key"), "X");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(within(dialog).getByLabelText("Key")).not.toHaveAttribute("aria-invalid");
  });

  /**
   * The Boss: "Site wide, references to issues aren't linked so the site navigation is completely broken."
   *
   * On this table the key and the name were links and the Lead was plain text, so the one page that maps work
   * to people could not reach a person.
   */
  it("makes the lead a link to that agent", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectsPage />, { company: company() });
    const lead = await screen.findByRole("link", { name: /Casey Morgan/ });
    expect(lead).toHaveAttribute("href", `/c/acme/agents/${ids.cmo}`);
  });
});
