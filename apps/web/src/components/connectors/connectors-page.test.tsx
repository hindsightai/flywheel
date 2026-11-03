import { screen, waitFor, within } from "@testing-library/react";
import { connectionWorkTitle } from "@hindsight-os/shared";
import { businessFunction, functionTasksPath, solution, workProduct } from "@/components/teams/test-fixtures";
import { accessRequest, api, company, ids, toolConnection } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ConnectorsPage } from "./connectors-page";

const co = company();
const connections = (items: unknown[]): MockRoute[] => [{ path: api(`/companies/${ids.company}/tool-connections`), body: { items } }];

/** Browse reads the catalogue, the aggregators and the sweep state; this page test only cares what `q` reaches. */
const browse = (): MockRoute[] => [
  { path: /\/connectors\?/u, body: { items: [], total: 0, nextCursor: null, sourceCounts: {}, categoryCounts: {} } },
  { path: api(`/companies/${ids.company}/aggregators`), body: { items: [] } },
  { path: /\/connectors\/apps\/sync/u, body: null },
];
const open = () => renderWithProviders(<ConnectorsPage />, { company: co });

/** The functions the organization runs, the solution each came from, and the work items their slots filed. */
const requested = (items: unknown[] = []): MockRoute[] => [
  { path: api(`/companies/${ids.company}/business-functions`), body: { items: [businessFunction()] } },
  { path: api("/solutions/run-a-youtube-channel"), body: solution() },
  { path: functionTasksPath, body: { items, nextCursor: null } },
];
const composio = { provider: "composio", status: "not_connected", authKind: "api_key", supportsOAuth: false, secretKey: "COMPOSIO_API_KEY", url: "https://connect.composio.dev/mcp", userId: null, toolCount: null, messageCode: "not_connected", messageParams: {}, checkedAt: null, updatedAt: null };

