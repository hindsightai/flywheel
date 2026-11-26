import { screen, waitFor, within } from "@testing-library/react";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { teamRoutes } from "@/components/teams/test-fixtures";
import userEvent from "@testing-library/user-event";
import { PageHeader } from "@/components/shell/page-header";
import { ShellProvider } from "@/components/shell/shell-context";
import { SidebarWithInbox } from "../../src/components/sidebar-with-inbox";

const routes = () => [
  { path: api("/companies/by-slug/acme"), body: company() },
  { path: api("/companies"), body: { items: [company()] } },
  { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } },
  { path: api(`/companies/${ids.company}/plugins`), body: { items: [] } },
  ...teamRoutes(),
];

describe("SidebarWithInbox", () => {
  /**
   * P2.6 took the Inbox row out of the rail, so the rail no longer asks for the badge counts. The one number
   * it carries is what the person owes, and it reads that from the list the Waiting on you row opens.
   */
  it("reads the queue rather than the badge counts", async () => {
    mockFetch(routes());
    renderWithProviders(<SidebarWithInbox slug="acme" />, { company: company() });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/waiting"), expect.anything()));
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining("/sidebar-badges"), expect.anything());
  });

  /** The owner keeps the rail and the account menu inside Organization settings. The settings sections sit beside the rail. */
  it.each(["/c/acme/settings/secrets", "/c/acme/agents", "/c/acme/connectors/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f00", "/c/acme/audit", "/c/acme/p/acme.hello/home", "/c/acme/tasks"])(
    "keeps the rail on %s",
    async (pathname) => {
      globalThis.__hosTestPathname = pathname;
      mockFetch(routes());
      renderWithProviders(<SidebarWithInbox slug="acme" />, { company: company() });
      expect(await screen.findByTestId("shell-rail")).not.toHaveClass("md:hidden");
      expect(await screen.findByRole("button", { name: /Account menu/ })).toBeInTheDocument();
      globalThis.__hosTestPathname = "/c/acme/tasks";
    },
  );

  it("shows the count beside Waiting on you", async () => {
    mockFetch(routes());
    renderWithProviders(<SidebarWithInbox slug="acme" />, { company: company() });
    const [link] = await screen.findAllByRole("link", { name: /Waiting on you/ });
    await waitFor(() => expect(link).toHaveAccessibleName("Waiting on you, 1 item"));
  });

  it("shows no count when nothing waits, rather than a zero", async () => {
    // First match wins in the mock, so the empty queue goes before the table it replaces a row of.
    mockFetch([{ path: api(`/companies/${ids.company}/waiting`), body: { groups: [], changeRequestedTaskIds: [] } }, ...routes()]);
    renderWithProviders(<SidebarWithInbox slug="acme" />, { company: company() });
    const [link] = await screen.findAllByRole("link", { name: /Waiting on you/ });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/waiting"), expect.anything()));
    expect(within(link!).queryByText("0")).toBeNull();
    expect(link).toHaveTextContent(/^Waiting on you$/);
  });

  /** Below 768px the menu button in the page header opens the full rail as a drawer. */
  it("opens the full rail as a drawer from the page header's menu button, with the team, its counts and its agents", async () => {
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    mockFetch(routes());
    renderWithProviders(
      <ShellProvider>
        <SidebarWithInbox slug="acme" />
        <PageHeader title="Team" />
      </ShellProvider>,
      { company: company() },
    );
    const open = screen.getByRole("button", { name: "Open the menu" });
    expect(open).toHaveClass("md:hidden");
    await userEvent.setup().click(open);
    const drawer = await screen.findByRole("dialog", { name: "Navigation" });
    expect(drawer).toHaveClass("md:hidden");
    expect(await within(drawer).findByRole("button", { name: /^Change team\. Now showing Video Production in Acme Video/ })).toBeInTheDocument();
    expect(within(drawer).getByText("Video Production")).toBeInTheDocument();
    expect(await within(drawer).findByRole("link", { name: /^Casey Morgan,/ })).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: "Waiting on you, 1 item" })).toBeInTheDocument();
    // The drawer draws the full rail at every width: its labels carry no breakpoint.
    expect(within(drawer).getByText("Tasks")).not.toHaveClass("hidden");
  });
});
