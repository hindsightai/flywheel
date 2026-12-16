import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company } from "@test/fixtures";
import { apiError, mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CompanyProvider, useCompany } from "../../src/components/company-context";

function Probe() {
  const c = useCompany();
  return <div>Resolved {c.name}</div>;
}

describe("CompanyProvider", () => {
  it("resolves the slug, exposes the company, and remembers it", async () => {
    mockFetch([{ path: api("/companies/by-slug/acme"), body: company() }]);
    renderWithProviders(
      <CompanyProvider slug="acme">
        <Probe />
      </CompanyProvider>,
    );
    expect(screen.getByTestId("page-skeleton")).toBeInTheDocument();
    expect(await screen.findByText("Resolved Acme Video")).toBeInTheDocument();
    expect(document.cookie).toContain("flywheel-last-company=acme");
  });

  it("shows a not-found state with a way out and forgets the cookie", async () => {
    document.cookie = "flywheel-last-company=gone; path=/";
    mockFetch([{ path: api("/companies/by-slug/gone"), status: 404, body: apiError("not_found", "Organization not found") }]);
    renderWithProviders(
      <CompanyProvider slug="gone">
        <Probe />
      </CompanyProvider>,
    );
    expect(await screen.findByText("Organization not found")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Create an organization" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create an organization" }));
    expect(await screen.findByRole("dialog", { name: "New organization" })).toBeInTheDocument();
    expect(document.cookie).not.toContain("flywheel-last-company=gone");
  });
});
