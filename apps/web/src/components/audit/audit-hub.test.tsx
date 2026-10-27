import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { activityHub, api, cmo, company, costBreakdown, costSummary, ids, me, run, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { NAV_ITEMS } from "@/components/nav-items";
import { AuditHub } from "./audit-hub";

const base = api(`/companies/${ids.company}`);
const routes = (hub = activityHub()): MockRoute[] => [
  { path: `${base}/activity`, body: hub },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [] } },
  { path: api("/me"), body: me() },
];

describe("AuditHub", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<AuditHub />, { company: company() });
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
  });

  it("offers eight tabs as addresses, and sits in the sidebar as the company's audit", async () => {
    mockFetch(routes());
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByText("Runs today")).toBeInTheDocument();
    const tabs = within(screen.getByRole("navigation", { name: "Audit views" })).getAllByRole("link");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Activity", "Runs", "Costs", "Budgets", "Timeline", "Agent actions", "Learnings", "Watch"]);
    expect(tabs[0]).toHaveAttribute("aria-current", "page");
    expect(tabs[2]).toHaveAttribute("href", "/?tab=costs");
    expect(NAV_ITEMS.map((item) => item.id)).toEqual(["chief", "overview", "inbox", "artifacts", "goals", "tasks", "projects", "routines", "agents", "skills", "connectors", "browser", "audit"]);
    expect(NAV_ITEMS.find((item) => item.id === "audit")?.segment).toBe("audit");
  });

  it("shows today's tiles, the recent runs with who ran them, and the feed", async () => {
    mockFetch(routes());
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByText("Runs today")).toBeInTheDocument();
    expect(screen.getByTitle("3")).toHaveTextContent("3");
    expect(screen.getByTitle("1")).toHaveTextContent("1"); // failed today
    expect(screen.getByTitle("$0.05")).toHaveTextContent("$0.05");
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText("Failed")).toBeInTheDocument();
    expect(await within(rows[0] as HTMLElement).findByRole("img", { name: "Wren Ito" })).toHaveAttribute("data-identity-palette");
    expect(within(rows[0] as HTMLElement).getByRole("link")).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run2}`);
    expect(within(rows[1] as HTMLElement).getByText("$0.01")).toBeInTheDocument();
    const feed = screen.getByRole("list", { name: "Recent activity" });
    expect(within(feed).getAllByRole("listitem")).toHaveLength(2);
    expect(await within(feed).findAllByText("Local Operator")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "View all" })).toHaveAttribute("href", "/c/acme/audit?tab=runs");
  });

  it("says what to do when nothing has run", async () => {
    mockFetch(routes(activityHub({ runs: [], today: { runs: 0, costCents: 0, failed: 0 } })));
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByText("No runs yet")).toBeInTheDocument();
  });

  it("filters the runs tab by agent and status through the server's query string", async () => {
    const user = userEvent.setup();
    globalThis.__hosTestSearch = "tab=runs";
    const calls = mockFetch([...routes(), { path: /\/runs(\?.*)?$/, body: { items: [run()], nextCursor: null } }]);
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Agent" }));
    await user.click(await screen.findByRole("option", { name: "Wren Ito" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${base}/runs?agentId=${ids.writer}`)).toBe(true));
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Failed" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${base}/runs?agentId=${ids.writer}&status=failed`)).toBe(true));
  });

  it("shows the costs as a tab, without the costs page's own frame", async () => {
    globalThis.__hosTestSearch = "tab=costs";
    mockFetch([...routes(), { path: `${base}/costs/summary`, body: costSummary() }, { path: /\/costs\/breakdown/, body: costBreakdown() }]);
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByText("Spent this month")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1); // the hub's header only
    expect(screen.getByRole("link", { name: "Costs" })).toHaveAttribute("aria-current", "page");
  });
});
