import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Inbox } from "@hindsight-os/shared";
import { accessRequest, api, approval, budgetIncident, company, ids, inbox, inboxDecision, interaction, orgProposalApproval, secretProposal, taskSummary, toolActionApproval, toolApprovalDecision } from "@/test/fixtures";
import { mockFetch, type RecordedCall } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { InboxPage } from "./inbox-page";

const co = company();
const base = api(`/companies/${co.id}`);

/** The inbox with one decision, and the two routes that answer it. Stateful: an answered row must stop appearing. */
function withDecision(decision: Inbox["decisions"][number]): { calls: RecordedCall[] } {
  let answered = false;
  const calls = mockFetch([
    { path: `${base}/inbox`, body: () => inbox({ items: [], decisions: answered ? [] : [decision] }) },
    { method: "POST", path: `${base}/tool-action-requests/${ids.actionRequest}/approve`, status: 200, body: () => ((answered = true), { ok: true }) },
    { method: "POST", path: `${base}/tool-action-requests/${ids.actionRequest}/reject`, status: 200, body: () => ((answered = true), { ok: true }) },
    { method: "POST", path: `${base}/secret-proposals/${ids.proposal}/approve`, status: 200, body: () => ((answered = true), { ok: true }) },
    { method: "POST", path: `${base}/secret-proposals/${ids.proposal}/reject`, status: 200, body: () => ((answered = true), { ok: true }) },
    { method: "POST", path: `${base}/access-requests/${ids.accessRequest}/decide`, status: 200, body: () => ((answered = true), { ok: true }) },
    { method: "POST", path: `${base}/access-requests/${ids.accessRequest}/allow-web`, status: 200, body: () => ((answered = true), { ok: true }) },
  ]);
  return { calls };
}

const secretDecision = (over: Record<string, unknown> = {}) =>
  inboxDecision({ kind: "secret_proposal", sentence: "secret_proposal", params: { agent: "Designer", key: "FIGMA_TOKEN" }, actions: ["answer", "decline"], proposal: secretProposal(), ...over });

describe("the inbox gains two decisions", () => {
  it("a tool approval reads as one sentence, shows the call itself, and offers two verbs", async () => {
    withDecision(toolApprovalDecision());
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("CTO wants to run notion__create_page on Notion (team).")).toBeInTheDocument();
    // The call, not an identifier: the same ApprovalSubject the Approvals page renders, so the two cannot drift.
    expect(screen.getByText("title")).toBeInTheDocument();
    expect(screen.getByText("Q4 plan")).toBeInTheDocument();
    const row = screen.getByRole("listitem");
    // Two *verbs*: the row also carries a `Details` fold and a dismiss ×, neither of which is an answer.
    expect(within(row).getAllByRole("button", { name: /^(Approve|Decline)/ })).toHaveLength(2);
  });

  it("approving offers the one checkbox that removes the next ask, unticked, and the row goes when it is answered", async () => {
    const { calls } = withDecision(toolApprovalDecision());
    renderWithProviders(<InboxPage />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const remember = await screen.findByRole("checkbox", { name: "Allow this without asking next time" });
    expect(remember).not.toBeChecked();
    await userEvent.click(remember);
    await userEvent.click(screen.getByRole("button", { name: "Approve the call" }));
    await waitFor(() => expect(screen.queryByText("CTO wants to run notion__create_page on Notion (team).")).not.toBeInTheDocument());
    const approve = calls.find((call) => call.url.endsWith(`/tool-action-requests/${ids.actionRequest}/approve`));
    expect(approve?.body).toEqual({ rememberForThisTool: true, decisionNote: "" });
  });

  it("a secret proposal asks for the value in the row, the field is never echoed back, and answering closes it", async () => {
    const { calls } = withDecision(secretDecision());
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("Designer needs a credential: FIGMA_TOKEN.")).toBeInTheDocument();
    expect(screen.getByText("The mockups live in Figma and I cannot open them.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Answer" }));
    const value = await screen.findByLabelText("Value");
    expect(value).toHaveAttribute("type", "password");
    await userEvent.type(value, "figd_secret");
    await userEvent.click(screen.getByRole("button", { name: "Save the credential" }));
    await waitFor(() => expect(screen.queryByText("Designer needs a credential: FIGMA_TOKEN.")).not.toBeInTheDocument());
    expect(calls.find((call) => call.url.endsWith(`/secret-proposals/${ids.proposal}/approve`))?.body).toEqual({ value: "figd_secret" });
  });

  it("both rows age like every other decision", async () => {
    withDecision(inboxDecision({ kind: "tool_approval", sentence: "tool_approval", params: { agent: "CTO", tool: "notion__create_page", connection: "Notion (team)", days: 3 }, actions: ["approve", "decline"], approval: toolActionApproval(), tasks: [] }));
    const first = renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("CTO wants to run notion__create_page on Notion (team). Waiting 3 days.")).toBeInTheDocument();
    first.unmount();

    withDecision(secretDecision({ params: { agent: "Designer", key: "FIGMA_TOKEN", days: 1 } }));
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("Designer needs a credential: FIGMA_TOKEN. Waiting since yesterday.")).toBeInTheDocument();
  });
});

