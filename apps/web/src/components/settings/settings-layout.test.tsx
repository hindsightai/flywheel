import { screen, within } from "@testing-library/react";
import { company } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";
import { SettingsLayout } from "./settings-layout";

describe("SettingsLayout", () => {
  it("puts the thirteen settings pages in four groups on the left, under the organization's name", () => {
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
    expect(links).toEqual(["Acme Video", "Settings", "Who approves what", "People", "Secrets", "Environments", "Tools", "Browsers", "Export", "Import", "Plugins", "Supervisor", "Instance settings", "Instance plugins"]);
    expect(within(nav).queryByText(/Back to/)).toBeNull();
    expect(within(nav).getByRole("link", { name: "Acme Video" })).toHaveAttribute("href", "/c/acme");
    expect(within(nav).getByRole("link", { name: "Browsers" })).toHaveAttribute("href", "/c/acme/settings/browsers");
    for (const group of ["Organization", "Data", "Extend", "Instance"]) expect(within(nav).getByText(group)).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Secrets" })).toHaveAttribute("href", "/c/acme/settings/secrets");
    expect(within(nav).getByRole("link", { name: "Secrets" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Settings" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: "Instance settings" })).toHaveAttribute("href", "/instance/settings");
    expect(screen.getByText("page")).toBeInTheDocument();
  });

  it("marks General only at the area's root", () => {
    globalThis.__hosTestPathname = "/c/acme/settings";
    renderWithProviders(<SettingsLayout>x</SettingsLayout>, { company: company() });
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "People" })).not.toHaveAttribute("aria-current");
  });
});
