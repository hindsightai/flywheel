import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Inbox } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { accessRequest, api, approval, budgetIncident, company, ids, inbox, inboxDecision, interaction, secretProposal, taskSummary, toolActionApproval, toolApprovalDecision } from "@/test/fixtures";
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
    // "Sign in once": the server opens the browser and answers where the live view is.
    {
      method: "POST",
      path: `${base}/access-requests/${ids.accessRequest}/sign-in`,
      status: 200,
      body: () => ({ taskId: ids.task1, taskIdentifier: "ACME-7", browserId: ids.run1, connectionId: ids.connection, identityId: ids.profile }),
    },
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

  /**
   * P2.5: an ask that names its sign-in page is answered in the browser this product runs.
   *
   * The Connectors page holds no card for a site, so the row sent the Boss to a search page that could not
   * answer the ask. The server opens the browser and says where it is; the row goes to that Browser tab.
   */
  it("opens the built-in browser at the account's sign-in page and goes to the live view", async () => {
    const { calls } = withDecision(accessDecision({ actions: ["sign_in", "decline"] }));
    renderWithProviders(<InboxPage />, { company: co });

    expect(screen.queryByRole("link", { name: "Connect it" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Sign in once" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/${co.slug}/tasks/ACME-7?tab=browser`));
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/access-requests/${ids.accessRequest}/sign-in`))).toBe(true);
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
