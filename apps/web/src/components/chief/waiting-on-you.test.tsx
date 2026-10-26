import { screen, waitFor } from "@testing-library/react";
import { api, company, ids, inbox, inboxItem, task } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { WaitingOnYou } from "./waiting-on-you";

const base = api(`/companies/${ids.company}`);
const render = (body: unknown) => {
  mockFetch([{ path: new RegExp("/inbox"), body }]);
  renderWithProviders(<WaitingOnYou companyId={ids.company} slug="acme" />, { company: company() });
};

/**
 * What is waiting on the Boss, on the page the Boss is reading.
 *
 * The Chief proposed three hires and then went on posting findings and asking him to agree the objective tree,
 * four messages over two minutes, never saying anything needed him. The hires sat thirty minutes, blocking the
 * research she was describing. His inbox knew; he was here, talking to her.
 */
describe("WaitingOnYou", () => {
  it("counts the decisions and the tasks that need him, and opens the inbox", async () => {
    const needs = inboxItem({ task: task({ id: ids.task3, identifier: "ACME-3" }), reason: "needs_you" });
    render({ ...inbox({ items: [needs] }), decisions: [] });
    const line = await screen.findByTestId("waiting-on-you");
    expect(line).toHaveTextContent("One task is waiting on you");
    expect(line).toHaveAttribute("href", "/c/acme/inbox");
  });

  it("says nothing at all when nothing is waiting", async () => {
    render({ items: [], unreadCount: 0, decisions: [] });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/inbox"), expect.anything()));
    expect(screen.queryByTestId("waiting-on-you")).toBeNull();
  });
});
