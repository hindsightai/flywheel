import { screen } from "@testing-library/react";
import { api, cmo, company, ids, writer } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OverviewPage } from "./overview-page";

describe("OverviewPage", () => {
  it("counts active agents and explains that activity arrives next", async () => {
    mockFetch([{ path: api(`/companies/${ids.company}/agents`), body: { items: [cmo(), writer({ status: "paused" })] } }]);
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
    expect(await screen.findByText("Active agents")).toBeInTheDocument();
    expect(screen.getByTitle("1")).toHaveTextContent("1");
    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getByText("No activity yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute("href", "/c/acme/agents");
  });
});
