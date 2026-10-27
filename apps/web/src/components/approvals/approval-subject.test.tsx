import { screen, within } from "@testing-library/react";
import type { Approval } from "@hindsight-os/shared";
import { ApprovalSubject } from "./approval-subject";
import { approval, orgProposalApproval, planSubject, projectPlanApproval } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";

describe("ApprovalSubject", () => {
  /**
   * The card used to show a body, an account chip and "Goes out Oct 22" and never the verb, so the operator worked
   * out what Approve did from the shape of the card. The act, the thing and the time are now one sentence above it.
   */
  it("names the act above the post, and renders the post as the post", () => {
    renderWithProviders(<ApprovalSubject approval={approval({ title: "Publish the launch post", subject: { kind: "post", body: "We shipped it.", imageUrl: "https://example.test/a.png", account: "linkedin:acme", scheduledAt: "2026-10-22T09:00:00.000Z" } })} />);
    expect(screen.getByTestId("approval-act")).toHaveTextContent('Publish "We shipped it." to linkedin:acme at Oct 22, 2026, 9:00 AM.');
    expect(screen.getByText("We shipped it.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /image attached to the post/i })).toHaveAttribute("src", "https://example.test/a.png");
  });

  it("says a destructive tool call cannot be undone", () => {
    renderWithProviders(
      <ApprovalSubject approval={approval({ subject: { kind: "tool_call", toolName: "notion__delete_page", connectionName: "Notion (team)", argumentsPreview: [], riskLevel: "destructive" } })} />,
    );
    expect(screen.getByTestId("approval-act")).toHaveTextContent("Run notion__delete_page through Notion (team), against the real account. This cannot be undone.");
  });

  /** Her sentence already names the count and the objective, and the list names each hire. A second line repeats both. */
  it("adds no act sentence to a team proposal", () => {
    renderWithProviders(<ApprovalSubject approval={orgProposalApproval()} />);
    expect(screen.getAllByTestId("org-proposal-hire")).toHaveLength(4);
    expect(screen.queryByTestId("approval-act")).toBeNull();
  });

  it("renders a document, and marks the lines a revision changes", () => {
    renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "document", title: "Launch post", body: "One\nTwo changed", previousBody: "One\nTwo", documentId: null } })} />);
    expect(screen.getByText("Launch post")).toBeInTheDocument();
    expect(screen.getByTestId("approval-subject-diff")).toHaveTextContent("Two changed");
    expect(screen.getByTestId("approval-subject-diff")).toHaveTextContent("Two");
  });

  /**
   * A charter is markdown and is the whole of what the operator is approving. Rendered into a paragraph it became
   * one wall — "# Chief Marketing Officer You are the ... ## What you own - Positioning and messaging:" — which is
   * what an operator was looking at when they asked for this.
   *
   * What this can check is that the charter goes through the markdown renderer rather than a bare paragraph, which
   * is exactly the regression. It cannot check that the markdown is *parsed*: jest maps react-markdown to a stub
   * that renders its source as text, because the real package is ESM-only. The parsed output is asserted in
   * `e2e/governance.spec.ts`, where the real renderer runs in a real browser.
   */
  it("sends a hire's charter through the markdown renderer, not a paragraph", () => {
    const charter = "# Chief Marketing Officer\n\nYou are the CMO.\n\n## What you own\n\n- Positioning and messaging\n";
    renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "hire", name: "Casey", role: "marketing", title: "Chief Marketing Officer", charter } })} />);
    const rendered = screen.getAllByTestId("markdown");
    expect(rendered.some((node) => node.textContent === charter)).toBe(true);
  });

  it("renders a task action as one sentence with its target, a hire, and a budget override", () => {
    const { unmount } = renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "task_action", action: "Publish the launch post", taskIdentifier: "OPS-12", taskTitle: "Launch", taskId: null } })} />);
    expect(screen.getByText("Publish the launch post")).toBeInTheDocument();
    expect(screen.getByText("OPS-12")).toBeInTheDocument();
    unmount();
    const second = renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "hire", name: "Intern", role: "engineer", title: "Engineer", charter: "Ship the site." } })} />);
    expect(screen.getByText("Intern")).toBeInTheDocument();
    expect(screen.getByText("Ship the site.")).toBeInTheDocument();
    second.unmount();
    renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "budget_override", scopeName: "Writer", windowKind: "month", limitCents: 1000, observedCents: 1200 } })} />);
    expect(screen.getByText("Writer")).toBeInTheDocument();
    expect(screen.getByText("Limit $10.00 · spent $12.00")).toBeInTheDocument();
  });

  // `jest.setup.ts`'s next-intl mock resolves keys against the real `en.json`, so these assert the English Step 4
  // adds, not the key — a key coming back would mean the mock found nothing, which is the failure worth seeing.
  it("says plainly when it cannot show the subject, and never shows an identifier instead", () => {
    renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "unrenderable" } })} />);
    expect(screen.getByText("The agent did not include what it wants approved, so there is nothing to show here. Ask it in a comment before deciding.")).toBeInTheDocument();
    expect(screen.queryByText(/[0-9a-f]{8}-[0-9a-f]{4}/)).not.toBeInTheDocument();
  });

  it("keeps the identifiers and the evidence collapsed, never as the primary content", () => {
    renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "post", body: "We shipped it.", imageUrl: null, account: "linkedin:acme", scheduledAt: null } })} />);
    const evidence = screen.getByRole("button", { name: "Identifiers and references" });
    expect(evidence).toHaveAttribute("aria-expanded", "false");
    // The subject is above the disclosure in the DOM, so it is what the operator reads first.
    expect(screen.getByText("We shipped it.").compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // P5a: the call itself on the card, so a tool approval is decided from what would happen, not from an id.
  it("renders a tool call as the call: the tool, the connection, the effect, and the arguments", () => {
    renderWithProviders(
      <ApprovalSubject
        approval={approval({ kind: "tool_action", subject: { kind: "tool_call", toolName: "notion__create_page", connectionName: "Notion (team)", riskLevel: "write", argumentsPreview: [{ key: "title", value: "Q4 plan" }] } })}
      />,
    );
    expect(screen.getByText("notion__create_page")).toBeInTheDocument();
    expect(screen.getByText("Notion (team)")).toBeInTheDocument();
    expect(screen.getByText("Writes")).toBeInTheDocument();
    expect(screen.getByText("title")).toBeInTheDocument();
    expect(screen.getByText("Q4 plan")).toBeInTheDocument();
  });

  it("a tool call with no arguments says so rather than showing an empty list, and keeps its identifiers folded away", () => {
    renderWithProviders(
      <ApprovalSubject approval={approval({ kind: "tool_action", payload: { invocationId: "inv-1" }, subject: { kind: "tool_call", toolName: "notion__search_pages", connectionName: "Notion (team)", riskLevel: "read", argumentsPreview: [] } })} />,
    );
    expect(screen.getByText("None")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Identifiers and references" })).toHaveAttribute("aria-expanded", "false");
  });

  /**
   * P10a: the Chief's team proposal reads as one card — the objective, the budget, and one row per hire — so the
   * Boss decides on the team, not on a title and an identifier. The metric a hire owns is not on the subject, so the
   * row says only that it owns one; inventing a name here would be a second source for the OKR board.
   */
  /**
   * The one page the Boss reads before anything is hired, and the thing he ticks. The plan document and the
   * objective tree were the same promise written twice: one readable and unmeasurable, one measurable and
   * unreadable. This answers four questions in order and carries the checkboxes on the same object.
   */
  it("renders a team proposal as the plan: what we are trying to do, how we will know, who will do it, what we are not doing", () => {
    renderWithProviders(<ApprovalSubject approval={orgProposalApproval()} />);
    // What we are trying to do.
    expect(screen.getByRole("heading", { name: "Become the channel runners come back to" })).toBeInTheDocument();
    expect(screen.getByText("$500.00/month")).toBeInTheDocument();

    // How we will know, in the tree's own words, with each number's start, target and date.
    const numbers = screen.getByTestId("org-proposal-numbers");
    expect(numbers).toHaveTextContent("Returning viewers per video: 0 to 400 by Apr 1, 2027");
    expect(numbers).toHaveTextContent("Average watch-through: 0% to 45% by Apr 1, 2027");

    // Who will do it, each with the number they own named rather than "Owns a key result".
    const hires = screen.getAllByTestId("org-proposal-hire");
    expect(hires).toHaveLength(4);
    expect(hires[0]).toHaveTextContent("Mara Quinn");
    expect(hires[0]).toHaveTextContent("Head of Content");
    expect(hires[0]).toHaveTextContent("Owns the publishing calendar and the voice of every video.");
    expect(hires[0]).toHaveTextContent("Owns Returning viewers per video");
    expect(hires[1]).toHaveTextContent("Owns Average watch-through");
    expect(screen.getAllByText("Lead")).toHaveLength(1);
    expect(within(hires[0]!).getByText("Lead")).toBeInTheDocument();
    expect(within(hires[2]!).queryByText(/^Owns /)).toBeNull();

    // How we will deliver it: the pieces of work behind the numbers.
    expect(screen.getByTestId("org-proposal-workstreams")).toBeInTheDocument();

    // What we are not doing. An objective is a choice, and a plan that names no alternative has not made one.
    expect(screen.getByTestId("org-proposal-not-doing")).toHaveTextContent("No shorts. One long video a week beats five of anything.");

    // No id leaks onto the page: the Boss reads metrics, not uuids.
    expect(screen.queryByText(/019a0f6e/)).not.toBeInTheDocument();
  });

  /** A proposal raised before the plan fields existed, or by a Chief who named no alternative, still reads. */
  it("leaves out the sections a proposal has nothing for, and falls back when a number is not on the subject", () => {
    const base = orgProposalApproval().subject as Extract<Approval["subject"], { kind: "org_proposal" }>;
    renderWithProviders(<ApprovalSubject approval={orgProposalApproval({ subject: { ...base, keyResults: [], notDoing: [] } })} />);
    expect(screen.queryByTestId("org-proposal-numbers")).toBeNull();
    expect(screen.queryByTestId("org-proposal-not-doing")).toBeNull();
    // The hire still says it owns one, because it does; it just cannot say which.
    expect(screen.getAllByText("Owns a key result")).toHaveLength(2);
    // The workstream still says it moves one, because it does; it just cannot say which.
    expect(screen.getAllByText("Moves one of the numbers")).toHaveLength(2);
    expect(screen.queryByText(/Moves undefined/)).toBeNull();
  });

  /**
   * D3: the same plan, wherever the Boss reads it. The Inbox row and the approval page render this branch, so the
   * fifth question has to be here as well as on the desk.
   */
  it("reads how we will deliver it, between how we will know and who will do it", () => {
    renderWithProviders(<ApprovalSubject approval={orgProposalApproval()} />);
    expect(screen.getByText("How we will deliver it")).toBeInTheDocument();
    const plan = screen.getByTestId("org-proposal-plan");
    const sections = Array.from(plan.querySelectorAll("[data-testid]")).map((node) => node.getAttribute("data-testid"));
    expect(sections.indexOf("org-proposal-workstreams")).toBeGreaterThan(sections.indexOf("org-proposal-numbers"));
    const rows = screen.getAllByTestId("org-proposal-stream");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Move returning viewers");
    expect(rows[0]).toHaveTextContent("Moves Returning viewers per video");
    expect(rows[1]).toHaveTextContent("Repeats: Every Monday at 09:00");
    expect(screen.queryByText(/019a0f6e/)).toBeNull();
  });

  it("leaves the section out of a plan that carries none", () => {
    renderWithProviders(<ApprovalSubject approval={orgProposalApproval({ subject: { ...planSubject(), workstreams: undefined } })} />);
    expect(screen.queryByTestId("org-proposal-workstreams")).toBeNull();
    expect(screen.getByTestId("org-proposal-numbers")).toBeInTheDocument();
  });

  /**
   * D2: the Boss approves the plan from the Inbox too. A project's plan has no key results, so "How we will know"
   * is gone, and what replaces it is the thing he is being handed.
   */
  it("reads a project plan: what we hand over, who does it, what we are not doing", () => {
    renderWithProviders(<ApprovalSubject approval={projectPlanApproval()} />);
    expect(screen.getByText("What we hand over")).toBeInTheDocument();
    expect(screen.getByText("A battlecard for each of the three named competitors")).toBeInTheDocument();
    expect(screen.getByText("Who will do it")).toBeInTheDocument();
    expect(screen.getByText("What we are not doing")).toBeInTheDocument();
    expect(screen.queryByTestId("org-proposal-numbers")).toBeNull();
    // Nobody owns a number, so no hire claims one and no warning says a number lost its owner.
    expect(screen.queryByText("Owns a key result")).toBeNull();
  });

  /** An initiative's card does not change. */
  it("still reads an initiative's numbers and says nothing about a deliverable", () => {
    renderWithProviders(<ApprovalSubject approval={orgProposalApproval()} />);
    expect(screen.getByTestId("org-proposal-numbers")).toBeInTheDocument();
    expect(screen.queryByText("What we hand over")).toBeNull();
  });

  it("says plainly when a team proposal carries no budget", () => {
    renderWithProviders(<ApprovalSubject approval={orgProposalApproval({ subject: { ...(orgProposalApproval().subject as Extract<Approval["subject"], { kind: "org_proposal" }>), budgetCents: 0 } })} />);
    expect(screen.getByText("No budget set")).toBeInTheDocument();
    expect(screen.queryByText(/\/month/)).not.toBeInTheDocument();
  });
});
