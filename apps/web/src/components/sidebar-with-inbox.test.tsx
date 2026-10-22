import { screen, waitFor, within } from "@testing-library/react";
import type { SidebarBadges } from "@hindsight-os/shared";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SidebarWithInbox } from "./sidebar-with-inbox";

const badges = (overrides: Partial<SidebarBadges> = {}): SidebarBadges => ({
  inbox: 1,
  approvals: 0,
  decisions: 0,
  blocked: 0,
  failedRuns: 0,
  joinRequests: 0,
  ...overrides,
});

const routes = (data = badges()) => [
  { path: api("/companies/by-slug/acme"), body: company() },
  { path: api(`/companies/${ids.company}/sidebar-badges`), body: data },
  { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } },
];

describe("SidebarWithInbox", () => {
  /**
   * The sidebar used to fetch the whole inbox to render one number, on every page. It now asks for the
   * counts, which is one request that answers all six — and, more importantly, computes `inbox` the same
   * way the inbox page does, so the badge and the page under it can never disagree.
   */
  it("asks for the counts rather than the whole inbox", async () => {
    mockFetch(routes());
    renderWithProviders(<SidebarWithInbox slug="acme" />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/sidebar-badges"), expect.anything()));
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringMatching(/\/inbox$/), expect.anything());
  });

  it("shows the count the server computed, beside the Inbox link", async () => {
    mockFetch(routes(badges({ inbox: 3 })));
    const link = (renderWithProviders(<SidebarWithInbox slug="acme" />), await screen.findByRole("link", { name: /Inbox/ }));
    expect(await within(link).findByText("3")).toBeInTheDocument();
  });

  it("shows no count when there is nothing to show, rather than a zero", async () => {
    mockFetch(routes(badges({ inbox: 0 })));
    renderWithProviders(<SidebarWithInbox slug="acme" />);
    const link = await screen.findByRole("link", { name: /Inbox/ });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/sidebar-badges"), expect.anything()));
    expect(within(link).queryByText("0")).toBeNull();
    expect(link).toHaveTextContent(/^Inbox$/);
  });
});
