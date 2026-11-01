import { screen, within } from "@testing-library/react";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { plugin, pluginKey } from "@/components/plugins/test-fixtures";
import { SettingsLayout } from "./settings-layout";

describe("SettingsLayout", () => {
  it("puts the fifteen settings pages in four groups on the left, under the organization's name", () => {
    globalThis.__hosTestPathname = "/c/acme/settings/secrets";
    renderWithProviders(
      <SettingsLayout>
        <div>page</div>
      </SettingsLayout>,
      { company: company() },
    );
    const nav = screen.getByTestId("settings-nav");
    const links = within(nav).getAllByRole("link").map((link) => link.textContent);
    // P8: the organization's name leads home. The menu has no "Back to" line, because it is the one menu.
    expect(links).toEqual(["Acme Video", "Settings", "Agents", "Connectors", "Audit", "Secrets", "Environments", "Tools", "Browsers", "Export", "Import", "Plugins", "Supervisor", "Instance settings", "Instance plugins"]);
    expect(within(nav).queryByText(/Back to/)).toBeNull();
    expect(within(nav).getByRole("link", { name: "Acme Video" })).toHaveAttribute("href", "/c/acme");
    expect(within(nav).getByRole("link", { name: "Browsers" })).toHaveAttribute("href", "/c/acme/settings/browsers");
    for (const group of ["Organization", "Data", "Extend", "Instance"]) expect(within(nav).getByText(group)).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Secrets" })).toHaveAttribute("href", "/c/acme/settings/secrets");
    expect(within(nav).getByRole("link", { name: "Secrets" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Settings" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: "Instance settings" })).toHaveAttribute("href", "/instance/settings");
    expect(within(nav).getByRole("link", { name: "Agents" })).toHaveAttribute("href", "/c/acme/agents");
    expect(within(nav).getByRole("link", { name: "Connectors" })).toHaveAttribute("href", "/c/acme/connectors");
    expect(within(nav).getByRole("link", { name: "Audit" })).toHaveAttribute("href", "/c/acme/audit");
    expect(screen.getByText("page")).toBeInTheDocument();
  });

  it("marks Agents on an agent's own page, where the settings nav also draws", () => {
    globalThis.__hosTestPathname = "/c/acme/agents/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f00";
    renderWithProviders(<SettingsLayout>x</SettingsLayout>, { company: company() });
    expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Settings" })).not.toHaveAttribute("aria-current");
  });

  it("adds the pages plugins declared, for this organization, in their order, under Extend", async () => {
    const second = plugin({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f99", pluginKey: "acme.reports", displayName: "Reports", ui: [{ kind: "page", key: "weekly", displayName: "Weekly report", entry: "weekly.html", entityTypes: [], nav: "company", order: 5, url: "/_plugins/acme.reports/ui/weekly.html" }, { kind: "page", key: "hidden", displayName: "Hidden", entry: "h.html", entityTypes: [], nav: null, order: 1, url: "/_plugins/acme.reports/ui/h.html" }] });
    mockFetch([{ path: api(`/companies/${ids.company}/plugins`), body: { items: [plugin(), second] } }]);
    globalThis.__hosTestPathname = `/c/acme/p/${pluginKey}/home`;
    renderWithProviders(<SettingsLayout>x</SettingsLayout>, { company: company() });
    const nav = screen.getByTestId("settings-nav");
    expect(await within(nav).findByRole("link", { name: "Weekly report" })).toHaveAttribute("href", "/c/acme/p/acme.reports/weekly");
    expect(within(nav).getByRole("link", { name: "Hello" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).queryByRole("link", { name: "Hidden" })).toBeNull();
    const links = within(nav).getAllByRole("link").map((link) => link.textContent);
    expect(links.slice(links.indexOf("Plugins"), links.indexOf("Instance settings"))).toEqual(["Plugins", "Supervisor", "Weekly report", "Hello"]);
  });

  it("marks General only at the area's root", () => {
    globalThis.__hosTestPathname = "/c/acme/settings";
    renderWithProviders(<SettingsLayout>x</SettingsLayout>, { company: company() });
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Secrets" })).not.toHaveAttribute("aria-current");
  });
});
