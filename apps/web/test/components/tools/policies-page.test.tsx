import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ToolPermissionList } from "@hindsight-os/shared";
import { api, company, cmo, ids, me, toolCatalogEntry, toolConnection, toolPolicy, writer, webTools } from "@test/fixtures";
import { expectNoHorizontalOverflow, expectOneGradientButton, selectOption } from "@test/helpers";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { PoliciesPage } from "../../../src/components/tools/policies-page";

const co = company();
const base = api(`/companies/${co.id}`);
const cto = writer({ name: "CTO" });

/** The permission of each tool for every team: one connection with one tool. */
const everyTeam = (): ToolPermissionList => ({
  businessFunctionId: null,
  webTools: webTools(),
  hindsightOs: null,
  items: [
    {
      connectionId: ids.connection,
      name: "Notion (team)",
      applicationKey: "notion",
      enabled: true,
      tools: [{ toolName: "delete_page", phrase: "delete page", note: null, effect: "delete", permission: "ask", source: "default", scope: null, defaultPermission: "ask" }],
    },
  ],
});

/** The routes the page always asks for, so a test can name only the ones it is about. */
const rest = (): MockRoute[] => [
  { path: api("/me"), body: { ...me(), memberships: [{ ...me().memberships[0]!, role: "owner" }] } },
  { path: `${base}/tool-permissions`, body: everyTeam() },
  { path: `${base}/tool-profiles`, body: { items: [] } },
  { path: `${base}/tool-invocations?limit=50`, body: { items: [] } },
  { path: `${base}/tool-connections`, body: { items: [toolConnection()] } },
  { path: `${base}/agents`, body: { items: [cmo(), cto] } },
];

const open = () => renderWithProviders(<PoliciesPage />, { company: co });

