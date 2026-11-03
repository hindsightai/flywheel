import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, cmo, company, connectionGrant, ids, toolCatalogEntry, toolConnection, writer } from "@/test/fixtures";
import { selectOption } from "@/test/helpers";
import { apiError, mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ConnectionDetail } from "./connection-detail";

const co = company();
const base = api(`/companies/${ids.company}`);
const connection = `${base}/tool-connections/${ids.connection}`;

const entries = () => [
  toolCatalogEntry({ id: ids.catalogEntry, name: "notion__search_pages", title: "Search pages", description: "Find pages in the workspace.", riskLevel: "read" }),
  toolCatalogEntry({ id: ids.catalogEntry2, name: "notion__create_page", title: "Create a page", description: "Add a page to the workspace.", riskLevel: "write" }),
];

/** `over` comes first so a test can answer a route the base table also answers. */
const routes = (over: MockRoute[] = []): MockRoute[] => [
  ...over,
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

  it("the operator can correct what a tool does, and the correction is what is sent", async () => {
    const calls = mockFetch(routes([{ method: "PATCH", path: `${connection}/catalog/${ids.catalogEntry}`, status: 200, body: toolCatalogEntry({ riskLevel: "destructive" }) }]));
    open();
    await screen.findByRole("table");
    await selectOption("What notion__search_pages does", "Deletes");
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH" && c.url === `${connection}/catalog/${ids.catalogEntry}`)).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ riskLevel: "destructive" });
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
    const refusal = "An agent under review cannot be given a tool that writes: Notion (team) can change things outside this company.";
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
