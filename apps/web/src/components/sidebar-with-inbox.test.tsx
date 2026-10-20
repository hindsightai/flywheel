import { screen, waitFor, within } from "@testing-library/react";
import { api, company, ids, inbox } from "@/test/fixtures";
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

  it("counts a decision waiting on the operator too: it is one more thing only they can clear", async () => {
    const read = inbox({ unreadCount: 0, items: inbox().items.map((item) => ({ ...item, unread: false })) });
    const decision = {
      kind: "promotion" as const,
      sentence: "promotion" as const,
      params: { agent: "Intern", title: "Findings" },
      since: "2026-10-19T00:00:00.000Z",
      actions: ["publish" as const, "keep_hidden" as const],
      promotion: { kind: "comment" as const, id: ids.comment, title: "Findings", taskId: null, sourceAgentId: ids.writer, since: "2026-10-19T00:00:00.000Z" },
      task: null,
    };
    mockFetch(routes({ ...read, decisions: [decision] }));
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