/**
 * A7's two missing halves on the inbox card, which the durable decisions page and this row now both have.
 *
 * The sentence on a row is a summary by construction. The thing somebody needs in order to answer is often
 * the paragraph the summary left out, so it is here, in full, behind a fold — and a row with something to
 * dismiss has a × that does it in one click and no dialog.
 */
describe("the ask in full, and the dismiss", () => {
  it("keeps the ask behind a Details fold and shows it unabridged when opened", async () => {
    withDecision(inboxDecision({ kind: "approval", sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200" }, actions: ["approve", "decline"], approval: approval({ rationale: "The vendor needs a deposit before Friday or the slot goes." }), tasks: [] }));
    renderWithProviders(<InboxPage />, { company: co });
    await screen.findByText("Writer is asking you to approve: Spend $200.");
    expect(screen.queryByTestId("decision-full-ask")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(await screen.findByTestId("decision-full-ask")).toHaveTextContent("The vendor needs a deposit before Friday or the slot goes.");
  });

  it("dismisses the row's task in one click when there is one", async () => {
    const { calls } = withDecision(inboxDecision({ kind: "question", sentence: "question", params: { agent: "Writer", identifier: "ACME-1", title: "Which headline?" }, actions: ["answer"], interaction: interaction(), task: taskSummary() }));
    renderWithProviders(<InboxPage />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss this decision" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/dismiss"))).toBe(true));
  });

  /** A warning stops nothing, so the row says so and offers no answer about a pause. */
  it("asks a budget warning as a warning: the raise, and leaving the budget alone", async () => {
    withDecision(
      inboxDecision({
        kind: "budget_incident",
        sentence: "budget_warning",
        params: { scope: "Acme", window: "month" },
        actions: ["raise_budget", "dismiss_warning"],
        incident: budgetIncident({ thresholdKind: "warn", amountLimitCents: 2500, amountObservedCents: 2157, suggestedAmountCents: 2700 }),
      }),
    );
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("Acme passed the warning point of its budget for the month. The work carries on.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Keep paused" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Raise the limit to $27.00" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Leave the budget as it is" })).toBeInTheDocument();
  });

  /** A budget incident is not a task: a × there would be a button that does nothing. */
  it("offers no × on a decision that is not about a task", async () => {
    withDecision(inboxDecision({ kind: "budget_incident", sentence: "budget_incident", params: { scope: "Acme", window: "month" }, actions: ["keep_paused", "raise_budget"], incident: budgetIncident() }));
    renderWithProviders(<InboxPage />, { company: co });
    await screen.findByText(/has spent its budget/);
    expect(screen.queryByRole("button", { name: "Dismiss this decision" })).toBeNull();
  });
});

/**
 * P10b D7: the account ask. The other half of "I cannot do this without something a person has" — and the half
 * where the thing is a sign-in rather than a value, so the row sends the operator to the page that connects one.
 */
