import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Inbox } from "@hindsight-os/shared";
import { api, company, ids, inbox, inboxDecision, secretProposal, toolActionApproval, toolApprovalDecision } from "@/test/fixtures";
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
  ]);
  return { calls };
}

const secretDecision = (over: Record<string, unknown> = {}) =>
  inboxDecision({ kind: "secret_proposal", sentence: "secret_proposal", params: { agent: "Designer", key: "FIGMA_TOKEN" }, actions: ["answer", "decline"], proposal: secretProposal(), ...over });

describe("the inbox gains two decisions", () => {
  it("a tool approval reads as one sentence, shows the call itself, and offers two buttons", async () => {
    withDecision(toolApprovalDecision());
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("CTO wants to run notion__create_page on Notion (team).")).toBeInTheDocument();
    // The call, not an identifier: the same ApprovalSubject the Approvals page renders, so the two cannot drift.
    expect(screen.getByText("title")).toBeInTheDocument();
    expect(screen.getByText("Q4 plan")).toBeInTheDocument();
    const row = screen.getByRole("listitem");
    expect(within(row).getAllByRole("button")).toHaveLength(2);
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
