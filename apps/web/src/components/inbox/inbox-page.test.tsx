import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Inbox } from "@hindsight-os/shared";
import { agent, api, blocked, cmo, company, ids, inbox, me, task, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { InboxPage } from "./inbox-page";

const base = api(`/companies/${ids.company}`);
const routes = (items = inbox().items, hires: Inbox["hires"] = []): MockRoute[] => [
  { path: `${base}/inbox`, body: { items, unreadCount: items.filter((i) => i.unread).length, hires } },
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
    expect(within(review).getByRole("link", { name: "ACME-2 Record voiceover" })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    expect(within(review).getAllByRole("link")).toHaveLength(1); // identifier and title are one link
    expect(within(review).getByText("Record voiceover")).toBeInTheDocument();
    expect(within(review).getByText("In review")).toBeInTheDocument();
    expect(within(review).getByText("Urgent")).toBeInTheDocument();
    expect(within(review).getAllByText("Awaiting review")).toHaveLength(2); // heading + chip
    const reviewRow = within(review).getByRole("listitem");
    expect(within(reviewRow).getByText("Unread")).toBeInTheDocument();
    expect(within(reviewRow).getByRole("button", { name: "Dismiss ACME-2" })).toBeInTheDocument();

    const mine = screen.getByRole("region", { name: "Assigned to you" });
    expect(within(mine).getByRole("link", { name: "ACME-1 Write the script" })).toBeInTheDocument();
    expect(await within(mine).findByText("Local Operator")).toBeInTheDocument();
    const mineRow = within(mine).getByRole("listitem");
    expect(within(mineRow).queryByText("Unread")).toBeNull();
    expect(within(mineRow).getByRole("button", { name: "Dismiss ACME-1" })).toBeInTheDocument();
  });

  it("dismisses a row and refreshes the inbox", async () => {
    const user = userEvent.setup();
    let items = inbox().items;
    const calls = mockFetch([
      { path: `${base}/inbox`, body: () => ({ items, unreadCount: items.filter((i) => i.unread).length, hires: [] }) },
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
    await waitFor(() => expect(screen.queryByRole("link", { name: "ACME-2 Record voiceover" })).toBeNull());
    expect(screen.queryByRole("region", { name: "Awaiting review" })).toBeNull();
    expect(screen.getByRole("region", { name: "Assigned to you" })).toBeInTheDocument();
  });

  it("orders the four groups needs-you, review, yours, waiting, with the sentence under each row that has one", async () => {
    const needsYou = { task: task({ id: ids.task3, identifier: "ACME-3", title: "Cut the trailer", status: "in_progress" as const, blockedReason: blocked("agent_paused", { agent: "Wren Ito" }) }), reason: "needs_you" as const, unread: true };
    const waiting = { task: task({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f93", identifier: "ACME-4", title: "Grade the colour", blockedReason: blocked("slot_full", { agent: "Wren Ito" }) }), reason: "waiting" as const, unread: false };
    mockFetch(routes([waiting, ...inbox().items, needsYou]));
    renderWithProviders(<InboxPage />, { company: company() });
    const headings = await screen.findAllByRole("heading", { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(["Needs you", "Awaiting review", "Assigned to you", "Waiting"]);
    const first = screen.getByRole("region", { name: "Needs you" });
    expect(within(first).getByRole("status")).toHaveTextContent("Wren Ito is paused. Resume the agent to continue.");
    expect(within(first).getByRole("button", { name: "Dismiss ACME-3" })).toBeInTheDocument();
    const last = screen.getByRole("region", { name: "Waiting" });
    expect(within(last).getByRole("status")).toHaveTextContent("Wren Ito is busy with another task; this one is queued behind it.");
    expect(within(screen.getByRole("region", { name: "Awaiting review" })).queryByRole("status")).toBeNull();
  });

  it("asks about a hire an agent made with one line, the charter it was given, and two buttons", async () => {
    const user = userEvent.setup();
    const hire = agent({ id: ids.writer, slug: "engineer", name: "Engineer", role: "engineer", title: "Engineer", charter: "Build the first version of the site.", status: "pending_approval", hiredByAgentId: ids.cmo });
    const calls = mockFetch([...routes([], [{ agent: hire, requestedBy: agent({ name: "CEO", role: "ceo", title: "Chief Executive Officer" }) }]), { method: "POST", path: `${base}/agents/${ids.writer}/approve`, body: { ...hire, status: "active" }, status: 200 }]);
    renderWithProviders(<InboxPage />, { company: company() });
    const group = await screen.findByRole("region", { name: "Needs your approval" });
    expect(within(group).getByText("CEO wants to hire Engineer as Engineer")).toBeInTheDocument();
    // What the hire is for, where the operator already is: no navigating to decide.
    expect(within(group).getByText("Build the first version of the site.")).toBeInTheDocument();
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Approve", "Decline"]);
    // The empty state belongs to an inbox with neither tasks nor hires.
    expect(screen.queryByText("Nothing needs you")).toBeNull();
    await user.click(within(group).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Engineer hired"));
    expect(calls.filter((c) => c.method === "POST").map((c) => c.url)).toEqual([`${base}/agents/${ids.writer}/approve`]);
  });

  it("drops the hire from the inbox once it is answered, and declining says so", async () => {
    const user = userEvent.setup();
    const hire = agent({ id: ids.writer, slug: "engineer", name: "Engineer", role: "engineer", title: "Engineer", status: "pending_approval", hiredByAgentId: ids.cmo });
    let answered = false;
    mockFetch([
      { path: `${base}/inbox`, body: () => ({ items: [], unreadCount: 0, hires: answered ? [] : [{ agent: hire, requestedBy: null }] }) },
      { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
      { path: api("/me"), body: me() },
      { method: "POST", path: `${base}/agents/${ids.writer}/decline`, body: () => { answered = true; return { ...hire, status: "retired" }; }, status: 200 },
    ]);
    renderWithProviders(<InboxPage />, { company: company() });
    const group = await screen.findByRole("region", { name: "Needs your approval" });
    // With nobody named, the line is the hire itself.
    expect(within(group).getByText("Engineer, Engineer")).toBeInTheDocument();
    await user.click(within(group).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Engineer declined"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Needs your approval" })).toBeNull());
    expect(await screen.findByText("Nothing needs you")).toBeInTheDocument();
  });
});
