import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Case, CaseAsk } from "@hindsight-os/shared";
import { company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ConnectWorkItem } from "./connect-work-item";

/**
 * `specs/mocks/day-zero.html#connect`.
 *
 * The browser opens on this screen and the product watches the sign-in land. It used to send the person to a
 * different task, where the only way to say "I signed in" was a button behind a sheet.
 */
const base = `/api/v1/companies/${ids.company}`;
const caseId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eb001";
const requestId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eb002";
const taskId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eb003";
const browserId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eb004";
const identityId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eb005";

const ask: Extract<CaseAsk, { verb: "do" }> = { verb: "do", instruction: "Sign in to Google at https://accounts.google.com.", confirmLabel: "I connected it" };
const work = { id: caseId, title: "Connect Google" } as Case;

const accessRequest = (status: "pending" | "connected") => ({
  id: requestId,
  companyId: ids.company,
  account: "Google",
  purpose: "The channel lives under this login.",
  origins: ["https://accounts.google.com"],
  requestedBy: { kind: "user", id: ids.operator },
  status,
  connectionId: null,
  caseId,
  decidedBy: null,
  decidedAt: null,
  createdAt: "2026-10-29T09:00:00.000Z",
});

const at = "2026-10-29T09:00:00.000Z";
const savedIdentity = {
  id: identityId,
  connectionId: ids.company,
  name: "Google",
  origins: ["https://accounts.google.com"],
  checkUrl: "https://accounts.google.com/",
  device: { userAgent: "Mozilla/5.0", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
  hasProxy: false,
  hasState: true,
  status: "signed_in",
  statusDetail: null,
  lastCheckedAt: null,
  lastSavedAt: at,
  lastUsedAt: null,
  createdAt: at,
  updatedAt: at,
};

/** A browser the person opened: no agent behind it, running, and this instance's own. */
const liveBrowser = {
  id: browserId,
  sessionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eb006",
  taskId,
  agentId: null,
  connectionId: ids.company,
  identityId,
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
  createdAt: at,
  updatedAt: at,
};

/** The work item after a decline: closed, with the skip on record. */
const skipped: Case = {
  id: caseId,
  identifier: "ACME-C1",
  title: "Connect Google",
  description: "",
  fields: {},
  status: "resolved",
  priority: 0,
  pipelineId: null,
  pipelineKey: null,
  stageId: null,
  stageName: null,
  claimedByAgentId: null,
  claimedByAgentName: null,
  claimedAt: null,
  parentCaseId: null,
  businessFunctionId: null,
  deliverableTypeId: null,
  asks: ask,
  waitingOn: null,
  waitingSince: null,
  enteredStageAt: null,
  resolvedAt: at,
  resolution: "Skipped. We do not use Slack.",
  labels: [],
  blockers: [],
  tasks: [],
  nextStages: [],
  childCount: 0,
  createdBy: null,
  createdAt: at,
  updatedAt: at,
};

/** The page reading, which is what the screen watches. A `signedIn` of true is the sign-in landing. */
const routes = (over: { status?: "pending" | "connected"; signedIn?: boolean } = {}): MockRoute[] => [
  { path: `${base}/access-requests`, body: { items: [accessRequest(over.status ?? "pending")], browserConnectionId: null } },
  { method: "POST", path: `${base}/cases/${caseId}/answer`, status: 200, body: skipped },
  { method: "POST", path: `${base}/access-requests/${requestId}/sign-in`, status: 200, body: { taskId, taskIdentifier: "ACME-1", browserId, connectionId: ids.company, identityId } },
  { path: `${base}/tasks/${taskId}/browsers/${browserId}/page`, body: { url: "https://myaccount.google.com/", title: "Google Account", signedIn: over.signedIn ?? false, signedInDetail: over.signedIn ? "The page shows an account" : "Landed on a sign-in page: accounts.google.com" } },
  { method: "POST", path: `${base}/tasks/${taskId}/browsers/${browserId}/save-login`, status: 200, body: savedIdentity },
  { path: `${base}/tasks/${taskId}/browsers`, body: { items: [liveBrowser] } },
  { path: new RegExp(`${base}/connectors\\?`), body: { items: [], total: 0, nextCursor: null, sourceCounts: {}, categoryCounts: {} } },
];

const render = (over: Parameters<typeof routes>[0] = {}) => {
  const calls = mockFetch(routes(over));
  return { calls, ...renderWithProviders(<ConnectWorkItem work={work} ask={ask} />, { company: company() }) };
};

describe("ConnectWorkItem", () => {
  it("leads with the built-in browser and says what the sign-in does not reach", async () => {
    render();
    expect(await screen.findByRole("button", { name: "Open Google and sign in" })).toBeEnabled();
    expect(screen.getByText("What it cannot reach")).toBeInTheDocument();
    expect(screen.getByText("Signing in here does not give the team your whole account. It reaches Google and nothing else.")).toBeInTheDocument();
    expect(screen.getByText("The channel lives under this login.")).toBeInTheDocument();
  });

  /** The whole point: the browser is here, not on another task behind a sheet. */
  it("opens the browser on this screen and waits for the sign-in", async () => {
    render();
    await userEvent.click(await screen.findByRole("button", { name: "Open Google and sign in" }));
    const state = await screen.findByTestId("sign-in-state");
    expect(state).toHaveAttribute("data-state", "waiting");
    expect(state).toHaveTextContent("Sign in to Google in the browser below");
    expect(screen.getByTestId("task-browser-panel")).toBeInTheDocument();
  });

  /**
   * Two readings, not one.
   *
   * An account chooser on the way in reads the same as a session, so one reading would keep a login the person
   * has not finished making. The screen keeps it once the reading holds.
   */
  it("sees the sign-in by itself and keeps the login, with nobody pressing anything", async () => {
    const { calls } = render({ signedIn: true });
    await userEvent.click(await screen.findByRole("button", { name: "Open Google and sign in" }));
    await waitFor(() => expect(screen.getByTestId("sign-in-state")).toHaveAttribute("data-state", "kept"), { timeout: 15000 });
    const saved = calls.filter((call) => call.url.endsWith("/save-login"));
    expect(saved).toHaveLength(1);
    expect(saved[0]?.body).toEqual({ identityId });
    expect(screen.getByTestId("sign-in-state")).toHaveTextContent("Saved. This work item is done.");
  }, 20000);

  /** The person who does not use the account can still finish setup. The team carries on without it. */
  it("offers to carry on without the account, and sends the decline", async () => {
    const { calls } = render();
    await userEvent.click(await screen.findByRole("button", { name: "Carry on without it" }));
    await userEvent.type(screen.getByLabelText("Why, in one line (optional)"), "We do not use Slack.");
    await userEvent.click(screen.getByRole("button", { name: "Skip it" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/answer"))?.body).toEqual({ declined: true, note: "We do not use Slack." }));
  });

  it("offers no button when nothing on this work item is waiting to be connected", async () => {
    render({ status: "connected" });
    expect(await screen.findByText("Nothing is waiting to be connected on this work item.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open .*sign in/ })).toBeDisabled();
  });
});
