import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { teamRoutes } from "@/components/teams/test-fixtures";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { plugin, pluginKey } from "@/components/plugins/test-fixtures";
import { SettingsLayout } from "./settings-layout";

describe("SettingsLayout", () => {
  it("lists the sections beside the rail, with a way back to the team and the technical pages under Advanced", async () => {
    mockFetch(teamRoutes());
    window.localStorage.setItem("hos-last-team:acme", "video-production");
    globalThis.__hosTestPathname = "/c/acme/settings/secrets";
    renderWithProviders(
      <SettingsLayout>
        <div>page</div>
      </SettingsLayout>,
      { company: company() },
    );
    const nav = screen.getByTestId("settings-nav");
    expect(await within(nav).findByRole("link", { name: "Back to Video Production" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    const links = within(nav).getAllByRole("link").map((link) => link.textContent);
    expect(links).toEqual(["Back to Video Production", "Settings", "Agents", "Connectors", "Audit", "Secrets", "Export", "Import", "Plugins"]);
    for (const group of ["Organization", "Data", "Extend"]) expect(within(nav).getByText(group)).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Secrets" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Settings" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: "Agents" })).toHaveAttribute("href", "/c/acme/agents");
    expect(within(nav).getByRole("link", { name: "Connectors" })).toHaveAttribute("href", "/c/acme/connectors");
    expect(within(nav).getByRole("link", { name: "Audit" })).toHaveAttribute("href", "/c/acme/audit");
    // Advanced starts closed. It holds the six technical pages.
    const advanced = within(nav).getByRole("button", { name: "Advanced" });
    expect(advanced).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).queryByRole("link", { name: "Supervisor" })).toBeNull();
    await userEvent.setup().click(advanced);
    expect(advanced).toHaveAttribute("aria-expanded", "true");
    const more = within(nav).getAllByRole("link").map((link) => link.textContent);
    expect(more.slice(more.indexOf("Plugins") + 1)).toEqual(["Supervisor", "Environments", "Tools", "Browsers", "Instance settings", "Instance plugins"]);
    expect(within(nav).getByRole("link", { name: "Browsers" })).toHaveAttribute("href", "/c/acme/settings/browsers");
    expect(within(nav).getByRole("link", { name: "Instance settings" })).toHaveAttribute("href", "/instance/settings");
    expect(screen.getByText("page")).toBeInTheDocument();
  });

  it("opens Advanced on a page inside it", () => {
    globalThis.__hosTestPathname = "/c/acme/settings/tools";
    renderWithProviders(<SettingsLayout>x</SettingsLayout>, { company: company() });
    const nav = screen.getByTestId("settings-nav");
    expect(within(nav).getByRole("button", { name: "Advanced" })).toHaveAttribute("aria-expanded", "true");
    expect(within(nav).getByRole("link", { name: "Tools" })).toHaveAttribute("aria-current", "page");
  });

  it("goes back to Home when the organization has no team", async () => {
    mockFetch(teamRoutes({ teams: [], functions: [] }));
    globalThis.__hosTestPathname = "/c/acme/settings";
    renderWithProviders(<SettingsLayout>x</SettingsLayout>, { company: company() });
    expect(await within(screen.getByTestId("settings-nav")).findByRole("link", { name: "Back to Home" })).toHaveAttribute("href", "/c/acme");
  });

  it("offers the sections as a select on a phone, and opens the one picked", async () => {
    globalThis.__hosTestPathname = "/c/acme/settings/secrets";
    renderWithProviders(<SettingsLayout>x</SettingsLayout>, { company: company() });
    const select = screen.getByRole("combobox", { name: "Settings section" });
    expect(select.closest("[data-testid=settings-phone]")).toHaveClass("md:hidden");
    expect(select).toHaveValue("/c/acme/settings/secrets");
    expect(within(select).getAllByRole("option")).toHaveLength(14);
    await userEvent.setup().selectOptions(select, "/c/acme/settings/tools");
    expect(useRouter().push).toHaveBeenCalledWith("/c/acme/settings/tools");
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
    expect(links.slice(links.indexOf("Plugins"))).toEqual(["Plugins", "Weekly report", "Hello"]);
  });

  it("marks General only at the area's root", () => {
    globalThis.__hosTestPathname = "/c/acme/settings";
    renderWithProviders(<SettingsLayout>x</SettingsLayout>, { company: company() });
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Secrets" })).not.toHaveAttribute("aria-current");
  });
});
