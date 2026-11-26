import { screen } from "@testing-library/react";
import { RequestSubject } from "../../../src/components/tasks/request-subject";
import { renderWithProviders } from "@test/render";

describe("RequestSubject", () => {
  /**
   * The card used to show a body, an account chip and "Goes out Oct 22" and never the verb, so the operator worked
   * out what Approve did from the shape of the card. The act, the thing and the time are now one sentence above it.
   */
  it("names the act above the post, and renders the post as the post", () => {
    renderWithProviders(<RequestSubject subject={{ kind: "post", body: "We shipped it.", imageUrl: "https://example.test/a.png", account: "linkedin:acme", scheduledAt: "2026-10-22T09:00:00.000Z" }} />);
    expect(screen.getByTestId("approval-act")).toHaveTextContent('Publish "We shipped it." to linkedin:acme at Oct 22, 2026, 9:00 AM.');
    expect(screen.getByText("We shipped it.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /image attached to the post/i })).toHaveAttribute("src", "https://example.test/a.png");
  });

  it("says a destructive tool call cannot be undone", () => {
    renderWithProviders(
      <RequestSubject subject={{ kind: "tool_call", toolName: "notion__delete_page", connectionName: "Notion (team)", argumentsPreview: [], riskLevel: "destructive" }} />,
    );
    expect(screen.getByTestId("approval-act")).toHaveTextContent("Run Delete page through Notion (team), against the real account. This cannot be undone.");
  });

  it("renders a document, and marks the lines a revision changes", () => {
    renderWithProviders(<RequestSubject subject={{ kind: "document", title: "Launch post", body: "One\nTwo changed", previousBody: "One\nTwo", documentId: null }} />);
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
    renderWithProviders(<RequestSubject subject={{ kind: "hire", name: "Casey", role: "marketing", title: "Chief Marketing Officer", charter }} />);
    const rendered = screen.getAllByTestId("markdown");
    expect(rendered.some((node) => node.textContent === charter)).toBe(true);
  });

  // `jest.setup.ts`'s next-intl mock resolves keys against the real `en.json`, so these assert the English Step 4
  // adds, not the key — a key coming back would mean the mock found nothing, which is the failure worth seeing.
  it("says plainly when it cannot show the subject, and never shows an identifier instead", () => {
    renderWithProviders(<RequestSubject subject={{ kind: "unrenderable" }} />);
    expect(screen.getByText("The agent did not include what it wants approved, so there is nothing to show here. Ask it in a comment before deciding.")).toBeInTheDocument();
    expect(screen.queryByText(/[0-9a-f]{8}-[0-9a-f]{4}/)).not.toBeInTheDocument();
  });

  // P5a: the call itself on the card, so a tool approval is decided from what would happen, not from an id.
  it("renders a tool call as the call: the tool, the connection, the effect, and the arguments", () => {
    renderWithProviders(
      <RequestSubject subject={{ kind: "tool_call", toolName: "notion__create_page", connectionName: "Notion (team)", riskLevel: "write", argumentsPreview: [{ key: "title", value: "Q4 plan" }] }} />,
    );
    // The tool is named in words. Its own name never shows.
    expect(screen.getByText(/^Create page ·/u)).toBeInTheDocument();
    expect(screen.queryByText("notion__create_page")).toBeNull();
    expect(screen.getByText(/Through Notion \(team\)/u)).toBeInTheDocument();
    expect(screen.getByText("Changes data")).toBeInTheDocument();
    expect(screen.getByText("title")).toBeInTheDocument();
    expect(screen.getByText("Q4 plan")).toBeInTheDocument();
  });

  // WORKPR-31: the card led with composio__COMPOSIO_MULTI_EXECUTE_TOOL and a JSON dump. It leads with what the call does.
  it("leads with what the call does, shows every argument, and never shows the tool's own name", () => {
    renderWithProviders(
      <RequestSubject
        subject={{ kind: "tool_call", toolName: "composio__COMPOSIO_MULTI_EXECUTE_TOOL", label: "Google Search Console: list sites", connectionName: "Composio", riskLevel: "read", argumentsPreview: [{ key: "thought", value: "List properties." }] }}
      />,
    );
    expect(screen.getByTestId("approval-act")).toHaveTextContent("Run Google Search Console: list sites through Composio, against the real account.");
    expect(screen.getByText(/Google Search Console: list sites ·/u)).toBeInTheDocument();
    expect(screen.queryByText("Details")).toBeNull();
    expect(screen.getByText("List properties.")).toBeInTheDocument();
    expect(screen.queryByText(/COMPOSIO_MULTI_EXECUTE_TOOL/)).toBeNull();
  });

  /** WORKPR-46: a code runner was marked "Deletes" and "cannot be undone". Its code decides what it does. */
  it("says a code runner can run any code, shows the code in a code block, and does not claim it cannot be undone", () => {
    renderWithProviders(
      <RequestSubject subject={{ kind: "tool_call", toolName: "composio__COMPOSIO_REMOTE_WORKBENCH", connectionName: "Composio", riskLevel: "destructive", argumentsPreview: [{ key: "code_to_execute", value: "print(1)" }] }} />,
    );
    expect(screen.getByTestId("approval-act")).toHaveTextContent("Run the code below through Composio, against the real account. Hindsight OS cannot tell from the code what it changes.");
    expect(screen.getByTestId("held-chip")).toHaveTextContent("Can run any code");
    expect(screen.getByTestId("held-code")).toHaveTextContent("print(1)");
    expect(screen.queryByText(/cannot be undone/u)).toBeNull();
  });

  it("a tool call with no arguments says so rather than showing an empty list", () => {
    renderWithProviders(
      <RequestSubject subject={{ kind: "tool_call", toolName: "notion__search_pages", connectionName: "Notion (team)", riskLevel: "read", argumentsPreview: [] }} />,
    );
    expect(screen.getByText("None")).toBeInTheDocument();
  });
});
