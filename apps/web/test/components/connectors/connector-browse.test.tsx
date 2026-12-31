import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CONNECTOR_APPS_MESSAGE_CODES, type ConnectorAppSyncState, type ConnectorListItem } from "@hindsightai/shared";
import messages from "@/messages/en.json";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ConnectorBrowse } from "../../../src/components/connectors/connector-browse";

const co = company();

const item = (over: Partial<ConnectorListItem> = {}): ConnectorListItem => ({
  identity: "github",
  slug: "github",
  name: "GitHub",
  description: "",
  categories: [],
  sources: ["composio"],
  toolkits: { composio: "github" },
  branding: { logo: null, darkLogo: null, remoteLogo: null },
  methods: [],
  docsUrl: null,
  signInUrl: null,
  featured: false,
  connected: false,
  ...over,
});

const syncState = (over: Partial<ConnectorAppSyncState> = {}): ConnectorAppSyncState => ({
  provider: "composio",
  availability: "available",
  messageCode: null,
  status: "ready",
  checked: 1567,
  total: 1567,
  failed: 0,
  lastCompletedAt: "2026-10-21T10:00:00.000Z",
  stale: false,
  connectedCount: 3,
  ...over,
});

/** RegExps, because the catalogue and the sweep state both carry query strings the component composes. */
const routes = (input: { items?: ConnectorListItem[]; sync?: ConnectorAppSyncState | null; composio?: boolean } = {}): MockRoute[] => {
  const items = input.items ?? [item()];
  return [
    { path: api("/me"), body: me() },
    { path: /\/connectors\?/u, body: { items, total: items.length, nextCursor: null, sourceCounts: {}, categoryCounts: {} } },
    {
      path: api(`/companies/${ids.company}/aggregators`),
      body: { items: input.composio === false ? [] : [{ provider: "composio", status: "connected", authKind: "api_key", supportsOAuth: false, secretKey: "COMPOSIO_API_KEY", url: "https://connect.composio.dev/mcp", userId: null, toolCount: 11, messageCode: "connected", messageParams: {}, checkedAt: "2026-10-21T10:00:00.000Z", updatedAt: "2026-10-21T10:00:00.000Z" }] },
    },
    ...(input.sync === null ? [] : [{ path: /\/connectors\/apps\/sync/u, body: input.sync ?? syncState() }]),
    ...(input.sync === null ? [] : [{ method: "POST" as const, path: /\/connectors\/apps\/sync$/u, body: input.sync ?? syncState() }]),
  ];
};

const open = (input: Parameters<typeof routes>[0] = {}) => {
  const calls = mockFetch(routes(input));
  return { ...renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co }), calls };
};