describe("the Connectors page", () => {
  /** P20: the page names the connections the team asked for before it lists the aggregators. */
  it("lists the connections the team asked for first, then the aggregators", async () => {
    mockFetch([...connections([]), ...requested(), { path: api(`/companies/${ids.company}/aggregators`), body: { items: [composio] } }]);
    open();
    const asked = await screen.findByTestId("requested-connections");
    expect(within(asked).getByRole("heading", { name: "What your teams asked for" })).toBeInTheDocument();
    const row = await within(asked).findByTestId("requested-youtube");
    expect(row).toHaveTextContent("YouTube");
    expect(row).toHaveTextContent("Generated Genius AI");
    expect(row).toHaveTextContent("Upload, schedule, comments");
    expect(row).toHaveTextContent("Not connected");
    expect(within(row).getByRole("link", { name: "Connect YouTube" })).toHaveAttribute("href", "/c/acme/connectors?section=browse&q=YouTube");
    const accounts = await screen.findByRole("heading", { name: "Your accounts" });
    expect(asked.compareDocumentPosition(accounts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /** The slot made a task at install, with the sign-in request on it. The row opens that task. */
  it("links an open connection to the task that holds its sign-in request", async () => {
    const slot = solution().startingWork.connections[0]!;
    mockFetch([...connections([]), ...requested([workProduct({ identifier: "MEDA-401", title: connectionWorkTitle(slot), setupSlotKey: slot.key, deliverableTypeId: null })])]);
    open();
    const row = await screen.findByTestId("requested-youtube");
    expect(await within(row).findByRole("link", { name: "Open the task" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-401");
  });

  it("says when the person skipped a requested connection, and offers no link for it", async () => {
    const slot = solution().startingWork.connections[0]!;
    mockFetch([...connections([]), ...requested([workProduct({ title: connectionWorkTitle(slot), setupSlotKey: slot.key, deliverableTypeId: null, status: "done", completedAt: "2026-10-28T09:00:00.000Z", resolution: "Skipped." })])]);
    open();
    const row = await screen.findByTestId("requested-youtube");
    await waitFor(() => expect(row).toHaveTextContent("Skipped"));
    expect(within(row).queryByRole("link", { name: "Connect YouTube" })).toBeNull();
  });

  it("shows each connection with its health and how many tools it offers", async () => {
    mockFetch(connections([toolConnection({ name: "Notion (team)", health: "healthy", toolCount: 12 })]));
    open();
    expect(await screen.findByText("Notion (team)")).toBeInTheDocument();
    expect(screen.getByText("12 tools")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });

  it("opens the connection it names, and the Browser page for the company's browser", async () => {
    // `apps/{id}` was the old link and no such route exists, so every connection name answered 404.
    mockFetch(connections([toolConnection({ name: "Notion (team)" }), toolConnection({ id: ids.catalogEntry, name: "Hindsight Browser", config: { url: "hindsight://browser" } })]));
    open();
    expect(await screen.findByRole("link", { name: "Notion (team)" })).toHaveAttribute("href", `/c/acme/connectors/${ids.connection}`);
    expect(screen.getByRole("link", { name: "Hindsight Browser" })).toHaveAttribute("href", "/c/acme/browser");
  });

  it("one tool is one tool, not 1 tools", async () => {
    // No ICU plurals: `toolCount` and `toolCountOne` are two keys and the component picks.
    mockFetch(connections([toolConnection({ toolCount: 1 })]));
    open();
    expect(await screen.findByText("1 tool")).toBeInTheDocument();
  });

  it("a connection missing its credential says which key, and links to the Secrets page", async () => {
    mockFetch(connections([toolConnection({ health: "missing_secret", credentialKeys: ["NOTION_TOKEN"] })]));
    open();
    expect(await screen.findByText("NOTION_TOKEN is not stored yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add it" })).toHaveAttribute("href", "/c/acme/secrets");
  });

  it("the empty state says what a connection is for and sends the operator to the catalogue", async () => {
    mockFetch(connections([]));
    open();
    expect(await screen.findByText("No tools are connected yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse connectors" })).toHaveAttribute("href", "/c/acme/connectors?section=browse");
  });

  /** No screen drew an agent's access request before. The page lists the pending ones after the team's slots. */
  it("lists what the agents asked for after what the teams asked for", async () => {
    mockFetch([
      ...connections([]),
      ...requested(),
      { path: api(`/companies/${ids.company}/aggregators`), body: { items: [composio] } },
      { path: api(`/companies/${ids.company}/access-requests`), body: { items: [accessRequest({ account: "Stripe" })], browserConnectionId: null } },
    ]);
    open();
    const asked = await screen.findByTestId("access-requests");
    expect(within(asked).getByText("Stripe")).toBeInTheDocument();
    const teams = await screen.findByTestId("requested-connections");
    expect(teams.compareDocumentPosition(asked) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /** A connect task sent the person here with `?pending=`. The page opens that provider's setup on the tool. */
  it("opens the aggregator setup for a pending connect", async () => {
    const pendingId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac61";
    globalThis.__hosTestSearch = `pending=${pendingId}`;
    mockFetch([
      ...connections([]),
      { path: api(`/companies/${ids.company}/aggregators`), body: { items: [composio] } },
      { path: api(`/companies/${ids.company}/pending-connects/${pendingId}`), body: { id: pendingId, provider: "composio", identity: "googleanalytics", returnPath: "/c/acme/tasks/ACME-3", status: "not_connected" } },
    ]);
    open();
    expect(await screen.findByRole("dialog")).toHaveTextContent("Then Google Analytics connects.");
  });

  it("opens browse filtered to the account the access card asked about", async () => {
    // R47: the access card links here with the account in `q`, so browse must not open on fifteen hundred entries.
    globalThis.__hosTestSearch = "section=browse&q=YouTube Studio";
    const calls = mockFetch([...connections([]), ...browse()]);
    open();
    expect(await screen.findByRole("textbox", { name: "Search connectors" })).toHaveValue("YouTube Studio");
    await waitFor(() => expect(calls.some((call) => call.url.includes("q=YouTube+Studio"))).toBe(true));
  });

  /**
   * The header has no action. A service is connected from the catalogue, which knows its address, its auth and
   * where its key goes; the form that used to sit here predated the catalogue and asked the operator for all
   * three, and three of its four transports could not produce a connection that works.
   */
  it("offers no connect form of its own: the catalogue is how a service is connected", async () => {
    mockFetch(connections([toolConnection({})]));
    const { container } = open();
    await screen.findByText("Notion (team)");
    expect(screen.queryByRole("button", { name: /connect a tool/i })).toBeNull();
    expect(container.querySelectorAll("button.bg-primary-gradient")).toHaveLength(0);
  });
});
