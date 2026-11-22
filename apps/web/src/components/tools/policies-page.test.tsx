import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, cmo, ids, toolCatalogEntry, toolConnection, toolPolicy, writer } from "@/test/fixtures";
import { expectNoHorizontalOverflow, expectOneGradientButton, selectOption } from "@/test/helpers";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { PoliciesPage } from "./policies-page";

const co = company();
const base = api(`/companies/${co.id}`);
const cto = writer({ name: "CTO" });

/** The routes the page always asks for, so a test can name only the ones it is about. */
const rest = (): MockRoute[] => [
  { path: `${base}/tool-policies/trust-rules`, body: { items: [] } },
  { path: `${base}/tool-profiles`, body: { items: [] } },
  { path: `${base}/tool-invocations?limit=50`, body: { items: [] } },
  { path: `${base}/tool-connections`, body: { items: [toolConnection()] } },
  { path: `${base}/agents`, body: { items: [cmo(), cto] } },
];

const open = () => renderWithProviders(<PoliciesPage />, { company: co });

describe("the rules page", () => {
  it("lists rules in the order they are applied and says what each one does in one line", async () => {
    mockFetch([
      {
        path: `${base}/tool-policies`,
        body: {
          items: [
            toolPolicy({ id: ids.toolPolicy, name: "No deletes", policyType: "block", priority: 0, selector: { riskLevel: "destructive" } }),
            toolPolicy({ id: ids.toolPolicy2, name: "Ask before writing", policyType: "require_approval", priority: 1, selector: { riskLevel: "write" } }),
          ],
        },
      },
      ...rest(),
    ]);
    open();
    const rows = await screen.findAllByRole("row");
    // Row 0 is the header: the rulebook is read top to bottom, so the table's order is the order of application.
    expect(within(rows[1]!).getByText("No deletes")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Blocks anything that deletes")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Ask before writing")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Asks you first for anything that writes")).toBeInTheDocument();
  });

  it("a rate limit reads as English for every window, singular included", async () => {
    mockFetch([
      {
        path: `${base}/tool-policies`,
        body: {
          items: [
            toolPolicy({ id: ids.toolPolicy, name: "Minute", policyType: "rate_limit", priority: 0, selector: {}, config: { limit: 5, windowKind: "minute", scope: "agent" } }),
            toolPolicy({ id: ids.toolPolicy2, name: "Day", policyType: "rate_limit", priority: 1, selector: {}, config: { limit: 1, windowKind: "day", scope: "agent" } }),
          ],
        },
      },
      ...rest(),
    ]);
    open();
    expect(await screen.findByText("At most 5 calls per minute")).toBeInTheDocument();
    expect(screen.getByText("At most 1 call per day")).toBeInTheDocument();
  });

  it("answers what would happen for an agent and a tool, naming the rule that decided", async () => {
    mockFetch([
      { path: `${base}/tool-policies`, body: { items: [toolPolicy({ id: ids.toolPolicy, name: "No deletes", policyType: "block", selector: { riskLevel: "destructive" } })] } },
      { path: `${base}/tool-profiles/effective/agents/${cto.id}`, body: { items: [toolCatalogEntry({ name: "notion__create_page" })] } },
      { method: "POST", path: `${base}/tool-policies/test`, status: 200, body: { decision: "deny", reason: "policy_block", policyIds: [ids.toolPolicy], profileIds: [], permission: { permission: "allow", source: "default" } } },
      ...rest(),
    ]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Try it" }));
    await selectOption("Agent", "CTO");
    await selectOption("Tool", "Search pages");
    await userEvent.click(screen.getByRole("button", { name: "Check" }));
    // The same pure decision the real call runs, named by the rule that made it — not a sentence about a code.
    expect(await screen.findByText("Blocked by No deletes.")).toBeInTheDocument();
  });

  it("remembered permissions are listed apart, with what each one allows and a way to take it back", async () => {
    const remembered = toolPolicy({ policyType: "trust_rule", name: "CTO · notion__create_page", selector: { agentId: cto.id, toolName: "create_page" } });
    let revoked = false;
    mockFetch([
      { path: `${base}/tool-policies`, body: { items: [] } },
      { path: `${base}/tool-policies/trust-rules`, body: () => ({ items: revoked ? [] : [remembered] }) },
      { method: "POST", path: `${base}/tool-policies/${remembered.id}/revoke`, status: 204, body: () => ((revoked = true), undefined) },
      ...rest().filter((route) => route.path !== `${base}/tool-policies/trust-rules`),
    ]);
    open();
    expect(await screen.findByText("CTO · notion__create_page")).toBeInTheDocument();
    expect(screen.getByText("You said yes to this one before.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ask me again" }));
    expect(await screen.findByText("You have not allowed anything without asking yet.")).toBeInTheDocument();
  });

  it("offers one primary action and fits a phone", async () => {
    mockFetch([{ path: `${base}/tool-policies`, body: { items: [toolPolicy({ name: "No deletes" })] } }, ...rest()]);
    const { container } = open();
    await screen.findByText("No deletes");
    expectOneGradientButton(container, "Add a rule");
    mockFetch([{ path: `${base}/tool-policies`, body: { items: [toolPolicy({ name: "No deletes" })] } }, ...rest()]);
    await expectNoHorizontalOverflow(<PoliciesPage />, { company: co, settled: "No deletes" });
  });
});