describe("browsing the catalogue", () => {
  /**
   * The exact-equality catalogue. A reason the server can report with no sentence beside it renders as a raw
   * identifier — `arcade_needs_project_key` where an explanation should be — and nothing else in the build
   * catches it, because the server and the message file are compiled separately.
   */
  it("every reason a sweep cannot run has a sentence", () => {
    expect(Object.keys(messages.connectors.apps.unavailable).sort()).toEqual([...CONNECTOR_APPS_MESSAGE_CODES].sort());
  });

  /**
   * The bug all of this exists for, seen from the page: a service authorized inside Composio reads as connected
   * and offers no Connect button, rather than looking untouched.
   */
  it("shows a service the sweep found as connected, with no Connect button", async () => {
    open({ items: [item({ connected: true })] });
    expect(await screen.findByText("GitHub")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
  });

  it("offers Connect for a service that is not connected", async () => {
    open({ items: [item({ connected: false })] });
    expect(await screen.findByRole("button", { name: "Connect" })).toBeInTheDocument();
  });

  /** A sweep in flight says how far it has got, because forty seconds of nothing reads as a broken page. */
  it("says how much of the catalogue has been checked while a sweep runs", async () => {
    open({ sync: syncState({ status: "syncing", checked: 320, total: 1567 }) });
    expect(await screen.findByText("Checking which services you have already connected — 320 of 1567.")).toBeInTheDocument();
  });

  it("says how many services are already connected once a sweep has finished", async () => {
    open({ sync: syncState({ connectedCount: 3 }) });
    expect(await screen.findByText("3 services already connected in your Composio account.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  /** A provider's own gaps are a count, not a list of fourteen hundred toolkit names. */
  it("reports services it could not check as a count", async () => {
    open({ sync: syncState({ status: "error", failed: 4 }) });
    expect(await screen.findByText("4 services could not be checked.")).toBeInTheDocument();
  });

  /**
   * The step this removes. Nothing on the page can say "Connected" until a sweep has run once, so a page that
   * waited to be asked would open empty and stay empty — and an operator has no way to know that the button is
   * the thing standing between them and their own connected services.
   */
  it("starts the first sweep itself when what it knows is stale", async () => {
    const { calls } = open({ sync: syncState({ stale: true, status: "never", lastCompletedAt: null, connectedCount: 0 }) });
    await waitFor(() => expect(calls.filter((call) => call.method === "POST" && call.url.endsWith("/connectors/apps/sync"))).toHaveLength(1));
  });

  /** And does not, when it already has a current answer: that would re-ask Composio about 1,567 services per visit. */
  it("does not sweep again on a page whose answer is current", async () => {
    const { calls } = open({ sync: syncState({ stale: false }) });
    expect(await screen.findByText("GitHub")).toBeInTheDocument();
    expect(calls.filter((call) => call.method === "POST" && call.url.endsWith("/connectors/apps/sync"))).toHaveLength(0);
  });

  it("asks again when the operator presses Check again", async () => {
    const { calls } = open({ sync: syncState({ stale: false }) });
    await userEvent.click(await screen.findByRole("button", { name: "Check again" }));
    await waitFor(() => expect(calls.filter((call) => call.method === "POST" && call.url.endsWith("/connectors/apps/sync"))).toHaveLength(1));
  });

  /**
   * Arcade's accounts are on a REST API needing a project key an OAuth sign-in never issues. Saying so is the
   * honest answer; the alternative would be a sweep that starts a hundred real sign-ins to find out.
   */
  it("explains why Arcade cannot be swept rather than showing nothing", async () => {
    open({ sync: syncState({ provider: "composio", availability: "setup_required", messageCode: "arcade_needs_project_key" }) });
    expect(await screen.findByText("Arcade needs a project API key before it can list the services you have connected. Your agents can still use it.")).toBeInTheDocument();
  });

  /** No aggregator account at all: there is nothing to sweep and nothing to say about sweeping it. */
  it("says nothing about sweeping when no aggregator account exists", async () => {
    open({ composio: false, sync: null });
    expect(await screen.findByText("GitHub")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();
  });
});

describe("connecting directly", () => {
  const direct = (methods: ConnectorListItem["methods"], over: Partial<ConnectorListItem> = {}) => item({ identity: "linear", slug: "linear", name: "Linear", sources: ["builtin"], toolkits: {}, methods, ...over });
  const apiKey = { key: "api_key", label: "Paste a Linear key", auth: "api_key" as const, transport: "mcp_http" as const, riskTier: "S2" as const, serverUrl: "https://mcp.linear.app/mcp", fields: [{ key: "apiKey", label: "Linear API key", type: "password" as const, required: true, secret: true }] };
  const signIn = { key: "sign_in", label: "Sign in to Linear", auth: "oauth" as const, transport: "mcp_http" as const, riskTier: "S2" as const, serverUrl: "https://mcp.linear.app/mcp", fields: [] };
  const result = (status: "connected" | "authorization_required", authorizationUrl: string | null = null) => ({ identity: "linear", provider: "direct", toolkit: "Linear", status, authorizationUrl, accounts: [], messageCode: status, messageParams: { service: "Linear" } });

  it("retries a failed account check in the same form using the entered key", async () => {
    const service = direct([{ ...apiKey, label: "Paste an ElevenLabs key", fields: [{ ...apiKey.fields[0]!, label: "ElevenLabs key" }] }],
      { identity: "elevenlabs", slug: "elevenlabs", name: "ElevenLabs" });
    const path = api(`/companies/${ids.company}/connectors/elevenlabs/connect`);
    const calls = mockFetch([...routes({ items: [service] }),
      { method: "POST", path, body: { ...result("connected"), status: "not_connected", messageCode: "check_unavailable" } }]);
    renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await userEvent.type(await screen.findByLabelText("ElevenLabs key"), "fixture");
    const dialog = within(screen.getByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Connect" }));
    await userEvent.click(await dialog.findByRole("button", { name: "Retry account check" }));
    expect(calls.filter(c => c.method === "POST" && c.url.endsWith("/elevenlabs/connect")).map(c => c.body))
      .toEqual(Array(2).fill({ method: "api_key", values: { apiKey: "fixture" } }));
  });

  it("lets an operator confirm a restricted saved key without pasting a value", async () => {
    const service = direct([{ ...apiKey, transport: "rest_api", serverUrl: "https://api.elevenlabs.io/v1" }],
      { identity: "elevenlabs", slug: "elevenlabs", name: "ElevenLabs" });
    const now = new Date().toISOString();
    const path = api(`/companies/${ids.company}/connectors/elevenlabs/connect`);
    const calls = mockFetch([
      ...routes({ items: [service], composio: false }),
      { path: api(`/companies/${ids.company}/secrets`), body: { items: [{ key: "ELEVENLABS_API_KEY", name: "Earlier key",
        description: "", scope: "company", provider: "local", latestVersion: 1, fingerprint: "12345678", bindingCount: 0,
        lastRotatedAt: null, lastUsedAt: null, createdAt: now, updatedAt: now }] } },
      { method: "POST", path, body: { ...result("connected"), status: "confirmation_required", messageCode: "confirm_restricted" } },
    ]);
    renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await userEvent.click(await screen.findByRole("checkbox", { name: /Use saved key/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Connect" }));
    await userEvent.click(await screen.findByRole("button", { name: "Use restricted key" }));
    const submitted = calls.filter(call => call.method === "POST" && call.url.endsWith("/elevenlabs/connect")).map(call => call.body);
    expect(submitted).toEqual([
      { method: "api_key", savedSecretKey: "ELEVENLABS_API_KEY", values: {} },
      { method: "api_key", savedSecretKey: "ELEVENLABS_API_KEY", values: {}, confirmRestricted: true },
    ]);
  });

  const googleService = (identity: string, name: string) => direct([{ ...signIn, oauthClient: "google", serverUrl: "https://example.com/mcp" }], { identity, slug: identity, name });
  const registrationPath = api(`/companies/${ids.company}/connectors/oauth-clients/google`);
  const redirectUri = "https://organization.example.com/oauth/google/callback";

  it("saves one Google client for the organization before offering Gmail sign-in", async () => {
    const calls = mockFetch([
      ...routes({ items: [googleService("gmail", "Gmail")], composio: false }),
      { path: registrationPath, body: { configured: false, redirectUri } },
      { method: "PUT", path: registrationPath, body: { configured: true, redirectUri } },
    ]);
    renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    const uri = await screen.findByLabelText("Authorized redirect URI");
    expect(uri).toHaveValue(redirectUri);
    expect(uri).toHaveAttribute("readonly");
    expect(screen.getByRole("link", { name: "Google setup guide" })).toHaveAttribute("href", "https://developers.google.com/workspace/guides/configure-mcp-servers");
    const id = screen.getByLabelText("Client ID");
    const secret = screen.getByLabelText("Client secret");
    expect(id).toHaveAttribute("type", "text");
    expect(secret).toHaveAttribute("type", "password");
    await userEvent.type(id, "company-app");
    await userEvent.type(secret, "private-registration");
    await userEvent.click(screen.getByRole("button", { name: "Save Google app" }));
    expect(await screen.findByRole("button", { name: "Sign in with Google" })).toBeEnabled();
    expect(screen.queryByLabelText("Client secret")).not.toBeInTheDocument();
    expect(calls.find(call => call.method === "PUT")?.body).toEqual({ clientId: "company-app", clientSecret: "private-registration" });
    expect(calls.some(call => call.url.endsWith("/gmail/connect"))).toBe(false);
  });

  it("can discard or replace a saved Google client without exposing its previous secret", async () => {
    const calls = mockFetch([
      ...routes({ items: [googleService("gmail", "Gmail")], composio: false }),
      { path: registrationPath, body: { configured: true, redirectUri } },
      { method: "PUT", path: registrationPath, body: { configured: true, redirectUri } },
    ]);
    renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    const edit = () => screen.findByRole("button", { name: "Edit Google app" });
    await userEvent.click(await edit());
    expect(screen.getByLabelText("Authorized redirect URI")).toHaveValue(redirectUri);
    await userEvent.type(screen.getByLabelText("Client secret"), "discarded");
    await userEvent.click(screen.getByRole("button", { name: "Cancel editing" }));
    expect(calls.some(call => call.method === "PUT")).toBe(false);
    await userEvent.click(await edit());
    expect(screen.getByLabelText("Client secret")).toHaveValue("");
    await userEvent.type(screen.getByLabelText("Client ID"), "replacement");
    await userEvent.type(screen.getByLabelText("Client secret"), "new-secret");
    await userEvent.click(screen.getByRole("button", { name: "Save Google app" }));
    expect(await screen.findByRole("button", { name: "Sign in with Google" })).toBeEnabled();
    expect(calls.find(call => call.method === "PUT")?.body).toEqual({ clientId: "replacement", clientSecret: "new-secret" });
  });

  it("uses the existing Google app to connect Calendar without asking for client credentials", async () => {
    const calls = mockFetch([
      ...routes({ items: [googleService("googlecalendar", "Google Calendar")], composio: false }),
      { path: registrationPath, body: { configured: true, redirectUri } },
      { method: "POST", path: /\/connectors\/googlecalendar\/connect$/u, body: { ...result("connected"), identity: "googlecalendar", toolkit: "Google Calendar" } },
    ]);
    renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await userEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
    await waitFor(() => expect(calls.find(call => call.url.endsWith("/googlecalendar/connect"))?.body).toEqual({ method: "sign_in", values: {} }));
    expect(calls.some(call => call.method === "PUT")).toBe(false);
    expect(screen.queryByLabelText("Client secret")).not.toBeInTheDocument();
  });

  it("keeps the selected route on a service offered directly and by both providers", async () => {
    const service = direct([apiKey], { sources: ["builtin", "composio", "arcade"] });
    const calls = mockFetch([
      ...routes({ items: [service] }),
      { method: "POST", path: /\/connectors\/linear\/connect$/u, body: result("connected") },
    ]);
    renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Built in" }));
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    expect(await screen.findByLabelText("Linear API key")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    for (const provider of ["Arcade", "Composio"]) {
      await userEvent.click(screen.getByRole("button", { name: provider }));
      await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
      await waitFor(() => expect(calls.filter((call) => call.url.endsWith("/linear/connect")).at(-1)?.body).toEqual({ provider: provider.toLowerCase() }));
    }
  });

  /** The dialog of one tool lists every way to connect it, from the same function the setup page reads. */
  it("lists the other ways to connect the tool in its dialog", async () => {
    const analytics = direct([apiKey], { identity: "googleanalytics", slug: "googleanalytics", name: "Google Analytics" });
    mockFetch([
      ...routes({ items: [analytics], composio: false }),
      { path: /\/connectors\/googleanalytics\/ways$/u, body: { identity: "googleanalytics", name: "Google Analytics", logo: null, connected: false, ways: [{ kind: "aggregator", provider: "composio", held: false }, { kind: "direct", methodKey: "api_key", label: "Paste a key", auth: "api_key" }] } },
    ]);
    renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Through Composio")).toBeInTheDocument();
  });

  /** A service nobody's aggregator offers, with a method of its own, is still connectable — that was the gap. */
  it("offers Connect on a service reached only by its own method, and sends the key as a value, never to the page", async () => {
    const calls = mockFetch([...routes({ items: [direct([apiKey])], composio: false }), { method: "POST", path: /\/connectors\/linear\/connect$/u, status: 200, body: result("connected") }]);
    renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    expect(await screen.findByRole("heading", { name: "Connect Linear" })).toBeInTheDocument();
    expect(screen.getByText("Connects to https://mcp.linear.app/mcp")).toBeInTheDocument();
    const box = screen.getByLabelText("Linear API key");
    expect(box).toHaveAttribute("type", "password");
    await userEvent.type(box, "lin_api_xyz");
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/connectors/linear/connect"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/connectors/linear/connect"))!.body).toEqual({ method: "api_key", values: { apiKey: "lin_api_xyz" } });
  });

  it("lets the operator pick between a sign-in and a key, and opens the browser for the sign-in", async () => {
    const opened: string[] = [];
    const original = window.open;
    window.open = ((url: string) => {
      opened.push(url);
      return null;
    }) as typeof window.open;
    try {
      const calls = mockFetch([...routes({ items: [direct([signIn, apiKey])], composio: false }), { method: "POST", path: /\/connectors\/linear\/connect$/u, status: 200, body: result("authorization_required", "https://login.linear.app/authorize?state=abc") }, { path: /\/connectors\/linear\/status\?provider=direct/u, body: result("authorization_required") }]);
      renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
      await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
      expect(screen.getByRole("radio", { name: "Sign in to Linear" })).toHaveAttribute("aria-checked", "true");
      expect(screen.queryByLabelText("Linear API key")).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(opened).toEqual(["https://login.linear.app/authorize?state=abc"]));
      expect(calls.find((call) => call.url.endsWith("/connectors/linear/connect"))!.body).toEqual({ method: "sign_in", values: {} });
      expect(await screen.findByRole("button", { name: "Waiting…" })).toBeDisabled();
      expect(screen.getByRole("link", { name: "Open sign-in page" })).toHaveAttribute("href", opened[0]);
      await userEvent.click(screen.getByRole("button", { name: "Restart sign-in" }));
      await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(opened).toHaveLength(2));
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("link", { name: "Open sign-in page" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
    } finally {
      window.open = original;
    }
  });

  it("asks for the address where the method has none", async () => {
    const open = { key: "open", label: "Connect Shopify", auth: "none" as const, transport: "mcp_http" as const, riskTier: "S2" as const, serverUrl: null, serverUrlPlaceholder: "https://your-store.myshopify.com/api/mcp", fields: [] };
    const calls = mockFetch([...routes({ items: [direct([open], { identity: "shopify", slug: "shopify", name: "Shopify" })], composio: false }), { method: "POST", path: /\/connectors\/shopify\/connect$/u, status: 200, body: { ...result("connected"), identity: "shopify", toolkit: "Shopify" } }]);
    renderWithProviders(<ConnectorBrowse companyId={ids.company} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    const submit = screen.getAllByRole("button", { name: "Connect" }).at(-1)!;
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Server address"), "https://acme.myshopify.com/api/mcp");
    await userEvent.click(submit);
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/connectors/shopify/connect"))!.body).toEqual({ method: "open", serverUrl: "https://acme.myshopify.com/api/mcp", values: {} }));
  });
});

it("offers another account for a connected service when the provider supports multiple logins", async () => {
  open({ items: [item({ connected: true })] });
  expect(await screen.findByRole("button", { name: "Add another account" })).toBeInTheDocument();
});
