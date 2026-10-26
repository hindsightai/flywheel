import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Inbox } from "@hindsight-os/shared";
import { api, approval, blocked, cmo, company, ids, inbox, inboxItem, me, task, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { InboxPage } from "./inbox-page";

const base = api(`/companies/${ids.company}`);
const routes = (items = inbox().items, decisions: Inbox["decisions"] = []): MockRoute[] => [
  { path: `${base}/inbox`, body: { items, unreadCount: items.filter((i) => i.unread).length, decisions } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("InboxPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<InboxPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
  });

  it("says nothing needs you and points at tasks when empty", async () => {
    mockFetch(routes([]));
    renderWithProviders(<InboxPage />, { company: company() });
    expect(await screen.findByText("Nothing needs you")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to tasks" })).toHaveAttribute("href", "/c/acme/tasks");
  });

  it("groups items by reason, review first, with a reason chip, unread styling, and a dismiss control on every row", async () => {
    mockFetch(routes());
    renderWithProviders(<InboxPage />, { company: company() });
    const headings = await screen.findAllByRole("heading", { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(["Awaiting review", "Assigned to you"]);

    const review = screen.getByRole("region", { name: "Awaiting review" });
    const reviewLink = within(review).getByRole("link", { name: /Record voiceover/ });
    expect(reviewLink).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    expect(within(review).getAllByRole("link")).toHaveLength(1); // the whole row is one link
    expect(within(review).getByText("Record voiceover")).toBeInTheDocument();
    // P9 rule 1: the status is a glyph in a list, and there is no priority pill at all.
    expect(within(reviewLink).getByRole("img", { name: "In review" })).toHaveAttribute("data-status", "in_review");
    expect(within(review).queryByText("Urgent")).toBeNull();
    expect(within(review).getAllByText("Awaiting review")).toHaveLength(2); // heading + chip
    const reviewRow = within(review).getByRole("listitem");
    expect(within(reviewRow).getByText("Unread")).toBeInTheDocument();
    expect(within(reviewRow).getByRole("button", { name: "Dismiss ACME-2" })).toBeInTheDocument();

    const mine = screen.getByRole("region", { name: "Assigned to you" });
    expect(within(mine).getByRole("link", { name: /Write the script/ })).toBeInTheDocument();
    expect(await within(mine).findByRole("img", { name: "Local Operator" })).toBeInTheDocument();
    const mineRow = within(mine).getByRole("listitem");
    expect(within(mineRow).queryByText("Unread")).toBeNull();
    expect(within(mineRow).getByRole("button", { name: "Dismiss ACME-1" })).toBeInTheDocument();
  });

  it("dismisses a row and refreshes the inbox", async () => {
    const user = userEvent.setup();
    let items = inbox().items;
    const calls = mockFetch([
      { path: `${base}/inbox`, body: () => ({ items, unreadCount: items.filter((i) => i.unread).length, decisions: [] }) },
      { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
      { path: api("/me"), body: me() },
      {
        method: "POST",
        path: `${base}/tasks/${ids.task2}/dismiss`,
        status: 204,
        body: () => {
          items = items.filter((i) => i.task.id !== ids.task2);
          return undefined;
        },
      },
    ]);
    renderWithProviders(<InboxPage />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Dismiss ACME-2" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("ACME-2 dismissed"));
    expect(calls.some((c) => c.method === "POST" && c.url === `${base}/tasks/${ids.task2}/dismiss`)).toBe(true);
    await waitFor(() => expect(screen.queryByRole("link", { name: /Record voiceover/ })).toBeNull());
    expect(screen.queryByRole("region", { name: "Awaiting review" })).toBeNull();
    expect(screen.getByRole("region", { name: "Assigned to you" })).toBeInTheDocument();
  });

  /**
   * The row gained a pill and an age and lost the sentence, which is the two-level shape the sentence was in the
   * way of: forty sentences is a list nobody scans, and the sentence still says everything on the task itself.
   */
  it("orders the four groups needs-you, review, yours, waiting, with a kind and an age on each row that is stopped", async () => {
    const needsYou = inboxItem({ task: task({ id: ids.task3, identifier: "ACME-3", title: "Cut the trailer", status: "in_progress" as const, blockedReason: blocked("agent_paused", { agent: "Wren Ito" }) }), reason: "needs_you" as const, unread: true });
    const waiting = inboxItem({ task: task({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f93", identifier: "ACME-4", title: "Grade the colour", blockedReason: blocked("slot_full", { agent: "Wren Ito" }) }), reason: "waiting" as const, unread: false });
    mockFetch(routes([waiting, ...inbox().items, needsYou]));
    renderWithProviders(<InboxPage />, { company: company() });
    const headings = await screen.findAllByRole("heading", { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(["Needs you", "Awaiting review", "Assigned to you", "Waiting"]);
    const first = screen.getByRole("region", { name: "Needs you" });
    // Queried by the attribute rather than the words: "Waiting" is also a group heading, and a test that matched
    // on text would pass on the wrong element.
    expect(within(first).getByText("Agent stopped")).toHaveAttribute("data-blocked-kind", "agent_stopped");
    expect(within(first).getByText(/^stopped /u)).toBeInTheDocument();
    expect(within(first).getByRole("button", { name: "Dismiss ACME-3" })).toBeInTheDocument();
    const last = screen.getByRole("region", { name: "Waiting" });
    // A full slot is the runtime handling itself, and the operator's correct move is to do nothing.
    expect(last.querySelector('[data-blocked-kind="waiting"]')).not.toBeNull();
    // A task that is not stopped carries no pill at all, rather than one that says so.
    expect(within(screen.getByRole("region", { name: "Awaiting review" })).queryByText(/^stopped /u)).toBeNull();
  });

  /**
   * Longest-stopped first, which is the whole reason the age is on the row.
   *
   * An operator with several stalls wants the one that has been sitting for three days, not the one from nine
   * minutes ago. Before this the order was whatever the server returned.
   */
  it("puts the longest-stopped task at the top of its group", async () => {
    const hours = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
    const recent = inboxItem({ task: task({ id: ids.task3, identifier: "ACME-3", title: "Recent stall", blockedReason: { ...blocked("agent_paused", { agent: "Wren Ito" }), since: hours(1) } }), reason: "needs_you" as const, unread: false });
    const ancient = inboxItem({ task: task({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f94", identifier: "ACME-9", title: "Ancient stall", blockedReason: { ...blocked("agent_paused", { agent: "Wren Ito" }), since: hours(72) } }), reason: "needs_you" as const, unread: false });
    mockFetch(routes([recent, ancient]));
    renderWithProviders(<InboxPage />, { company: company() });
    const group = await screen.findByRole("region", { name: "Needs you" });
    const rows = within(group).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Ancient stall");
    expect(rows[0]).toHaveTextContent("stopped 3d");
    expect(rows[1]).toHaveTextContent("Recent stall");
    expect(rows[1]).toHaveTextContent("stopped 1h");
  });

  /**
   * What is stopped behind the row, and how late the reader is.
   *
   * On a live company one row read "Print, cut, fold, and inspect the numbered proof" and nothing else. Four
   * tasks were stopped behind it and the company had nothing to run for six hours. The row said neither thing:
   * its age was the time since the last comment, so the moment the Boss answered it read "1m" again.
   */
  it("says how many tasks are stopped behind a row, and ages it from when it became the reader's", async () => {
    const hours = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
    const halting = inboxItem({
      task: task({ id: ids.task3, identifier: "ACME-3", title: "Print and inspect the proof", updatedAt: hours(0.05) }),
      reason: "assigned_to_you" as const,
      stoppedBehind: 4,
      waitingSince: hours(6),
    });
    const quiet = inboxItem({ task: task({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f95", identifier: "ACME-8", title: "Read the draft", updatedAt: hours(2) }), reason: "assigned_to_you" as const });
    mockFetch(routes([quiet, halting]));
    renderWithProviders(<InboxPage />, { company: company() });
    const group = await screen.findByRole("region", { name: "Assigned to you" });
    const rows = within(group).getAllByRole("listitem");
    // The one holding the company up sorts first, however recently it moved.
    expect(rows[0]).toHaveTextContent("Print and inspect the proof");
    expect(rows[0]).toHaveTextContent("stops 4");
    // 6h waiting, not the 3 minutes since the last comment on it.
    expect(rows[0]).toHaveTextContent("6h");
    expect(rows[1]).toHaveTextContent("Read the draft");
    expect(rows[1]).not.toHaveTextContent("stops");
  });
});

/**
 * The five views.
 *
 * The tab lives in the URL rather than in component state, so it survives a reload and can be linked to —
 * "look at the blocked tab" is a thing one person says to another, and a tab that forgets itself makes that
 * sentence useless.
 */
describe("InboxPage views", () => {
  afterEach(() => {
    globalThis.__hosTestSearch = undefined;
  });

  it("offers all five, and marks the one being shown", async () => {
    mockFetch(routes());
    renderWithProviders(<InboxPage />, { company: company() });
    for (const label of ["All", "Mine", "Recent", "Unread", "Blocked", "Approvals", "Decisions"]) expect(await screen.findByRole("link", { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^All/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /^Blocked/ })).toHaveAttribute("href", "/?view=blocked");
  });

  it("reads the view out of the URL, and asks the server for that one", async () => {
    globalThis.__hosTestSearch = "view=blocked";
    mockFetch([{ path: `${base}/inbox?view=blocked`, body: { items: [], unreadCount: 0, decisions: [] } }, ...routes()]);
    renderWithProviders(<InboxPage />, { company: company() });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/inbox?view=blocked"), expect.anything()));
    expect(screen.getByRole("link", { name: /^Blocked/ })).toHaveAttribute("aria-current", "page");
  });

  /** `?view=all` is noise in every log line, and the request it names is the one everybody makes. */
  it("leaves the default off the URL rather than sending ?view=all", async () => {
    mockFetch(routes());
    renderWithProviders(<InboxPage />, { company: company() });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/inbox"), expect.anything()));
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining("view=all"), expect.anything());
  });

  it("falls back to all for a view nobody defined, rather than asking the server for it", async () => {
    globalThis.__hosTestSearch = "view=whatever";
    mockFetch(routes());
    renderWithProviders(<InboxPage />, { company: company() });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/inbox"), expect.anything()));
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining("view=whatever"), expect.anything());
    expect(screen.getByRole("link", { name: /^All/ })).toHaveAttribute("aria-current", "page");
  });

  /** A count that appears as 0 and then becomes 4 is worse than one that appears once. */
  it("counts only the two tabs worth scanning, and only once the counts are known", async () => {
    mockFetch([
      { path: `${base}/sidebar-badges`, body: { inbox: 5, approvals: 0, decisions: 1, blocked: 2, failedRuns: 0, joinRequests: 0 } },
      ...routes(),
    ]);
    renderWithProviders(<InboxPage />, { company: company() });
    // Awaited on the count itself: the tabs render before the badges arrive, so finding the button proves nothing.
    await waitFor(() => expect(within(screen.getByRole("link", { name: /^Blocked/ })).getByText("2")).toBeInTheDocument());
    expect(within(screen.getByRole("link", { name: /^Unread/ })).getByText("4")).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /^Decisions/ })).getByText("1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^All/ })).toHaveTextContent(/^All$/);
  });

  /** P9 W8: approvals and decisions are tabs here, so the one place that says what needs you has all of it. */
  it("shows the approvals as a tab, without asking for the inbox", async () => {
    globalThis.__hosTestSearch = "view=approvals";
    mockFetch([...routes(), { path: `${base}/approvals?status=pending`, body: { items: [approval({ title: "Publish the launch post" })] } }]);
    renderWithProviders(<InboxPage />, { company: company() });
    expect(await screen.findByRole("link", { name: "Publish the launch post" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Approvals/ })).toHaveAttribute("aria-current", "page");
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining("/inbox"), expect.anything());
  });

  it("filters the rows by what is typed, without a request", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    renderWithProviders(<InboxPage />, { company: company() });
    await screen.findByRole("link", { name: /Record voiceover/ });
    await user.type(screen.getByRole("searchbox", { name: "Search the inbox" }), "voice");
    expect(screen.getByRole("link", { name: /Record voiceover/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Write the script/ })).toBeNull();
  });
});
