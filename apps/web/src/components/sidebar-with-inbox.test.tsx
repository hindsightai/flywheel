import { screen, waitFor, within } from "@testing-library/react";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { teamRoutes } from "@/components/teams/test-fixtures";
import { SidebarWithInbox } from "./sidebar-with-inbox";

const routes = () => [
  { path: api("/companies/by-slug/acme"), body: company() },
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

  /** P8: settings drew two sidebars, 485 px wide together. On a settings page the settings menu is the one menu. */
  it("hides the rail on a wide screen inside settings", async () => {
    globalThis.__hosTestPathname = "/c/acme/settings/secrets";
    mockFetch(routes());
    renderWithProviders(<SidebarWithInbox slug="acme" />, { company: company() });
    expect(await screen.findByTestId("shell-rail")).toHaveClass("md:hidden");
    globalThis.__hosTestPathname = "/c/acme/tasks";
  });

  it.each(["/c/acme/agents", "/c/acme/connectors/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f00", "/c/acme/audit", "/c/acme/p/acme.hello/home"])("hides the rail on a wide screen on %s, which draws the settings nav", async (pathname) => {
    globalThis.__hosTestPathname = pathname;
    mockFetch(routes());
    renderWithProviders(<SidebarWithInbox slug="acme" />, { company: company() });
    expect(await screen.findByTestId("shell-rail")).toHaveClass("md:hidden");
  });

  it("shows the rail outside settings", async () => {
    globalThis.__hosTestPathname = "/c/acme/tasks";
    mockFetch(routes());
    renderWithProviders(<SidebarWithInbox slug="acme" />, { company: company() });
    expect(await screen.findByTestId("shell-rail")).not.toHaveClass("md:hidden");
  });

  it("shows the count beside Waiting on you", async () => {
    mockFetch(routes());
    renderWithProviders(<SidebarWithInbox slug="acme" />, { company: company() });
    const [link] = await screen.findAllByRole("link", { name: /Waiting on you/ });
    expect(await within(link!).findByText("1")).toBeInTheDocument();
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
});
