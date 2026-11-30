import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ToolPermissionList, ToolPermissionSetting } from "@hindsight-os/shared";
import { api, cmo, company, connectionGrant, ids, me, toolCatalogEntry, toolConnection, writer, webTools } from "@test/fixtures";
import { selectOption } from "@test/helpers";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ConnectionDetail } from "../../../src/components/connectors/connection-detail";

const co = company();
const base = api(`/companies/${ids.company}`);
const connection = `${base}/tool-connections/${ids.connection}`;

const deleteEntry = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb1";
const entries = () => [
  toolCatalogEntry({ id: ids.catalogEntry, name: "notion__search_pages", toolName: "search_pages", title: "Search pages", description: "Find pages in the workspace.", riskLevel: "read" }),
  toolCatalogEntry({ id: ids.catalogEntry2, name: "notion__create_page", toolName: "create_page", title: "Create a page", description: "Add a page to the workspace.", riskLevel: "write" }),
  toolCatalogEntry({ id: deleteEntry, name: "notion__delete_page", toolName: "delete_page", title: "Delete a page", description: "Remove a page.", riskLevel: "destructive" }),
];

const setting = (toolName: string, effect: ToolPermissionSetting["effect"], permission: "allow" | "ask"): ToolPermissionSetting => ({
  toolName,
  phrase: toolName.replaceAll("_", " "),
  note: null,
  effect,
  permission,
  source: "default",
  scope: null,
  defaultPermission: permission,
});

/** The permission of each tool for every team, as the Tools page reads it. */
const permissions = (): ToolPermissionList => ({
  businessFunctionId: null,
  webTools: webTools(),
  hindsightOs: null,
  items: [{ connectionId: ids.connection, name: "Notion (team)", applicationKey: "notion", enabled: true, tools: [setting("search_pages", "other", "allow"), setting("create_page", "other", "allow"), setting("delete_page", "delete", "ask")] }],
});

