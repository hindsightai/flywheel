import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AggregatorAccount, ConnectTaskView } from "@hindsightai/shared";
import { useRouter } from "@/i18n/navigation";
import { accessRequest, api, company, ids, interaction, taskDetail } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { queryKeys } from "@/lib/api/keys";
import { ConnectPanel } from "../../../src/components/tasks/connect-panel";

const base = api(`/companies/${ids.company}`);
const PENDING_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac31";
const BROWSER_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac41";
const signInRequest = accessRequest({ account: "Analytics", origins: ["https://analytics.google.com"], taskId: ids.task1 });

const analytics = { identity: "googleanalytics", name: "Google Analytics", logo: null, connected: false, ways: [{ kind: "aggregator" as const, provider: "composio" as const, held: false }, { kind: "browser" as const, signInUrl: "https://analytics.google.com" }] };
const plausible = { identity: "plausibleanalytics", name: "Plausible Analytics", logo: null, connected: false, ways: [{ kind: "browser" as const, signInUrl: "https://plausible.io/login" }] };

const view = (over: Partial<ConnectTaskView> = {}): ConnectTaskView => ({
  taskId: ids.task1,
  slotKey: "analytics",
  label: "Analytics",
  purpose: "Read the visits.",
  picked: null,
  suggested: "googleanalytics",
  tools: { kind: "web-analytics", label: "Web analytics", tools: [analytics, plausible] },
  optional: false,
  teamName: "Content team",
  connection: null,
  ...over,
});

const GOOGLE_SIGN_IN = "https://accounts.google.com/o/oauth2/auth?state=test";
const composio = (over: Partial<AggregatorAccount> = {}): AggregatorAccount => ({
  provider: "composio",
  status: "not_connected",
  authKind: "api_key",
  supportsOAuth: false,
  secretKey: "COMPOSIO_API_KEY",
  url: "https://connect.composio.dev/mcp",
  userId: null,
  toolCount: null,
  messageCode: "not_connected",
  messageParams: {},
  checkedAt: null,
  updatedAt: null,
  ...over,
});

const setupRequest = interaction({ title: "Connect web analytics", requestedByAgentId: null, payload: { prompt: "Connect it.", details: "", acceptLabel: "I connected it", rejectLabel: "Skip for now" } });

const renderPanel = (over: Partial<ConnectTaskView> = {}, extra: MockRoute[] = [], task: Parameters<typeof taskDetail>[0] = {}) => {
  const calls = mockFetch([
    ...extra,
    { path: `${base}/access-requests`, body: { items: [signInRequest], browserConnectionId: null } },
    {
      method: "POST",
      path: `${base}/access-requests/${ids.accessRequest}/sign-in`,
      status: 200,
      body: { taskId: ids.task1, taskIdentifier: "ACME-3", browserId: BROWSER_ID, connectionId: ids.connection, identityId: BROWSER_ID },
    },
    { path: `${base}/tasks/${ids.task1}/connect`, body: view(over) },
    { method: "PUT", path: `${base}/tasks/${ids.task1}/connect`, body: (body: { identity: string }) => view({ ...over, picked: body.identity, tools: { kind: "web-analytics", label: "Web analytics", tools: [plausible, analytics] } }) },
    { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: [setupRequest] } },
    { method: "POST", path: `${base}/interactions/${ids.interaction}/accept`, body: { interaction: { ...setupRequest, status: "accepted" }, delivery: null } },
    { method: "POST", path: `${base}/interactions/${ids.interaction}/reject`, body: { ...setupRequest, status: "rejected" } },
    { method: "POST", path: `${base}/pending-connects`, body: (body: Record<string, unknown>) => ({ ...body, id: PENDING_ID, status: "not_connected" }) },
  ]);
  const { client } = renderWithProviders(<ConnectPanel companyId={ids.company} slug="acme" task={taskDetail({ identifier: "ACME-3", setupSlotKey: "analytics", ...task })} />, { company: company() });
  return { calls, client };
};

