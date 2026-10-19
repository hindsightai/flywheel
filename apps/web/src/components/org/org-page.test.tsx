import { screen, within } from "@testing-library/react";
import { api, company, ids, orgChart } from "@/test/fixtures";
import { mockFetch, pendingFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OrgPage } from "./org-page";

const chartPath = api(`/companies/${ids.company}/org-chart`);

describe("OrgPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<OrgPage />, { company: company() });
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
  });

  it("points at hiring when the chart is empty", async () => {
    mockFetch([{ path: chartPath, body: { roots: [] } }]);
    renderWithProviders(<OrgPage />, { company: company() });
    expect(await screen.findByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to agents" })).toHaveAttribute("href", "/c/acme/agents");
  });

  it("renders the tree with reports nested under their manager and links to each agent", async () => {
    mockFetch([{ path: chartPath, body: orgChart() }]);
    renderWithProviders(<OrgPage />, { company: company() });
    const tree = await screen.findByRole("tree");
    const items = within(tree).getAllByRole("treeitem");
    expect(items).toHaveLength(2);
    const root = items[0] as HTMLElement;
    expect(within(root).getByRole("link", { name: /Casey Morgan/ })).toHaveAttribute("href", `/c/acme/agents/${ids.cmo}`);
    expect(within(root).getByRole("group")).toBeInTheDocument();
    expect(within(within(root).getByRole("group")).getByRole("link", { name: /Wren Ito/ })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
  });
});
