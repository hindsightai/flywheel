import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/render";
import { AppSidebar } from "./app-sidebar";

describe("AppSidebar", () => {
  it("links every section under the company and marks the current one", () => {
    globalThis.__hosTestPathname = "/c/acme/agents/019a";
    renderWithProviders(<AppSidebar slug="acme" />);
    expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute("href", "/c/acme/agents");
    expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/c/acme/overview");
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
    for (const name of ["Inbox", "Org chart", "Tasks", "Projects", "Goals", "Settings"]) {
      expect(screen.getByRole("link", { name })).toBeInTheDocument();
    }
  });

  it("remembers the collapsed state in localStorage", async () => {
    const user = userEvent.setup();
    const first = renderWithProviders(<AppSidebar slug="acme" />);
    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(window.localStorage.getItem("hos-sidebar")).toBe("collapsed");
    expect(screen.queryByText("Agents")).toBeNull();
    first.unmount();

    renderWithProviders(<AppSidebar slug="acme" />);
    expect(await screen.findByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
  });
});