describe("ConnectPanel", () => {
  beforeEach(() => jest.mocked(useRouter().push).mockClear());

  it("does not choose an arbitrary provider for a category", async () => {
    renderPanel({ suggested: null });
    const first = await screen.findByRole("radio", { name: "Google Analytics" });
    expect(first).not.toBeChecked();
    expect(screen.queryByText("Through Composio")).toBeNull();
    await userEvent.click(first);
    expect(await screen.findByText("Through Composio")).toBeVisible();
  });

  it("lists the tools of the kind, the suggested one first and open", async () => {
    renderPanel();
    expect(await screen.findByRole("radio", { name: "Google Analytics" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Plausible Analytics" })).not.toBeChecked();
    expect(screen.getByText("Through Composio")).toBeInTheDocument();
    expect(screen.getByText("Web analytics")).toBeInTheDocument();
  });

  it("stores the pick, and shows the ways of the tool picked", async () => {
    const { calls } = renderPanel();
    await userEvent.click(await screen.findByRole("radio", { name: "Plausible Analytics" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ identity: "plausibleanalytics" }));
    expect(await screen.findByText("Sign in at plausible.io")).toBeInTheDocument();
    expect(screen.queryByText("Through Composio")).toBeNull();
    // The server lists the picked tool first. The tiles keep their first order.
    expect(screen.getAllByRole("radio").slice(0, 2).map((radio) => radio.id)).toEqual(["connect-tool-googleanalytics", "connect-tool-plausibleanalytics"]);
  });

  it("picks the best way first, and offers I connected it only on the browser way, which answers the setup request", async () => {
    const { calls } = renderPanel();
    expect(within(await screen.findByTestId("way-aggregator-composio")).getByRole("radio")).toBeChecked();
    expect(screen.getByText("Best way")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "I connected it" })).toBeNull();
    await userEvent.click(within(screen.getByTestId("way-browser")).getByRole("radio"));
    await userEvent.click(await screen.findByRole("button", { name: "I connected it" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/interactions/${ids.interaction}/accept`))).toBe(true));
  });

  it("sets Composio up in a dialog on the task when it is not held, then offers the tool's own sign-in", async () => {
    const opened: string[] = [];
    const original = window.open;
    window.open = ((url: string) => {
      opened.push(url);
      return null;
    }) as typeof window.open;
    try {
      const { calls } = renderPanel({}, [
        { path: `${base}/aggregators`, body: { items: [composio()] } },
        { method: "PUT", path: `${base}/aggregators/composio`, body: composio({ status: "connected", messageCode: "connected" }) },
        {
          method: "POST",
          path: `${base}/pending-connects/${PENDING_ID}/finish`,
          body: { identity: "googleanalytics", provider: "composio", toolkit: "googleanalytics", status: "authorization_required", authorizationUrl: GOOGLE_SIGN_IN, accounts: [], messageCode: "authorization_required", messageParams: {} },
        },
      ]);
      await userEvent.click(await screen.findByRole("button", { name: "Connect Google Analytics" }));
      await waitFor(() => expect(calls.find((call) => call.url.endsWith("/pending-connects"))?.body).toEqual({ provider: "composio", identity: "googleanalytics", returnPath: "/c/acme/tasks/ACME-3" }));
      const dialog = await screen.findByRole("dialog");
      expect(useRouter().push).not.toHaveBeenCalled();
      await userEvent.type(within(dialog).getByLabelText("Composio API key"), "ak_test");
      await userEvent.click(within(dialog).getByRole("button", { name: /connect/i }));
      await waitFor(() => expect(calls.some((call) => call.url.endsWith(`/pending-connects/${PENDING_ID}/finish`))).toBe(true));
      expect(await screen.findByText("Composio is connected. Sign in to Google Analytics to finish.")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Sign in to Google Analytics" }));
      expect(opened).toEqual([GOOGLE_SIGN_IN]);
      expect(screen.getByText("Waiting for the sign-in to Google Analytics. This page updates when it is done.")).toBeInTheDocument();
    } finally {
      window.open = original;
    }
  });

  it("connects through Composio when the organization holds it, opens the sign-in in a new tab, and shows the tool connected when the person is back", async () => {
    const reads = { connected: false };
    const opened: string[] = [];
    const original = window.open;
    window.open = ((url: string) => {
      opened.push(url);
      return null;
    }) as typeof window.open;
    try {
      const calls = mockFetch([
        {
          path: `${base}/tasks/${ids.task1}/connect`,
          body: () =>
            view({
              tools: {
                kind: "web-analytics",
                label: "Web analytics",
                tools: [reads.connected ? { ...analytics, connected: true, ways: [{ kind: "connected", through: "composio", connectionId: ids.connection }] } : { ...analytics, ways: [{ kind: "aggregator", provider: "composio", held: true }] }],
              },
            }),
        },
        { path: `${base}/tool-connections/${ids.connection}/scopes`, body: { items: [] } },
        { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: [] } },
        { method: "POST", path: `${base}/connectors/googleanalytics/connect`, status: 200, body: { identity: "googleanalytics", provider: "composio", toolkit: "googleanalytics", status: "authorization_required", authorizationUrl: "https://connect.composio.dev/auth?x=1", accounts: [], messageCode: "authorization_required", messageParams: {} } },
      ]);
      renderWithProviders(<ConnectPanel companyId={ids.company} slug="acme" task={taskDetail({ identifier: "ACME-3", setupSlotKey: "analytics" })} />, { company: company() });
      await userEvent.click(await screen.findByRole("button", { name: "Connect Google Analytics" }));
      await waitFor(() => expect(opened).toEqual(["https://connect.composio.dev/auth?x=1"]));
      // The person signs in on Composio's page. The panel reads the task again until the tool is connected.
      reads.connected = true;
      expect(await screen.findByText("Google Analytics is connected", {}, { timeout: 5_000 })).toBeInTheDocument();
      expect(calls.find((call) => call.url.endsWith("/connectors/googleanalytics/connect"))?.body).toEqual({ provider: "composio" });
    } finally {
      window.open = original;
    }
  });

  it("signs in on the organization's browser: it starts the sign-in of the task's request and opens the Browser tab", async () => {
    const opened: string[] = [];
    const original = window.open;
    window.open = ((url: string) => {
      opened.push(url);
      return null;
    }) as typeof window.open;
    try {
      const { calls } = renderPanel();
      await userEvent.click(within(await screen.findByTestId("way-browser")).getByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(calls.find((call) => call.url.endsWith(`/access-requests/${ids.accessRequest}/sign-in`))?.body).toEqual({ url: "https://analytics.google.com" }));
      await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/tasks/ACME-3?tab=browser&browser=${BROWSER_ID}`));
      expect(opened).toEqual([]);
    } finally {
      window.open = original;
    }
  });

  it("raises a sign-in request when the task has none, then starts its sign-in", async () => {
    const raised = accessRequest({ id: PENDING_ID, account: "Analytics", origins: ["https://analytics.google.com"], taskId: ids.task1 });
    const { calls } = renderPanel({}, [
      { path: `${base}/access-requests`, body: { items: [], browserConnectionId: null } },
      { method: "POST", path: `${base}/tasks/${ids.task1}/connect/sign-in-request`, status: 200, body: raised },
      { method: "POST", path: `${base}/access-requests/${PENDING_ID}/sign-in`, status: 200, body: { taskId: ids.task1, taskIdentifier: "ACME-3", browserId: BROWSER_ID, connectionId: ids.connection, identityId: BROWSER_ID } },
    ]);
    await userEvent.click(within(await screen.findByTestId("way-browser")).getByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/connect/sign-in-request"))?.body).toEqual({ identity: "googleanalytics" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith(`/access-requests/${PENDING_ID}/sign-in`))?.body).toEqual({ url: "https://analytics.google.com" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/tasks/ACME-3?tab=browser&browser=${BROWSER_ID}`));
  });

  it("says the picked tool is connected, and offers the other ways to connect it", async () => {
    const connected = { ...analytics, connected: true, ways: [{ kind: "connected" as const, through: "composio" as const, connectionId: ids.connection }, { kind: "browser" as const, signInUrl: "https://analytics.google.com" }] };
    renderPanel({ tools: { kind: "web-analytics", label: "Web analytics", tools: [connected, plausible] } }, [
      { path: `${base}/tool-connections/${ids.connection}/scopes`, body: { items: [{ identity: "googleanalytics", name: "Google Analytics", scope: "organization", teamIds: [] }, { identity: "gmail", name: "Gmail", scope: "organization", teamIds: [] }] } },
      { path: `${base}/teams`, body: { items: [] } },
    ]);
    expect(await screen.findByText("Google Analytics is connected")).toBeInTheDocument();
    // Who can use it: every agent in the organization, on by default. Only the tool of this task shows.
    expect(await screen.findByRole("checkbox", { name: "Available to every agent in the organization" })).toBeChecked();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByText("Connected through Composio")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Connect it another way")).toBeInTheDocument();
    expect(within(screen.getByTestId("way-another-account")).getByText("Another Composio account")).toBeInTheDocument();
    expect(screen.getByText("The new account gets the name Content team. Only this team uses it.")).toBeInTheDocument();
    expect(screen.getByTestId("way-browser")).toBeInTheDocument();
    // One connection only: there is nothing to choose.
    expect(screen.queryByText("This team uses")).toBeNull();
  });

  const twoAccounts = { identity: "googleanalytics", provider: "composio", toolkit: "google_analytics", status: "connected", authorizationUrl: null, messageCode: "connected", messageParams: {} };
  const connectedThroughComposio = { ...analytics, connected: true, ways: [{ kind: "connected" as const, through: "composio" as const, connectionId: ids.connection }, { kind: "browser" as const, signInUrl: "https://analytics.google.com" }] };
  const statusPath = `${base}/connectors/googleanalytics/status?provider=composio`;

  it("lists each active Composio account, and saves the one the team uses", async () => {
    const accounts = [
      { id: "ca_1", alias: "Acme", status: "ACTIVE", isDefault: true },
      { id: "ca_2", alias: "Content team", status: "ACTIVE", isDefault: false },
      { id: "ca_3", alias: "Old", status: "EXPIRED", isDefault: false },
    ];
    const { calls } = renderPanel({ tools: { kind: "web-analytics", label: "Web analytics", tools: [connectedThroughComposio, plausible] }, connection: { identity: "googleanalytics", through: "composio", account: "Acme" } }, [
      ...scopeRoutes,
      { path: statusPath, body: { ...twoAccounts, accounts } },
      { method: "PUT", path: `${base}/tasks/${ids.task1}/connect/connection`, body: (body: { account: string }) => view({ tools: { kind: "web-analytics", label: "Web analytics", tools: [connectedThroughComposio, plausible] }, connection: { identity: "googleanalytics", through: "composio", account: body.account } }) },
    ]);
    expect(await screen.findByText("Account Acme")).toBeInTheDocument();
    expect(screen.getByText("Account Content team")).toBeInTheDocument();
    expect(screen.queryByText("Account Old")).toBeNull();
    const uses = screen.getByRole("radiogroup", { name: "This team uses" });
    expect(within(uses).getByRole("radio", { name: "The Composio account Acme" })).toBeChecked();
    await userEvent.click(within(uses).getByRole("radio", { name: "The Composio account Content team" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url.endsWith("/connect/connection"))?.body).toEqual({ identity: "googleanalytics", through: "composio", account: "Content team" }));
    await waitFor(() => expect(within(uses).getByRole("radio", { name: "The Composio account Content team" })).toBeChecked());
  });

  it("adds another Composio account with the team's name, and saves it as the team's account when its sign-in is done", async () => {
    const reads = { added: false };
    const opened: string[] = [];
    const original = window.open;
    window.open = ((url: string) => {
      opened.push(url);
      return null;
    }) as typeof window.open;
    try {
      const { calls } = renderPanel({ tools: { kind: "web-analytics", label: "Web analytics", tools: [connectedThroughComposio, plausible] } }, [
        ...scopeRoutes,
        { path: statusPath, body: () => ({ ...twoAccounts, accounts: [{ id: "ca_1", alias: null, status: "ACTIVE", isDefault: true }, ...(reads.added ? [{ id: "ca_9", alias: "Content team", status: "ACTIVE", isDefault: false }] : [])] }) },
        { method: "POST", path: `${base}/connectors/googleanalytics/connect`, status: 200, body: { ...twoAccounts, status: "authorization_required", authorizationUrl: "https://connect.composio.dev/link/second", accounts: [], messageCode: "authorization_required" } },
        { method: "PUT", path: `${base}/tasks/${ids.task1}/connect/connection`, body: view({ connection: { identity: "googleanalytics", through: "composio", account: "Content team" } }) },
      ]);
      expect(await screen.findByText("Account ca_1")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Add the account" }));
      await waitFor(() => expect(calls.find((call) => call.url.endsWith("/connectors/googleanalytics/connect"))?.body).toEqual({ provider: "composio", another: true, alias: "Content team" }));
      await waitFor(() => expect(opened).toEqual(["https://connect.composio.dev/link/second"]));
      expect(await screen.findByText("Waiting for the sign-in to the new Google Analytics account. This page updates when it is done.")).toBeInTheDocument();
      reads.added = true;
      await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url.endsWith("/connect/connection"))?.body).toEqual({ identity: "googleanalytics", through: "composio", account: "Content team" }), { timeout: 5_000 });
    } finally {
      window.open = original;
    }
  });

  it("starts the browser way on a closed task with no sign-in request", async () => {
    const raised = accessRequest({ id: PENDING_ID, account: "Analytics", origins: ["https://analytics.google.com"], taskId: ids.task1 });
    const { calls } = renderPanel({ tools: { kind: "web-analytics", label: "Web analytics", tools: [connectedThroughComposio, plausible] } }, [
      ...scopeRoutes,
      { path: `${base}/access-requests`, body: { items: [], browserConnectionId: null } },
      { method: "POST", path: `${base}/tasks/${ids.task1}/connect/sign-in-request`, status: 200, body: raised },
      { method: "POST", path: `${base}/access-requests/${PENDING_ID}/sign-in`, status: 200, body: { taskId: ids.task1, taskIdentifier: "ACME-3", browserId: BROWSER_ID, connectionId: ids.connection, identityId: BROWSER_ID } },
    ], { status: "done" });
    await userEvent.click(within(await screen.findByTestId("way-browser")).getByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/connect/sign-in-request"))?.body).toEqual({ identity: "googleanalytics" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/tasks/ACME-3?tab=browser&browser=${BROWSER_ID}`));
  });

  /** Part 1: an optional connect task holds nothing. The person may decline it, and the team waits 30 days. */
  const scopeRoutes: MockRoute[] = [
    { path: `${base}/tool-connections/${ids.connection}/scopes`, body: { items: [{ identity: "googleanalytics", name: "Google Analytics", scope: "organization", teamIds: [] }] } },
    { path: `${base}/teams`, body: { items: [] } },
  ];

  /** WORKPR-4: Ahrefs was connected, and the open task kept asking the person to connect a tool. */
  it("reads the request and the queue again when a connected tool closes the task on the server", async () => {
    const connected = { ...analytics, connected: true, ways: [{ kind: "connected" as const, through: "composio" as const, connectionId: ids.connection }] };
    const { client } = renderPanel({ tools: { kind: "web-analytics", label: "Web analytics", tools: [connected, plausible] } }, scopeRoutes);
    const invalidate = jest.spyOn(client, "invalidateQueries");
    await screen.findByTestId("connect-connected");
    const keys = () => invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));
    await waitFor(() => expect(keys()).toEqual(expect.arrayContaining([queryKeys.interactions(ids.company, ids.task1), queryKeys.waiting(ids.company), queryKeys.improvements(ids.company)].map((key) => JSON.stringify(key)))));
  });

  it("shows only the connected tool on a closed task, and asks for nothing", async () => {
    const connected = { ...analytics, connected: true, ways: [{ kind: "connected" as const, through: "composio" as const, connectionId: ids.connection }] };
    renderPanel({ optional: true, tools: { kind: "web-analytics", label: "Web analytics", tools: [connected, plausible] } }, scopeRoutes, { status: "done" });
    await screen.findByTestId("connect-connected");
    expect(screen.getByText("Connected tool")).toBeInTheDocument();
    expect(screen.queryByText("Pick the tool")).toBeNull();
    expect(screen.queryByText("Plausible Analytics")).toBeNull();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
  });

  it("still lists every tool on a closed task that no tool answered", async () => {
    renderPanel({}, [], { status: "done" });
    expect(await screen.findByText("Pick the tool")).toBeInTheDocument();
    expect(screen.getByText("Plausible Analytics")).toBeInTheDocument();
  });

  it("offers Not now on an optional connect task, which declines the request and says the team will not ask again", async () => {
    const { calls, client } = renderPanel({ optional: true });
    const invalidate = jest.spyOn(client, "invalidateQueries");
    await userEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url.endsWith(`/interactions/${ids.interaction}/reject`))?.body).toEqual({ reason: "" }));
    expect(await screen.findByText("The team will not ask again for 30 days.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    // The row leaves the list of ways to do better, and the task reads again.
    const prefixes = invalidate.mock.calls.map(([filters]) => (filters?.queryKey ?? []) as readonly unknown[]);
    const covers = (key: readonly unknown[]) => prefixes.some((prefix) => prefix.length > 0 && prefix.every((part, at) => key[at] === part));
    expect(covers(queryKeys.improvements(ids.company))).toBe(true);
    expect(covers(queryKeys.functionImprovements(ids.company, "any-function"))).toBe(true);
    expect(covers(queryKeys.taskByIdentifier(ids.company, "ACME-3"))).toBe(true);
  });

  it("offers no Not now on a connect task that holds the start", async () => {
    renderPanel();
    expect(await screen.findByRole("button", { name: "Connect Google Analytics" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
  });

  it("shows the error when the connect task does not load", async () => {
    renderPanel({}, [{ path: `${base}/tasks/${ids.task1}/connect`, status: 500, body: apiError("internal", "down") }]);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("makes one pending connect when the person clicks Connect two times fast", async () => {
    const { calls } = renderPanel();
    const mocked = global.fetch;
    // The pending connect does not answer, so the first click is still busy at the second click.
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST" && String(input).endsWith("/pending-connects")) {
        calls.push({ method: "POST", url: String(input), body: JSON.parse(String(init.body)) });
        return new Promise<Response>(() => {});
      }
      return mocked(input, init);
    }) as typeof fetch;
    const button = await screen.findByRole("button", { name: "Connect Google Analytics" });
    await userEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    await userEvent.click(button);
    expect(calls.filter((call) => call.url.endsWith("/pending-connects"))).toHaveLength(1);
  });
});