describe("the organization's Tools page (Task C3)", () => {
  it("first shows the permission of each tool for every team, under the heading Every team", async () => {
    const calls = mockFetch([{ path: `${base}/tool-policies`, body: { items: [] } }, ...rest()]);
    open();
    const section = await screen.findByTestId("every-team-permissions");
    expect(within(section).getByRole("heading", { name: "Every team" })).toBeInTheDocument();
    const row = await within(section).findByTestId("permission-row");
    expect(within(row).getByText("Delete page")).toBeInTheDocument();
    expect(within(row).getByRole("combobox", { name: "Permission of Delete page" })).toHaveTextContent("Ask me first");
    // The table reads the rows for every team: the GET names no team.
    expect(calls.some((call) => call.method === "GET" && call.url === `${base}/tool-permissions`)).toBe(true);
    // The heading of the table comes before the heading of the limits.
    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings.indexOf("Every team")).toBeLessThan(headings.indexOf("Limits"));
  });

  it("focuses the requested organization setting after loading and preserves the link back to the agent", async () => {
    const returnTo = `/c/acme/teams/research/agents/${ids.writer}/tools?connection=${ids.connection}&service=notion`;
    globalThis.__hosTestSearch = new URLSearchParams({ connection: ids.connection, action: "delete_page", returnTo }).toString();
    mockFetch([{ path: `${base}/tool-policies`, body: { items: [] } }, ...rest()]);
    open();
    const row = await screen.findByTestId("permission-row");
    await waitFor(() => expect(row).toHaveFocus());
    expect(screen.getByRole("link", { name: "Back to tools" })).toHaveAttribute("href", returnTo);
  });

  it("a change for every team sends no team", async () => {
    const calls = mockFetch([
      { path: `${base}/tool-policies`, body: { items: [] } },
      { method: "PUT", path: `${base}/tool-permissions`, body: { businessFunctionId: null, connectionId: ids.connection, toolName: "delete_page", scope: "everyTeam", permission: "off", previous: null, released: 0, overriddenBy: [] } },
      ...rest(),
    ]);
    open();
    await screen.findByRole("combobox", { name: "Permission of Delete page" });
    await selectOption("Permission of Delete page", "Off");
    await waitFor(() => expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ businessFunctionId: null, connectionId: ids.connection, toolName: "delete_page", permission: "off" }));
  });

  it("Limits lists rate limits, blocks, and policies that name an agent or an effect, in the order they are applied", async () => {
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
    const limits = await screen.findByTestId("limits");
    expect(within(limits).getByRole("heading", { name: "Limits" })).toBeInTheDocument();
    const rows = await within(limits).findAllByRole("row");
    // Row 0 is the header. The limits are read top to bottom, so the table's order is the order of application.
    expect(within(rows[1]!).getByText("No deletes")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Blocks anything that deletes")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Ask before writing")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Asks you first for anything that writes")).toBeInTheDocument();
  });

  it("a limit that names an agent and an effect says both", async () => {
    mockFetch([{ path: `${base}/tool-policies`, body: { items: [toolPolicy({ name: "The CTO reads", policyType: "allow", selector: { agentId: cto.id, riskLevel: "read" } })] } }, ...rest()]);
    open();
    expect(await screen.findByText("Lets CTO use anything that reads")).toBeInTheDocument();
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

  it("has no trust rules section, and lists no trust rule or policy of one connection as a limit", async () => {
    const oneConnection = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa1";
    const trust = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa2";
    const calls = mockFetch([
      {
        path: `${base}/tool-policies`,
        body: {
          items: [
            toolPolicy({ id: ids.toolPolicy, name: "No deletes", policyType: "block", priority: 0, selector: { riskLevel: "destructive" } }),
            toolPolicy({ id: oneConnection, name: "Allow Notion", policyType: "allow", priority: 1, selector: { connectionId: ids.connection } }),
            toolPolicy({ id: trust, name: "CTO · notion__create_page", policyType: "trust_rule", priority: 2, selector: { agentId: cto.id, toolName: "create_page" } }),
            toolPolicy({ id: ids.toolPolicy2, name: "Ask the CTO", policyType: "require_approval", priority: 3, selector: { agentId: cto.id } }),
          ],
        },
      },
      { method: "POST", path: `${base}/tool-policies/reorder`, status: 200, body: { items: [] } },
      ...rest(),
    ]);
    open();
    const limits = await screen.findByTestId("limits");
    await within(limits).findByText("No deletes");
    expect(within(limits).getAllByRole("row")).toHaveLength(3);
    expect(screen.queryByText("Allow Notion")).not.toBeInTheDocument();
    expect(screen.queryByText("CTO · notion__create_page")).not.toBeInTheDocument();
    expect(screen.queryByText("Remembered permissions")).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.includes("/trust-rules"))).toBe(false);

    // A move sends the whole order. The hidden policies keep their places.
    await userEvent.click(within(limits).getByRole("button", { name: "Move Ask the CTO up" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/reorder"))?.body).toEqual({ policyIds: [ids.toolPolicy2, oneConnection, trust, ids.toolPolicy] }));
  });

  it("the dialog offers only limits, and asks for an agent or an effect before it allows or asks about one app", async () => {
    const calls = mockFetch([
      { path: `${base}/tool-policies`, body: { items: [] } },
      { method: "POST", path: `${base}/tool-policies`, body: toolPolicy({ name: "Ask the CTO about Notion" }) },
      ...rest(),
    ]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Add a limit" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByLabelText("What it does"));
    const offered = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(offered).toEqual(["Limit how often", "Block", "Ask me first", "Allow"]);
    await userEvent.click(screen.getByRole("option", { name: "Ask me first" }));

    await userEvent.type(within(dialog).getByLabelText("Name"), "Ask the CTO about Notion");
    await selectOption("App", "Notion (team)");
    expect(within(dialog).getByTestId("limit-needs-agent-or-effect")).toHaveTextContent("Choose an agent or an effect.");
    expect(within(dialog).getByRole("button", { name: "Add the limit" })).toBeDisabled();

    await selectOption("Agent", "CTO");
    expect(within(dialog).queryByTestId("limit-needs-agent-or-effect")).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Add the limit" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url === `${base}/tool-policies`)?.body).toMatchObject({ policyType: "require_approval", selector: { agentId: cto.id, connectionId: ids.connection } }));
  });

  it("the dialog asks for an agent before it allows anything, because an allow by effect changes no permission", async () => {
    mockFetch([{ path: `${base}/tool-policies`, body: { items: [] } }, ...rest()]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Add a limit" }));
    const dialog = await screen.findByRole("dialog");
    await selectOption("What it does", "Allow");
    await userEvent.type(within(dialog).getByLabelText("Name"), "Deletes are fine");
    await selectOption("Effect", "deletes");
    expect(within(dialog).getByTestId("limit-needs-agent-or-effect")).toHaveTextContent("Choose an agent. To let every agent use a tool, set the tool to Allow under Every team.");
    expect(within(dialog).getByRole("button", { name: "Add the limit" })).toBeDisabled();
    await selectOption("Agent", "CTO");
    expect(within(dialog).getByRole("button", { name: "Add the limit" })).toBeEnabled();
  });

  it("lists the older rules that still give a team reach, apart from the limits, and removes one", async () => {
    const oneConnection = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb1";
    const trust = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb2";
    const disabledBlock = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb3";
    const teamId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb4";
    let removed = false;
    const calls = mockFetch([
      {
        path: `${base}/tool-policies`,
        body: () => ({
          items: [
            toolPolicy({ id: ids.toolPolicy, name: "No deletes", policyType: "block", priority: 0, selector: { riskLevel: "destructive" } }),
            ...(removed ? [] : [toolPolicy({ id: oneConnection, name: "Allow Notion", policyType: "allow", priority: 1, selector: { connectionId: ids.connection } })]),
            toolPolicy({ id: trust, name: "CTO · notion__create_page", policyType: "trust_rule", priority: 2, selector: { agentId: cto.id, connectionId: ids.connection, toolName: "create_page" } }),
            toolPolicy({ id: disabledBlock, name: "Old block", policyType: "block", priority: 3, enabled: false, selector: { connectionId: ids.connection } }),
          ],
        }),
      },
      { path: `${base}/teams`, body: { items: [{ id: teamId, companyId: co.id, name: "Planning team", slug: "planning", leadAgentId: null, leadAgentName: null, agentIds: [cto.id], createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" }] } },
      { method: "DELETE", path: `${base}/tool-policies/${oneConnection}`, body: () => ((removed = true), undefined) },
      ...rest(),
    ]);
    open();
    const older = await screen.findByTestId("older-rules");
    expect(within(older).getByRole("heading", { name: "Older rules that let a team use a tool" })).toBeInTheDocument();
    const rows = within(older).getAllByTestId("older-rule");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Every team");
    expect(rows[0]).toHaveTextContent("Notion (team)");
    await waitFor(() => expect(rows[1]).toHaveTextContent("Planning team"));
    expect(rows[1]).toHaveTextContent("Create page in Notion (team)");
    // A disabled block gives no reach, so it is not listed.
    expect(within(older).queryByText("Old block")).not.toBeInTheDocument();
    // The rows read only: no menu, and no move.
    expect(within(older).queryByRole("combobox")).not.toBeInTheDocument();
    await userEvent.click(within(rows[0]!).getByRole("button", { name: "Remove Allow Notion" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url === `${base}/tool-policies/${oneConnection}`)).toBe(true));
    await waitFor(() => expect(within(screen.getByTestId("older-rules")).getAllByTestId("older-rule")).toHaveLength(1));
  });

  it("shows no older rules section when no such rule exists", async () => {
    mockFetch([{ path: `${base}/tool-policies`, body: { items: [toolPolicy({ name: "No deletes" })] } }, ...rest()]);
    open();
    await screen.findByText("No deletes");
    expect(screen.queryByTestId("older-rules")).not.toBeInTheDocument();
  });

  it("answers what would happen for an agent and a tool, naming the limit that decided", async () => {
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
    expect(await screen.findByText("Blocked by No deletes.")).toBeInTheDocument();
  });

  it("offers one primary action and fits a phone", async () => {
    mockFetch([{ path: `${base}/tool-policies`, body: { items: [toolPolicy({ name: "No deletes" })] } }, ...rest()]);
    const { container } = open();
    await screen.findByText("No deletes");
    expectOneGradientButton(container, "Add a limit");
    mockFetch([{ path: `${base}/tool-policies`, body: { items: [toolPolicy({ name: "No deletes" })] } }, ...rest()]);
    await expectNoHorizontalOverflow(<PoliciesPage />, { company: co, settled: "No deletes" });
  });
});
