import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CompanyBrowser } from "@hindsight-os/shared";
import { api, company, ids, toolConnection } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { BrowserPage } from "../../../src/components/browsers/browser-page";

const co = company();
const base = api(`/companies/${ids.company}`);
const sessionId = "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a82";

/** The company's own browser, which is what the page is about: a connection whose address is the local marker. */
const browserConnection = () => toolConnection({ applicationKey: "hindsight_browser", name: "Hindsight Browser", config: { url: "hindsight://browser" }, credentialKeys: [] });

const browser = (over: Partial<CompanyBrowser> = {}): CompanyBrowser => ({
  id: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a81",
  sessionId,
  taskId: ids.task1,
  agentId: null,
  connectionId: ids.connection,
  identityId: null,
  provider: "self_hosted",
  status: "running",
  runStatus: null,
  progress: null,
  result: null,
  costCents: 0,
  idleDeadline: null,
  keepOpen: false,
  expiresAt: null,
  view: "page",
  error: null,
  createdAt: "2026-10-25T09:00:00.000Z",
  updatedAt: "2026-10-25T09:00:00.000Z",
  taskIdentifier: "MARKET-2",
  taskTitle: "Browser sign-ins",
  agentName: null,
  identityName: "YouTube Studio",
  ...over,
});

const taskBrowsers = `${base}/tasks/${ids.task1}/browsers`;

const routes = (input: { connections?: unknown[]; browsers?: CompanyBrowser[] } = {}): MockRoute[] => [
  { path: `${base}/tool-connections`, body: { items: input.connections ?? [browserConnection()] } },
  { path: `${base}/browsers`, body: { items: input.browsers ?? [browser()] } },
  // The live view is the task panel's, so the page reads that task's browsers and asks for a viewer.
  { path: taskBrowsers, body: { items: input.browsers ?? [browser()] } },
  { path: new RegExp(`${taskBrowsers}/[^/]+/viewer`), body: { url: "http://localhost:4800/api/v1/stream", viewport: "fit" } },
  { method: "POST", path: new RegExp(`${taskBrowsers}/[^/]+/presence`), body: { accepted: true } },
  { path: new RegExp(`${base}/tool-connections/[^/]+/browser-identities$`), body: { items: [] } },
  { path: new RegExp(`${base}/tool-connections/[^/]+/browser-settings`), body: { allowedProfileIds: [], maxCostUsd: null, view: "page" } },
  { method: "POST", path: `${base}/browsers`, body: { taskId: ids.task1, taskIdentifier: "MARKET-2", browserId: sessionId } },
  { method: "POST", path: `${base}/connectors/hindsightbrowser/connect`, body: { identity: "hindsightbrowser", provider: "direct", toolkit: "Hindsight Browser", status: "connected", authorizationUrl: null, accounts: [], messageCode: "connected", messageParams: {} } },
];

const open = () => renderWithProviders(<BrowserPage />, { company: co });

describe("the Browser page", () => {
  it("puts the open browser on the page, not a list of dead ones", async () => {
    mockFetch(routes());
    open();
    // The live view and its controls, which is the whole point of coming here.
    expect(await screen.findByTestId("task-browser-panel")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Close browser" })).toBeInTheDocument();
    // 2026-11-24: Save login is gone. "I have signed in" at the top of a sign-in browser is the one action.
    expect(screen.queryByRole("button", { name: "Save login" })).toBeNull();
    expect(screen.queryByTestId("browser-row")).toBeNull();
  });

  it("shows the browser the person picked, not whichever is newest on the task", async () => {
    const second = { ...browser(), id: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a90", sessionId: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a91", identityName: null, taskIdentifier: "MARKET-2" };
    // Both run on the one sign-in task, so the task's own list cannot tell them apart. The tabs can.
    mockFetch(routes({ browsers: [browser(), second] }));
    open();
    const tabs = await screen.findAllByTestId("browser-tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["YouTube Studio · You", "MARKET-2 · You"]);
    expect(tabs[0]).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(tabs[1]!);
    await waitFor(() => expect(screen.getAllByTestId("browser-tab")[1]).toHaveAttribute("aria-pressed", "true"));
  });

  it("says nothing is open, and how to open one, when every browser is closed", async () => {
    mockFetch(routes({ browsers: [browser({ status: "closed" })] }));
    open();
    expect(await screen.findByText("No browser is open.")).toBeInTheDocument();
    expect(screen.queryByTestId("task-browser-panel")).toBeNull();
  });

  it("opens a browser at an address without leaving the page", async () => {
    const calls = mockFetch(routes());
    open();
    await screen.findByTestId("task-browser-panel");
    await userEvent.type(screen.getByRole("textbox", { name: "Start at this address" }), "https://studio.youtube.com");
    await userEvent.click(screen.getByRole("button", { name: "Open a browser" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${base}/browsers`)).toBe(true));
    expect(calls.find((call) => call.method === "POST" && call.url === `${base}/browsers`)!.body).toEqual({ url: "https://studio.youtube.com" });
  });

  it("opens a blank browser when no address is given", async () => {
    const calls = mockFetch(routes());
    open();
    await screen.findByTestId("task-browser-panel");
    await userEvent.click(screen.getByRole("button", { name: "Open a browser" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${base}/browsers`)).toBe(true));
    expect(calls.find((call) => call.method === "POST" && call.url === `${base}/browsers`)!.body).toEqual({});
  });

  it("keeps the settings shut, because a person comes here to use the browser", async () => {
    mockFetch(routes());
    open();
    const disclosure = await screen.findByTestId("browser-settings-disclosure");
    expect(disclosure).not.toHaveAttribute("open");
    expect(disclosure).toHaveTextContent("Browser settings");
  });

  it("offers to make the browser when the company has none, and nothing else", async () => {
    const calls = mockFetch(routes({ connections: [] }));
    open();
    expect(await screen.findByText("This organization has no browser yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open a browser" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Set up the browser" }));
    await waitFor(() => expect(calls.some((call) => call.url === `${base}/connectors/hindsightbrowser/connect`)).toBe(true));
    expect(calls.find((call) => call.url === `${base}/connectors/hindsightbrowser/connect`)!.body).toEqual({ method: "open", values: {} });
  });
});
