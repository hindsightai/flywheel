import { screen, within } from "@testing-library/react";
import { activityHub, api, cmo, company, ids, me, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AppSidebar } from "@/components/app-sidebar";
import { NAV_ITEMS } from "@/components/nav-items";
import { ActivityPage } from "./activity-page";

const base = api(`/companies/${ids.company}`);
const routes = (hub = activityHub()): MockRoute[] => [
  { path: `${base}/activity`, body: hub },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [] } },
  { path: api("/me"), body: me() },
];

describe("ActivityPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<ActivityPage />, { company: company() });
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
  });

  it("shows today's tiles, the recent runs, and the feed", async () => {
    mockFetch(routes());
    renderWithProviders(<ActivityPage />, { company: company() });
    expect(await screen.findByText("Runs today")).toBeInTheDocument();
    expect(screen.getByTitle("3")).toHaveTextContent("3");
    expect(screen.getByTitle("1")).toHaveTextContent("1"); // failed today
    expect(screen.getByTitle("$0.05")).toHaveTextContent("$0.05");
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText("Failed")).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByRole("link")).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run2}`);
    expect(within(rows[1] as HTMLElement).getByText("Assigned")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("$0.01")).toBeInTheDocument();
    const feed = screen.getByRole("list", { name: "Recent activity" });
    expect(within(feed).getAllByRole("listitem")).toHaveLength(2);
    expect(await within(feed).findAllByText("Local Operator")).toHaveLength(2);
  });

  it("says what to do when nothing has run, and sits in the sidebar under Company", async () => {
    mockFetch(routes(activityHub({ runs: [], today: { runs: 0, costCents: 0, failed: 0 } })));
    renderWithProviders(<ActivityPage />, { company: company() });
    expect(await screen.findByText("No runs yet")).toBeInTheDocument();
    expect(NAV_ITEMS.map((item) => item.id)).toEqual(["inbox", "approvals", "decisions", "overview", "agents", "skills", "chats", "connectors", "org", "tasks", "routines", "cases", "pipelines", "learnings", "projects", "goals", "artifacts", "status", "activity", "costs", "tools", "environments", "secrets", "people", "settings"]);
    renderWithProviders(<AppSidebar slug="acme" />);
    expect(screen.getByRole("link", { name: "Activity" })).toHaveAttribute("href", "/c/acme/activity");
  });
});