describe("the account ask in the inbox", () => {
  const accessDecision = (over: Record<string, unknown> = {}) =>
    inboxDecision({ kind: "access_request", sentence: "access_request", params: { requester: "Chief", account: "YouTube Studio" }, actions: ["connect", "decline"], request: accessRequest(), ...over });

  it("reads as one sentence naming the asker and the account, with what the work needs it for under it", async () => {
    withDecision(accessDecision());
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("Chief needs access to YouTube Studio.")).toBeInTheDocument();
    expect(screen.getByText("The analyst reads watch hours from Studio; without it the gate is unmeasured.")).toBeInTheDocument();
  });

  /**
   * Connecting is not a request: the Connectors page is where the product already does it, so the row links there.
   * The account goes with it as the browse filter, so the page opens on the matches rather than on the whole
   * catalogue — the same link the Chief's own access card builds.
   */
  it("sends the operator to the company's Connectors page, filtered to the account, rather than deciding the connection inline", async () => {
    withDecision(accessDecision());
    renderWithProviders(<InboxPage />, { company: co });
    const connect = await screen.findByRole("link", { name: "Connect it" });
    expect(connect).toHaveAttribute("href", `/c/${co.slug}/connectors?section=browse&q=YouTube%20Studio`);
  });

  /**
   * F21: an ask for web reading got the same button, and the Boss who pressed it arrived at a marketplace of
   * connectors, none of which grants `WebSearch` and `WebFetch`. Harbourline Safety stood still for five hours on
   * it. The switch is on the asking agent's harness, so the row posts the answer that flips it.
   */
  it("answers an ask for web reading with the agent's own switch, not with the connector catalogue", async () => {
    const request = accessRequest({ account: "Web page reading: RNLI, RLSS and British Canoeing", purpose: "My web search and page fetch tools are not approved, so no agent can open a source page." });
    const { calls } = withDecision(accessDecision({ params: { requester: "Chief", account: request.account }, actions: ["allow_web", "decline"], request }));
    renderWithProviders(<InboxPage />, { company: co });

    expect(screen.queryByRole("link", { name: "Connect it" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Let it read the web" }));
    await waitFor(() => expect(screen.queryByText(`Chief needs access to ${request.account}.`)).not.toBeInTheDocument());
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/access-requests/${ids.accessRequest}/allow-web`))).toBe(true);
  });

  it("declines through the decide route and the row goes", async () => {
    const { calls } = withDecision(accessDecision());
    renderWithProviders(<InboxPage />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Decline" }));
    await waitFor(() => expect(screen.queryByText("Chief needs access to YouTube Studio.")).not.toBeInTheDocument());
    expect(calls.find((call) => call.url.endsWith(`/access-requests/${ids.accessRequest}/decide`))?.body).toEqual({ status: "declined" });
  });

  /** An account ask is not a task: a × there would be a button that does nothing. */
  it("offers no × and ages like every other decision", async () => {
    withDecision(accessDecision({ params: { requester: "Chief", account: "YouTube Studio", days: 2 } }));
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("Chief needs access to YouTube Studio. Waiting 2 days.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dismiss this decision" })).toBeNull();
  });
});

/** P10a: the Chief's team proposal is an ordinary `approval` decision with its own sentence, and the card under it is the team. */
describe("the team proposal in the inbox", () => {
  const proposalDecision = () =>
    inboxDecision({
      kind: "approval",
      sentence: "org_proposal",
      params: { requester: "Chief", count: 4, objective: "Become the channel runners come back to" },
      actions: ["approve", "decline", "request_revision"],
      approval: orgProposalApproval(),
      tasks: [],
    });

  /** Approve and request-revision; a team proposal is not declined at the generic route, so only these are mocked. */
  const proposalRoutes = (decision: Inbox["decisions"][number]) => {
    let answered = false;
    return mockFetch([
      { path: `${base}/inbox`, body: () => inbox({ items: [], decisions: answered ? [] : [decision] }) },
      { method: "POST", path: `${base}/approvals/${ids.approval2}/approve`, status: 200, body: () => ((answered = true), orgProposalApproval({ status: "approved" })) },
      { method: "POST", path: `${base}/approvals/${ids.approval2}/request-revision`, status: 200, body: () => ((answered = true), orgProposalApproval({ status: "revision_requested" })) },
    ]);
  };

  it("reads as one sentence naming the Chief, the count, and the objective, with the team under it", async () => {
    withDecision(proposalDecision());
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText('Chief proposes a team of 4 for "Become the channel runners come back to".')).toBeInTheDocument();
    // The hires are a list inside the row, so the row is found by its sentence rather than as the only list item.
    expect(screen.getAllByTestId("org-proposal-hire")).toHaveLength(4);
    expect(screen.getAllByRole("button", { name: /^(Approve|Decline)$/ })).toHaveLength(2);
    // Every hire starts ticked, and the rule under the list says so.
    expect(screen.getByTestId("org-proposal-rule")).toHaveTextContent("4 checked. At least 1.");
  });

  /**
   * The gap the side-by-side of 2026-10-26 found: Paperclip approves a scope line by line, with a button reading
   * "start on the checked scope". This row offered Approve or Decline, so a Boss who wanted three of four had to
   * decline a team he mostly agreed with.
   */
  it("unticking a hire names what it costs, counts what is left, and approves only the checked", async () => {
    const calls = proposalRoutes(proposalDecision());
    renderWithProviders(<InboxPage />, { company: co });
    await userEvent.click(await screen.findByRole("checkbox", { name: "Theo Park" }));
    expect(screen.getByTestId("org-proposal-rule")).toHaveTextContent("3 checked. At least 1.");
    // Theo Park owns a key result in the fixture: the cost of leaving him off is stated on his own row.
    expect(screen.getAllByTestId("org-proposal-hire")[1]).toHaveTextContent("Left off. The number this hire would own has no owner.");

    await userEvent.click(screen.getByRole("button", { name: "Hire the 3 checked" }));
    await waitFor(() => expect(calls.filter((call) => call.method === "POST")).toHaveLength(1));
    expect(calls.find((call) => call.method === "POST")).toMatchObject({
      url: `${base}/approvals/${ids.approval2}/approve`,
      body: { approvedHires: ["Mara Quinn", "Ines Rao", "Sam Okafor"] },
    });
  });

  it("Request changes takes the Boss's words and sends the proposal back, instead of killing it", async () => {
    const calls = proposalRoutes(proposalDecision());
    renderWithProviders(<InboxPage />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Request changes" }));
    const box = screen.getByRole("textbox", { name: "What do you want changed?" });
    expect(screen.getByRole("button", { name: "Send it back" })).toBeDisabled();
    await userEvent.type(box, "Make the editor the lead.");
    await userEvent.click(screen.getByRole("button", { name: "Send it back" }));
    await waitFor(() => expect(calls.filter((call) => call.method === "POST")).toHaveLength(1));
    expect(calls.find((call) => call.method === "POST")).toMatchObject({
      url: `${base}/approvals/${ids.approval2}/request-revision`,
      body: { decisionNote: "Make the editor the lead." },
    });
  });
});
