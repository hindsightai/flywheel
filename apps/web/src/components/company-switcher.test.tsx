import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, company, otherCompany } from "@/test/fixtures";
import { mockFetch, pendingFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CompanySwitcher } from "./company-switcher";

describe("CompanySwitcher", () => {
  it("shows the current company and lists the others", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [company(), otherCompany()] } }]);
    renderWithProviders(<CompanySwitcher slug="acme" />);
    const trigger = await screen.findByRole("button", { name: "Switch company" });
    expect(await within(trigger).findByText("Acme Video")).toBeInTheDocument();

    await userEvent.setup().click(trigger);
    expect(await screen.findByRole("menuitem", { name: /Northwind/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Acme Video/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Create company" })).toBeInTheDocument();
  });

  it("switches company and remembers it", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [company(), otherCompany()] } }]);
    renderWithProviders(<CompanySwitcher slug="acme" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Switch company" }));
    await user.click(await screen.findByRole("menuitem", { name: /Northwind/ }));
    expect(useRouter().push).toHaveBeenCalledWith("/c/northwind/overview");
    expect(document.cookie).toContain("hos-last-company=northwind");
  });

  it("says there is no company yet on first run", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [] } }]);
    renderWithProviders(<CompanySwitcher />);
    expect(await screen.findByText("No company yet")).toBeInTheDocument();
  });

  it("shows the slug, not a verdict, while companies are still loading", () => {
    pendingFetch();
    renderWithProviders(<CompanySwitcher slug="acme" />);
    expect(screen.getByRole("button", { name: "Switch company" })).toHaveTextContent("acme");
    expect(screen.queryByText("No company yet")).toBeNull();
  });

  it("shows a skeleton while loading without a company in the URL", () => {
    pendingFetch();
    renderWithProviders(<CompanySwitcher />);
    expect(screen.getByTestId("company-switcher-skeleton")).toBeInTheDocument();
    expect(screen.queryByText("No company yet")).toBeNull();
  });
});