/** `over` comes first so a test can answer a route the base table also answers. */
const routes = (over: MockRoute[] = []): MockRoute[] => [
  ...over,
  { path: api("/me"), body: { ...me(), memberships: [{ ...me().memberships[0]!, role: "owner" }] } },
  { path: `${base}/tool-permissions`, body: permissions() },
  { path: connection, body: toolConnection({}) },
  { path: `${connection}/catalog`, body: { items: entries() } },
  { path: `${connection}/grants`, body: { items: [connectionGrant({ kind: "organization" })] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${connection}/scopes`, body: { items: [{ identity: "notion", name: "Notion", scope: "organization", teamIds: [] }] } },
  { path: `${base}/teams`, body: { items: [] } },
];

const open = () => renderWithProviders(<ConnectionDetail connectionId={ids.connection} />, { company: co });

describe("a connection's detail page", () => {
  it("says what the connection can reach: every tool, what it does, and whether it reads or writes", async () => {
    mockFetch(routes());
    open();
    const table = await screen.findByRole("table");
    const search = within(table).getByRole("row", { name: /Search pages/ });
    expect(within(search).getByText("Reads")).toBeInTheDocument();
    const create = within(table).getByRole("row", { name: /Create a page/ });
    expect(within(create).getByText("Writes")).toBeInTheDocument();
    expect(within(create).getByText("Add a page to the workspace.")).toBeInTheDocument();
  });

  it("refreshing says what changed in one sentence instead of making the operator compare lists", async () => {
    mockFetch(routes([{ method: "POST", path: `${connection}/catalog/refresh`, status: 200, body: { added: 2, changed: 1, removed: 0, total: 14 } }]));
    open();
    await screen.findByRole("table");
    await userEvent.click(screen.getByRole("button", { name: "Refresh tools" }));
    expect(await screen.findByText("2 added, 1 changed, 0 gone.")).toBeInTheDocument();
  });

  it("shows the effect of each tool as text, and the permission menu for every team in place of a risk menu (Task C3)", async () => {
    const calls = mockFetch(
      routes([{ method: "PUT", path: `${base}/tool-permissions`, body: { businessFunctionId: null, connectionId: ids.connection, toolName: "delete_page", scope: "everyTeam", permission: "allow", previous: null, released: 0, overriddenBy: [] } }]),
    );
    open();
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Permission for every team" })).toBeInTheDocument();
    const remove = within(table).getByRole("row", { name: /Delete a page/ });
    expect(within(remove).getByText("Deletes")).toBeInTheDocument();
    const menu = await within(remove).findByRole("combobox", { name: "Permission of Delete page" });
    expect(menu).toHaveTextContent("Ask me first");
    expect(within(remove).getByText("Default")).toBeInTheDocument();
    // One menu per tool, and each is a permission. No menu sets the effect.
    expect(within(table).getAllByRole("combobox")).toHaveLength(3);
    await selectOption("Permission of Delete page", "Allow");
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ businessFunctionId: null, connectionId: ids.connection, toolName: "delete_page", permission: "allow" }));
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("matches each tool by its exact name, and only a Composio slug by its name in upper case", async () => {
    const lower = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb5";
    const upper = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb6";
    const twoNames = [
      toolCatalogEntry({ id: lower, name: "notion__fetch", toolName: "fetch", title: "Fetch a page", description: "Read one page.", riskLevel: "read" }),
      toolCatalogEntry({ id: upper, name: "notion__FETCH", toolName: "FETCH", title: "Fetch every page", description: "Read every page.", riskLevel: "read" }),
    ];
    const list = (applicationKey: string, tools: ToolPermissionSetting[]): ToolPermissionList => ({ businessFunctionId: null, webTools: webTools(), hindsightOs: null, items: [{ connectionId: ids.connection, name: "Notion (team)", applicationKey, enabled: true, tools }] });
    mockFetch(routes([{ path: `${connection}/catalog`, body: { items: twoNames } }, { path: `${base}/tool-permissions`, body: list("notion", [setting("fetch", "other", "allow"), setting("FETCH", "other", "ask")]) }]));
    const { unmount } = open();
    const table = await screen.findByRole("table");
    expect(await within(within(table).getByRole("row", { name: /Fetch a page/ })).findByRole("combobox")).toHaveTextContent("Allow");
    expect(within(within(table).getByRole("row", { name: /Fetch every page/ })).getByRole("combobox")).toHaveTextContent("Ask me first");
    unmount();

    // A Composio connection lists its meta-tools in upper case. The catalog keeps the name the server gave.
    mockFetch(
      routes([
        { path: `${connection}/catalog`, body: { items: [toolCatalogEntry({ id: lower, name: "composio__composio_manage_connections", toolName: "composio_manage_connections", title: "Manage connections", description: "Make and remove accounts.", riskLevel: "write" })] } },
        { path: `${base}/tool-permissions`, body: list("composio", [setting("COMPOSIO_MANAGE_CONNECTIONS", "other", "ask")]) },
      ]),
    );
    open();
    const composio = await screen.findByRole("table");
    expect(await within(within(composio).getByRole("row", { name: /Manage connections/ })).findByRole("combobox")).toHaveTextContent("Ask me first");
  });

  it("a member without the capability reads each permission and gets no menu", async () => {
    mockFetch(routes([{ path: api("/me"), body: { ...me(), memberships: [{ ...me().memberships[0]!, role: "member" }] } }]));
    open();
    const table = await screen.findByRole("table");
    const remove = within(table).getByRole("row", { name: /Delete a page/ });
    expect(await within(remove).findByText("Ask me first")).toBeInTheDocument();
    expect(within(table).queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("a connection arrives as a draft, and one switch is what turns it on", async () => {
    const calls = mockFetch(
      routes([
        { path: connection, body: toolConnection({ enabled: false, status: "draft" }) },
        { method: "PATCH", path: connection, status: 200, body: toolConnection({ enabled: true, status: "active" }) },
      ]),
    );
    open();
    const toggle = await screen.findByRole("switch", { name: "On" });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH" && c.url === connection)).toBe(true));
    // Both fields, because a connection that is enabled but still a draft reads as neither on nor off.
    expect(calls.find((c) => c.method === "PATCH" && c.url === connection)?.body).toEqual({ enabled: true, status: "active" });
  });

  it("says who can use it, and refuses an agent under review in the server's own sentence", async () => {
    const refusal = "An agent under review cannot be given a tool that writes: Notion (team) can change things outside this organization.";
    mockFetch(routes([{ method: "POST", path: `${connection}/grants`, status: 403, body: apiError("low_trust_write_tool", refusal) }]));
    open();
    expect(await screen.findByText("Everyone in the organization")).toBeInTheDocument();
    await selectOption("Give an agent access", "Wren Ito");
    expect(await screen.findByText(refusal)).toBeInTheDocument();
  });
});

describe("ConnectionDetail scope", () => {
  /** The scope sits on the connection page. A connection of one tool shows the checkbox with no tool name above it. */
  it("says who can use the connection's tool", async () => {
    mockFetch(routes());
    open();
    const row = await screen.findByTestId("tool-scope-Notion");
    expect(within(row).getByRole("checkbox", { name: "Available to every agent in the organization" })).toBeChecked();
    expect(within(row).queryByText("Notion")).toBeNull();
  });
});
