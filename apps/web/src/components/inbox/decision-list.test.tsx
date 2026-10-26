import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Inbox } from "@hindsight-os/shared";
import { api, approval, company, ids, inbox, inboxDecision, interaction, task, taskSummary } from "@/test/fixtures";
import { mockFetch, type RecordedCall } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { InboxPage } from "./inbox-page";

const co = company();

/** The post the CMO wants approved, so the row shows the thing itself and not only its title (allowed enhancement 2). */
const post = { kind: "post", body: "We shipped it.", imageUrl: null, account: "linkedin:acme", scheduledAt: null } as const;

function decisions(): Inbox["decisions"] {
  return [
    {
      kind: "approval",
      sentence: "generic_approval",
      params: { requester: "Writer", title: "Spend $200" },
      since: "2026-10-19T00:00:00.000Z",
      actions: ["approve", "decline", "request_revision"],
      approval: approval({ title: "Spend $200", subject: post }),
      tasks: [],
    },
    // `taskSummary` takes a whole Task, not overrides: `taskSummary(t: Task = task()): TaskSummary`.
    { kind: "question", sentence: "confirmation", params: { agent: "Writer", title: "Go?" }, since: "2026-10-19T01:00:00.000Z", actions: ["answer"], interaction: interaction(), task: taskSummary(task({ identifier: "OPS-12" })), atChief: false },
    {
      kind: "promotion",
      sentence: "promotion",
      params: { agent: "Intern", title: "Findings" },
      since: "2026-10-19T02:00:00.000Z",
      actions: ["publish", "keep_hidden"],
      promotion: { kind: "comment", id: ids.comment, title: "Findings", taskId: null, sourceAgentId: ids.writer, since: "2026-10-19T02:00:00.000Z" },
      task: null,
    },
  ];
}

function withDecisions() {
  // Stateful: after the approve POST the inbox must come back without the row.
  let decided = false;
  return mockFetch([
    { path: api(`/companies/${co.id}/inbox`), body: () => inbox({ items: [], decisions: decided ? [] : decisions() }) },
    { method: "POST", path: api(`/companies/${co.id}/approvals/${ids.approval}/approve`), body: () => ((decided = true), approval({ status: "approved" })) },
  ]);
}

/** A hire an agent asked for: the row the generic approve route would have left half-decided. */
function withHire(): { calls: RecordedCall[]; agentStatus: () => string } {
  let status = "pending_approval";
  let decided = false;
  const hire = approval({
    kind: "hire_agent",
    title: "Hire Intern",
    payload: { agentId: ids.writer, role: "engineer" },
    subject: { kind: "hire", name: "Intern", role: "engineer", title: "Engineer", charter: "Ship the site." },
  });
  const calls = mockFetch([
    {
      path: api(`/companies/${co.id}/inbox`),
      body: () =>
        inbox({
          items: [],
          decisions: decided ? [] : [{ kind: "approval", sentence: "hire_approval", params: { requester: "Casey Morgan", name: "Intern" }, since: "2026-10-19T00:00:00.000Z", actions: ["approve", "decline"], approval: hire, tasks: [] }],
        }),
    },
    // The agent door: it activates the agent *and* resolves the approval.
    { method: "POST", path: api(`/companies/${co.id}/agents/${ids.writer}/approve`), body: () => ((status = "active"), (decided = true), undefined), status: 204 },
    // The generic route the row must not use: it decides the approval and leaves the agent pending for ever.
    { method: "POST", path: api(`/companies/${co.id}/approvals/${ids.approval}/approve`), body: () => ((decided = true), approval({ status: "approved" })) },
  ]);
  return { calls, agentStatus: () => status };
}

describe("the decisions group", () => {
  it("shows one row per decision, oldest first, with one sentence and at most two verbs", async () => {
    withDecisions();
    renderWithProviders(<InboxPage />, { company: co });
    const rows = await screen.findAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Writer is asking you to approve: Spend $200.");
    /**
     * At most three *verbs*: Approve, Decline, and "Request changes", which sends it back to whoever asked. The row
     * also carries a `Details` fold and, where there is something to dismiss, a ×, and neither of those is an
     * answer — counting every button in the row would make the assertion about the chrome rather than the choice.
     */
    expect(within(rows[0] as HTMLElement).getAllByRole("button", { name: /^(Approve|Decline|Request changes|Answer|Keep paused|Raise the budget|Publish|Keep hidden)/ })).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
    // A question row sends the operator to the task, where the card is: one answer surface, not two.
    expect(screen.getByRole("link", { name: /OPS-12/ })).toBeInTheDocument();
    // A quarantined artifact is a decision like any other: one sentence, two buttons, in the same list.
    expect(rows[2]).toHaveTextContent("Intern wrote something while under review: Findings.");
    expect(screen.getByRole("button", { name: "Publish" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep hidden" })).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: "Dismiss" })).toHaveLength(0);
  });

  it("renders the thing being approved on the row, not just its title", async () => {
    withDecisions();
    renderWithProviders(<InboxPage />, { company: co });
    await screen.findByText("Writer is asking you to approve: Spend $200.");
    expect(screen.getByText("We shipped it.")).toBeInTheDocument();
  });

  it("approving removes the row", async () => {
    withDecisions();
    renderWithProviders(<InboxPage />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(screen.queryByText("Writer is asking you to approve: Spend $200.")).not.toBeInTheDocument());
  });

  it("approves a hire at the agent door, so the agent actually becomes active", async () => {
    const { calls, agentStatus } = withHire();
    renderWithProviders(<InboxPage />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(agentStatus()).toBe("active"));
    expect(calls.some((c) => c.method === "POST" && c.url === api(`/companies/${co.id}/agents/${ids.writer}/approve`))).toBe(true);
    expect(calls.some((c) => c.url.includes("/approvals/"))).toBe(false);
    await waitFor(() => expect(screen.queryByText("Casey Morgan wants to hire Intern.")).not.toBeInTheDocument());
  });

  it("shows the empty state only when there are no tasks and no decisions", async () => {
    mockFetch([{ path: api(`/companies/${co.id}/inbox`), body: inbox({ items: [], decisions: [] }) }]);
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("Nothing needs you")).toBeInTheDocument();
  });

  /**
   * The Chief's conversation is a task like any other, so a question she raises would otherwise send the Boss to a
   * raw task page and out of the one view he reads her in.
   */
  const asked = (atChief: boolean) =>
    inboxDecision({
      kind: "question",
      sentence: "question",
      params: { agent: "Chief", title: "Which name?", identifier: "OPS-12" },
      actions: ["answer"],
      interaction: interaction(),
      task: taskSummary(task({ identifier: "OPS-12" })),
      atChief,
    });

  it("answers a question on the Chief's conversation at her page", async () => {
    mockFetch([{ path: api(`/companies/${co.id}/inbox`), body: inbox({ items: [], decisions: [asked(true)] }) }]);
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByRole("link", { name: "Answer" })).toHaveAttribute("href", `/c/${co.slug}`);
  });

  it("answers every other question at its own task", async () => {
    mockFetch([{ path: api(`/companies/${co.id}/inbox`), body: inbox({ items: [], decisions: [asked(false)] }) }]);
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByRole("link", { name: "Answer" })).toHaveAttribute("href", `/c/${co.slug}/tasks/OPS-12`);
  });
});
