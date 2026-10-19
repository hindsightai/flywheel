import { screen, within } from "@testing-library/react";
import { api, company, ids, inbox } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SidebarWithInbox } from "./sidebar-with-inbox";

describe("SidebarWithInbox", () => {
  it("shows the inbox size next to the Inbox link", async () => {
    mockFetch([
      { path: api("/companies/by-slug/acme"), body: company() },
      { path: api(`/companies/${ids.company}/inbox`), body: inbox() },
    ]);
    renderWithProviders(<SidebarWithInbox slug="acme" />);
    const link = await screen.findByRole("link", { name: /Inbox/ });
    expect(await within(link).findByText("2")).toBeInTheDocument();
  });
});
