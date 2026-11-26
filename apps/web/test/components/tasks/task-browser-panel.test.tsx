import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TaskBrowser } from "@hindsight-os/shared";
import { accessRequest, api, cmo, company, ids, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { useRouter } from "@/i18n/navigation";
import { TaskBrowserPanel } from "../../../src/components/tasks/task-browser-panel";

const co = company();
const base = api(`/companies/${ids.company}/tasks/${ids.task1}/browsers`);
const browserId = "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a81";
const sessionId = "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a82";

const browser = (over: Partial<TaskBrowser> = {}): TaskBrowser => ({
  id: browserId,
  sessionId,
  taskId: ids.task1,
  agentId: ids.cmo,
  connectionId: ids.connection,
  identityId: null,
  provider: "browser_use_cloud",
  status: "running",
  runStatus: "running",
  progress: "Opening the registrar's sign-in page",
  result: null,
  costCents: 12,
  idleDeadline: null,
  keepOpen: false,
  expiresAt: "2026-10-22T13:00:00.000Z",
  view: "page",
  error: null,
  createdAt: "2026-10-22T12:00:00.000Z",
  updatedAt: "2026-10-22T12:00:00.000Z",
  ...over,
});

const open = () => renderWithProviders(<TaskBrowserPanel companyId={ids.company} taskId={ids.task1} />, { company: co });

describe("the task's Browser tab", () => {
  it("says there is no browser until an agent opens one", async () => {
    mockFetch([{ path: base, body: { items: [] } }]);
    open();
    expect(await screen.findByText(/No browser on this task/)).toBeInTheDocument();
  });

  it("shows the live view in a frame, with what the run is doing and what it has cost, and pings presence", async () => {
    const calls = mockFetch([
      { path: base, body: { items: [browser()] } },
      { path: `${base}/${browserId}/viewer?viewport=fit`, body: { url: "https://live.browser-use.com/view/abc?token=viewer-secret", viewport: "fit" } },
      { method: "POST", path: `${base}/${browserId}/presence`, status: 200, body: { accepted: true } },
    ]);
    open();
    const frame = await screen.findByTitle("Live browser");
    expect(frame).toHaveAttribute("src", "https://live.browser-use.com/view/abc?token=viewer-secret");
    expect(screen.getByText("Browsing")).toBeInTheDocument();
    expect(screen.getByText("run in progress")).toBeInTheDocument();
    expect(screen.getByText("$0.12 so far")).toBeInTheDocument();
    expect(screen.getByTestId("browser-progress")).toHaveTextContent("Opening the registrar's sign-in page");
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/presence"))).toBe(true));
    expect(screen.getByRole("button", { name: "Stop this run" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep open" })).toBeInTheDocument();
  });

  it("waits for the browser it was sent to look at rather than showing an old closed one", async () => {
    // Every row on this task is closed, and the one just opened has not reached the list yet. Falling back to
    // the newest row is how "Sign in once" landed a person on a wall of dead sessions.
    const mine = "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a99";
    let items = [browser({ status: "closed", runStatus: "completed" })];
    mockFetch([
      { path: base, body: () => ({ items }) },
      { path: new RegExp(`${base}/[^/]+/viewer`), body: { url: "ws://localhost/live?ticket=t", viewport: "fit" } },
      { method: "POST", path: new RegExp(`${base}/[^/]+/presence`), status: 200, body: { accepted: true } },
      { path: new RegExp(`${base}/[^/]+/page`), body: { url: "https://example.com/", title: "Example" } },
    ]);
    renderWithProviders(<TaskBrowserPanel companyId={ids.company} taskId={ids.task1} browserId={mine} />, { company: co });
    expect(await screen.findByText("Connecting to the browser…")).toBeInTheDocument();
    expect(screen.queryByText("Closed")).toBeNull();

    // It arrives a moment later, and the panel is on it.
    items = [browser({ id: mine, sessionId: mine, status: "running" }), ...items];
    await waitFor(() => expect(screen.getByText("Browsing")).toBeInTheDocument(), { timeout: 4000 });
  });

  it("has an address bar that shows where the browser is and sends it somewhere else", async () => {
    const calls = mockFetch([
      { path: base, body: { items: [browser()] } },
      { path: `${base}/${browserId}/viewer?viewport=fit`, body: { url: "https://live.browser-use.com/view/abc?token=viewer-secret", viewport: "fit" } },
      { method: "POST", path: `${base}/${browserId}/presence`, status: 200, body: { accepted: true } },
      { path: `${base}/${browserId}/page`, body: { url: "https://studio.youtube.com/", title: "YouTube Studio" } },
      { method: "POST", path: `${base}/${browserId}/navigate`, status: 200, body: { url: "https://www.youtube.com/", title: "YouTube" } },
    ]);
    open();
    const address = await screen.findByRole("textbox", { name: "Address" });
    await waitFor(() => expect(address).toHaveValue("https://studio.youtube.com/"));
    await userEvent.clear(address);
    // A person types a host, not a URL. The scheme is added for them.
    await userEvent.type(address, "youtube.com");
    await userEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/navigate"))).toBe(true));
    expect(calls.find((c) => c.url.endsWith("/navigate"))!.body).toEqual({ url: "https://youtube.com" });
  });

  it("the controls send the action by name, and a kept-open browser says so", async () => {
    const calls = mockFetch([
      { path: base, body: { items: [browser({ status: "idle", runStatus: "completed", result: "Renewed for a year.", idleDeadline: "2026-10-22T12:10:00.000Z" })] } },
      { path: `${base}/${browserId}/viewer?viewport=fit`, body: { url: "https://live.browser-use.com/view/abc?token=viewer-secret", viewport: "fit" } },
      { method: "POST", path: `${base}/${browserId}/presence`, status: 200, body: { accepted: true } },
      { method: "POST", path: `${base}/${browserId}/control`, status: 200, body: browser({ status: "idle", keepOpen: true, idleDeadline: null }) },
    ]);
    open();
    await screen.findByTitle("Live browser");
    expect(screen.getByText(/Closes at/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop this run" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep open" }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/control"))?.body).toEqual({ action: "keep_open" }));
    await userEvent.click(screen.getByRole("button", { name: "Close browser" }));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/control")).at(-1)?.body).toEqual({ action: "end" }));
  });

  it("a closed browser on this machine says so, drops Kept open, and opens a new browser on this task with the same saved login", async () => {
    const calls = mockFetch([
      { path: base, body: { items: [browser({ provider: "self_hosted", status: "closed", runStatus: null, keepOpen: true, identityId: ids.connection })] } },
      { method: "POST", path: api(`/companies/${ids.company}/browsers`), body: { taskId: ids.task1, taskIdentifier: "ACME-9", browserId } },
    ]);
    open();
    expect(await screen.findByTestId("browser-closed")).toHaveTextContent("signed in to every site");
    expect(screen.queryByText("Kept open")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open a browser" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/tasks/ACME-9?tab=browser&browser=${browserId}`));
    expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/browsers"))?.body).toEqual({ taskId: ids.task1, identityId: ids.connection });
  });

  // 2026-11-25: the person opened the Browser tab of a task and found a closed browser and a button to press.
  it("in the task's tab, a closed browser opens again by itself with the same saved login, and no button waits", async () => {
    const calls = mockFetch([
      { path: base, body: { items: [browser({ provider: "self_hosted", status: "closed", runStatus: null, identityId: ids.connection })] } },
      { method: "POST", path: api(`/companies/${ids.company}/browsers`), body: { taskId: ids.task1, taskIdentifier: "ACME-9", browserId } },
    ]);
    renderWithProviders(<TaskBrowserPanel companyId={ids.company} taskId={ids.task1} onDone={() => undefined} />, { company: co });
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/tasks/ACME-9?tab=browser&browser=${browserId}`));
    expect(calls.filter((c) => c.method === "POST" && c.url.endsWith("/browsers")).map((c) => c.body)).toEqual([{ taskId: ids.task1, identityId: ids.connection }]);
    expect(screen.queryByRole("button", { name: "Open a browser" })).not.toBeInTheDocument();
  });

  it("a closed browser shows its result and no frame; a failed one shows the sentence", async () => {
    mockFetch([{ path: base, body: { items: [browser({ id: sessionId, status: "closed", runStatus: "completed", result: "Renewed for a year. Confirmation 4471.", progress: null })] } }]);
    open();
    expect(await screen.findByText("Renewed for a year. Confirmation 4471.")).toBeInTheDocument();
    expect(screen.queryByTitle("Live browser")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close browser" })).not.toBeInTheDocument();
  });

  it("a browser this instance runs is shown through the local view, not a frame from a provider", async () => {
    mockFetch([
      { path: base, body: { items: [browser({ provider: "self_hosted", runStatus: null, progress: null, idleDeadline: "2026-10-22T12:10:00.000Z" })] } },
      { path: `${base}/${browserId}/viewer?viewport=fit`, body: { url: `${base}/${browserId}/stream`, viewport: "fit" } },
      { method: "POST", path: `${base}/${browserId}/presence`, status: 200, body: { accepted: true } },
    ]);
    open();
    expect(await screen.findByTestId("local-browser-view")).toBeInTheDocument();
    expect(screen.queryByTitle("Live browser")).not.toBeInTheDocument();
    expect(screen.getByText(/use your own mouse and keyboard/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop this run" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep open" })).toBeInTheDocument();
    // A page view has no window to open in a tab, so the button is not offered.
    expect(screen.queryByRole("button", { name: "Open in a tab" })).not.toBeInTheDocument();
  });

  it("says when the live view is the whole window, and nothing when it is the page", async () => {
    mockFetch([
      { path: base, body: { items: [browser({ provider: "self_hosted", runStatus: null, progress: null, view: "full" })] } },
      { path: `${base}/${browserId}/viewer?viewport=fit`, body: { url: `${base}/${browserId}/stream`, viewport: "fit" } },
      { method: "POST", path: `${base}/${browserId}/presence`, status: 200, body: { accepted: true } },
    ]);
    const { unmount } = open();
    expect(await screen.findByTestId("local-browser-view")).toBeInTheDocument();
    expect(screen.getByTestId("browser-view-full")).toHaveTextContent("Full browser");
    unmount();

    mockFetch([
      { path: base, body: { items: [browser({ provider: "self_hosted", runStatus: null, progress: null, view: "page" })] } },
      { path: `${base}/${browserId}/viewer?viewport=fit`, body: { url: `${base}/${browserId}/stream`, viewport: "fit" } },
      { method: "POST", path: `${base}/${browserId}/presence`, status: 200, body: { accepted: true } },
    ]);
    open();
    expect(await screen.findByTestId("local-browser-view")).toBeInTheDocument();
    expect(screen.queryByTestId("browser-view-full")).not.toBeInTheDocument();
  });

  it("when the view cannot be opened it offers to reconnect rather than showing a blank frame", async () => {
    mockFetch([
      { path: base, body: { items: [browser()] } },
      { path: `${base}/${browserId}/viewer?viewport=fit`, status: 409, body: { error: { code: "conflict", message: "This browser is not open any more" } } },
      { method: "POST", path: `${base}/${browserId}/presence`, status: 200, body: { accepted: true } },
    ]);
    open();
    expect(await screen.findByRole("button", { name: "Reconnect" })).toBeInTheDocument();
    expect(screen.queryByTitle("Live browser")).not.toBeInTheDocument();
  });
});

describe("signing in from the Browser tab", () => {
  const identityId = "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a92";
  const identities = api(`/companies/${ids.company}/tool-connections/${ids.connection}/browser-identities`);
  const login = (status: "needs_sign_in" | "signed_in") => ({ id: identityId, connectionId: ids.connection, name: "YouTube", origins: ["https://studio.youtube.com"], checkUrl: "https://studio.youtube.com/", device: { userAgent: "x", width: 1280, height: 800, timezone: "UTC", locale: "en-US" }, hasProxy: false, hasState: true, status, statusDetail: null, lastCheckedAt: null, lastSavedAt: null, lastUsedAt: null, createdAt: "2026-10-22T12:00:00.000Z", updatedAt: "2026-10-22T12:00:00.000Z" });
  const routes = (input: { status?: "needs_sign_in" | "signed_in"; agentId?: string | null; signedIn?: unknown } = {}): MockRoute[] => [
    { path: base, body: { items: [browser({ provider: "self_hosted", runStatus: null, progress: null, agentId: input.agentId ?? null, identityId })] } },
    { path: `${base}/${browserId}/viewer?viewport=fit`, body: { url: `${base}/${browserId}/stream`, viewport: "fit" } },
    { method: "POST", path: `${base}/${browserId}/presence`, status: 200, body: { accepted: true } },
    { path: `${base}/${browserId}/page`, body: { url: "https://www.youtube.com/", title: "YouTube", signedIn: false, signedInDetail: "" } },
    { path: identities, body: { items: [login(input.status ?? "needs_sign_in")] } },
    { path: api(`/companies/${ids.company}/access-requests`), body: { items: [accessRequest({ account: "YouTube", origins: ["https://studio.youtube.com"] })], browserConnectionId: ids.connection } },
    { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo(), writer({ name: "Publisher" })] } },
    ...(input.signedIn ? [{ method: "POST" as const, path: `${base}/${browserId}/signed-in`, status: 200, body: input.signedIn }] : []),
  ];

  /**
   * 2026-11-24: the person signed in and could not tell what to do. Save login sat at the bottom, off the screen,
   * and it did not close the browser. Now the top of the panel says what blocks the agent, with one button.
   */
  it("says at the top what blocks the agent, with one button, and no Save login", async () => {
    mockFetch(routes());
    open();
    expect(await screen.findByText("Sign in to YouTube in this browser to unblock Publisher.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "I have signed in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save login" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Keep open" })).toBeNull();
    // The banner comes before everything else in the panel.
    expect(screen.getByTestId("task-browser-panel").firstElementChild).toBe(screen.getByTestId("sign-in-status"));
  });

  it("never says done by itself: a login marked signed in still asks the person to press the button", async () => {
    mockFetch(routes({ status: "signed_in" }));
    open();
    expect(await screen.findByRole("button", { name: "I have signed in" })).toBeInTheDocument();
    expect(screen.queryByText(/You are done/)).toBeNull();
  });

  it("says plainly what the page shows when the sign-in did not hold, and keeps the browser open", async () => {
    const onDone = jest.fn();
    const calls = mockFetch(routes({ signedIn: { signedIn: false, reason: "sign_in_shown", closed: false } }));
    renderWithProviders(<TaskBrowserPanel companyId={ids.company} taskId={ids.task1} onDone={onDone} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "I have signed in" }));
    expect(await screen.findByText("This page still shows a Sign in button. Sign in, then press I have signed in again.")).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith("/signed-in"))).toHaveLength(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  // 2026-11-25: the server keeps the browser open after a sign-in. The panel waited for a close and did nothing.
  it("closes the panel when the page shows the account, with the browser left open for the agents", async () => {
    const onDone = jest.fn();
    mockFetch(routes({ signedIn: { signedIn: true, reason: "signed_in", closed: false } }));
    renderWithProviders(<TaskBrowserPanel companyId={ids.company} taskId={ids.task1} onDone={onDone} />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "I have signed in" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it("on the Browser page, which has nothing to close, says the sign-in is done", async () => {
    mockFetch(routes({ signedIn: { signedIn: true, reason: "signed_in", closed: false } }));
    open();
    await userEvent.click(await screen.findByRole("button", { name: "I have signed in" }));
    expect(await screen.findByText("You are signed in to YouTube. The agents use this sign-in now.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "I have signed in" })).toBeNull();
  });

  it("an agent's browser with a login that holds shows no banner", async () => {
    mockFetch(routes({ status: "signed_in", agentId: ids.cmo }));
    open();
    await screen.findByTestId("local-browser-view");
    expect(screen.queryByTestId("sign-in-status")).toBeNull();
  });

  it("an agent's browser with a login that needs a sign-in names that agent", async () => {
    mockFetch(routes({ agentId: ids.cmo }));
    open();
    expect(await screen.findByText("Sign in to YouTube in this browser to unblock Casey Morgan.")).toBeInTheDocument();
  });
});
