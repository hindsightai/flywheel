import { screen, waitFor, within } from "@testing-library/react";
import { agent, api, company, ids, inbox } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SidebarWithInbox } from "./sidebar-with-inbox";

const routes = (data = inbox()) => [
  { path: api("/companies/by-slug/acme"), body: company() },
  { path: api(`/companies/${ids.company}/inbox`), body: data },
];

describe("SidebarWithInbox", () => {
  it("shows the unread count, not the inbox size, next to the Inbox link", async () => {
    mockFetch(routes());
    renderWithProviders(<SidebarWithInbox slug="acme" />);
    const link = await screen.findByRole("link", { name: /Inbox/ });
    expect(await within(link).findByText("1")).toBeInTheDocument();
    expect(within(link).queryByText("2")).toBeNull();
  });

  it("counts a hire waiting for approval too: it is one more thing only the operator can clear", async () => {
    const read = inbox({ unreadCount: 0, items: inbox().items.map((item) => ({ ...item, unread: false })) });
    mockFetch(routes({ ...read, hires: [{ agent: agent({ status: "pending_approval", hiredByAgentId: ids.cmo }), requestedBy: null }] }));
    renderWithProviders(<SidebarWithInbox slug="acme" />);
    const link = await screen.findByRole("link", { name: /Inbox/ });
    expect(await within(link).findByText("1")).toBeInTheDocument();
  });

  it("shows no count when nothing is unread", async () => {
    mockFetch(routes(inbox({ unreadCount: 0, items: inbox().items.map((item) => ({ ...item, unread: false })) })));
    renderWithProviders(<SidebarWithInbox slug="acme" />);
    const link = await screen.findByRole("link", { name: /Inbox/ });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/inbox"), expect.anything()));
    expect(within(link).queryByText("0")).toBeNull();
    expect(link).toHaveTextContent(/^Inbox$/);
  });
});
