import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, cmo, company, ids, me, overview, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OverviewPage } from "./overview-page";

const base = api(`/companies/${ids.company}`);
const routes = (data = overview()): MockRoute[] => [
  { path: `${base}/overview`, body: data },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [] } },
  { path: api("/me"), body: me() },
];

describe("OverviewPage", () => {
  it("shows tile skeletons while loading", () => {
    pendingFetch();
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(screen.getAllByTestId("card-skeleton").length).toBeGreaterThanOrEqual(3);
  });

  it("renders live counts and the activity feed with before and after values", async () => {
    mockFetch(routes());
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("Active agents")).toBeInTheDocument();
    expect(screen.getByTitle("2")).toHaveTextContent("2"); // active agents
    expect(screen.getByTitle("5")).toHaveTextContent("5"); // open tasks: triage 1 + todo 2 + in_progress 1 + in_review 1
    expect(screen.getByTitle("4")).toHaveTextContent("4"); // awaiting you

    const feed = screen.getByRole("list", { name: "Recent activity" });
    const rows = within(feed).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(await within(rows[0] as HTMLElement).findByText("Local Operator")).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText("commented")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("changed the status")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("Triage")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("Todo")).toBeInTheDocument();
  });

  it("offers Hire agent and Create task from the empty feed and opens each dialog in place", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(overview({ recentActivity: [] })), { path: `${base}/goals`, body: { items: [] } }]);
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("No activity yet")).toBeInTheDocument();
    expect(screen.getByText("Hire an agent, then create a task and assign it. The feed starts with the first change.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    expect(await screen.findByRole("dialog", { name: "Hire agent" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Create task" }));
    expect(await screen.findByRole("dialog", { name: "Create task" })).toBeInTheDocument();
  });
});
