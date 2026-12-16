import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AccessRequest } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { accessRequest, api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { AccessRequestsList } from "../../../src/components/connectors/access-requests-list";

const base = api(`/companies/${ids.company}`);
const L1 = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac71";
const request = (over: Partial<AccessRequest> = {}) => accessRequest(over);

const renderList = (items: AccessRequest[], compact = false) => {
  const calls = mockFetch([
    { path: api("/me"), body: me() },
    { path: `${base}/access-requests`, body: { items, browserConnectionId: null } },
    { method: "POST", path: `${base}/access-requests/${ids.accessRequest}/use-saved-login`, status: 200, body: { ...items[0], status: "connected" } },
    { method: "POST", path: `${base}/access-requests/${ids.accessRequest}/decide`, status: 200, body: { ...items[0], status: "declined" } },
    { method: "POST", path: `${base}/access-requests/${ids.accessRequest}/sign-in`, status: 200, body: { taskId: ids.task1, taskIdentifier: "ACME-9", browserId: ids.connection, connectionId: ids.connection, identityId: L1 } },
  ]);
  renderWithProviders(<AccessRequestsList companyId={ids.company} slug="acme" compact={compact} />, { company: company() });
  return { calls };
};

describe("AccessRequestsList", () => {
  beforeEach(() => jest.mocked(useRouter().push).mockClear());

  it("lists a pending request with the ways of the tool the agent named", async () => {
    renderList([request({ account: "Google Analytics", identity: "googleanalytics", ways: { identity: "googleanalytics", name: "Google Analytics", logo: null, connected: false, ways: [{ kind: "aggregator", provider: "composio", held: true }] } })]);
    expect(await screen.findByText("Google Analytics")).toBeInTheDocument();
    expect(screen.getByText("Through Composio")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "What your agents asked for" })).toBeInTheDocument();
  });

  it("offers custom setup for a requested service with no available catalog connection", async () => {
    renderList([request({ account: "Supplier ledger", origins: [], expectedAttemptId: L1,
      ways: { identity: "supplier-ledger", name: "Supplier ledger", logo: null, connected: false, ways: [] } })]);
    await userEvent.click(await screen.findByRole("button", { name: "Add custom connection" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("keeps answered and verifying needs visible without asking the person again", async () => {
    renderList([request({ account: "Supplier ledger", replyReceived: true, verificationBlocked: true }),
      request({ id: L1, account: "Research bank", verifying: true })], true);
    expect(await screen.findByText("Supplier ledger")).toBeInTheDocument();
    expect(screen.getByText("Research bank")).toBeInTheDocument();
    expect(screen.getByText(/could not finish its access check/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Retry access check" })).toBeNull();
    expect(screen.getByRole("heading", { name: "With the team" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Needs attention/i })).toBeNull();
    expect(screen.queryByText("Review")).toBeNull();
  });

  it("lets the owner withdraw the exact attempt while the team checks access", async () => {
    const { calls } = renderList([request({ replyReceived: true, expectedAttemptId: L1 })], true);
    await userEvent.click(await screen.findByRole("button", { name: "Say no" }));
    await waitFor(() => expect(calls.find(call => call.url.endsWith("/decide"))?.body)
      .toEqual({ status: "declined", expectedAttemptId: L1 }));
    expect(screen.queryByRole("heading", { name: /Needs attention/i })).toBeNull();
  });

  it("offers one retry in the original conversation for an exhausted check", async () => {
    const row = request({ retryRequired: true, requestThreadId: ids.task1, expectedAttemptId: L1 });
    const calls = mockFetch([
      { path: api("/me"), body: me() },
      { path: `${base}/access-requests`, body: { items: [row], browserConnectionId: null } },
      { method: "POST", path: `${base}/mailbox/conversations/${ids.task1}/reply`, body: { messageId: L1, attemptId: L1, status: "answered" } },
    ]);
    renderWithProviders(<AccessRequestsList companyId={ids.company} slug="acme" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Retry access check" }));
    await waitFor(() => expect(calls.find(call => call.url.endsWith("/reply"))?.body).toMatchObject({
      expectedAttemptId: L1, deliveryKey: expect.any(String), body: "Retry the access check.",
    }));
    expect(screen.queryByRole("button", { name: "Say no" })).toBeNull();
  });

  it("lists every tool of the kind when the agent named a kind", async () => {
    const tool = (identity: string, name: string) => ({ identity, name, logo: null, connected: false, ways: [{ kind: "aggregator" as const, provider: "composio" as const, held: true }] });
    renderList([request({ account: "web analytics", kind: "web-analytics", ways: { kind: "web-analytics", label: "Web analytics", tools: [tool("googleanalytics", "Google Analytics"), tool("plausibleanalytics", "Plausible Analytics")] } })]);
    expect(await screen.findByText("Google Analytics")).toBeInTheDocument();
    expect(screen.getByText("Plausible Analytics")).toBeInTheDocument();
  });

  it("asks once whether the same sign-in covers the new site, and adds it on yes", async () => {
    const { calls } = renderList([request({ account: "Google Calendar", sameLogin: { identityId: L1, name: "Google" } })]);
    expect(await screen.findByText("Use your Google sign-in for Google Calendar too?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/use-saved-login"))?.body).toEqual({ identityId: L1 }));
  });

  it("declines the request on no", async () => {
    const { calls } = renderList([request({ account: "Google Calendar", sameLogin: { identityId: L1, name: "Google" } })]);
    await userEvent.click(await screen.findByRole("button", { name: "No" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/decide"))?.body).toMatchObject({ status: "declined" }));
  });

  it("declines a request with ways on Say no", async () => {
    const { calls } = renderList([request({ account: "Plausible", identity: "plausibleanalytics", ways: { identity: "plausibleanalytics", name: "Plausible Analytics", logo: null, connected: false, ways: [{ kind: "browser", signInUrl: "https://plausible.io/login" }] } })]);
    await userEvent.click(await screen.findByRole("button", { name: "Say no" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/decide"))?.body).toEqual({ status: "declined" }));
  });

  it("declines a request with no tool and no kind on Say no", async () => {
    const { calls } = renderList([request({ account: "YouTube Studio", ways: null, sameLogin: null })]);
    await userEvent.click(await screen.findByRole("button", { name: "Say no" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/decide"))?.body).toEqual({ status: "declined" }));
  });

  it("draws a request with no tool, no kind and no sign-in page as a link to the catalogue", async () => {
    renderList([request({ account: "YouTube Studio", ways: null, sameLogin: null, origins: [] })]);
    const row = await screen.findByTestId(`access-request-${ids.accessRequest}`);
    expect(within(row).getByText("YouTube Studio")).toBeInTheDocument();
    expect(within(row).getByText(/The analyst reads watch hours/)).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "Connect YouTube Studio" })).toHaveAttribute("href", "/c/acme/connectors?section=browse&q=YouTube%20Studio");
  });

  /** 2026-11-18: "Connect Google" led to the catalogue, and the person found no way to open a browser and sign in. */
  it("opens the organization's browser at the sign-in page an ask names, when no tool answers it", async () => {
    const { calls } = renderList([request({ account: "Google", ways: null, sameLogin: null, origins: ["https://accounts.google.com"] })]);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in at accounts.google.com" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/sign-in"))?.body).toEqual({}));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/tasks/ACME-9?tab=browser&browser=${ids.connection}`));
  });

  it("opens the organization's browser on the sign-in page for the browser way", async () => {
    const { calls } = renderList([request({ account: "Plausible", identity: "plausibleanalytics", ways: { identity: "plausibleanalytics", name: "Plausible Analytics", logo: null, connected: false, ways: [{ kind: "browser", signInUrl: "https://plausible.io/login" }] } })]);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/sign-in"))?.body).toEqual({ url: "https://plausible.io/login" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/tasks/ACME-9?tab=browser&browser=${ids.connection}`));
  });

  /** 2026-11-30: a saved Google login signed in, and it could not reach the channel that the lead asked for. */
  it("shows what the agent saw in the browser under the reason, and keeps Sign in beside a tool that reads connected", async () => {
    const seen = "I opened studio.youtube.com with the saved login Google. The page showed the channel @other. Switch account listed no @example.";
    const ways = { identity: "youtube", name: "YouTube", logo: null, connected: true, ways: [{ kind: "connected" as const, through: "browser" as const, connectionId: ids.connection }, { kind: "browser" as const, signInUrl: "https://accounts.google.com" }] };
    const { calls } = renderList([request({ account: "YouTube channel @example", identity: "youtube", seenInBrowser: seen, ways })]);
    const row = await screen.findByTestId(`access-request-${ids.accessRequest}`);
    expect(within(row).getByText(/The analyst reads watch hours/)).toBeInTheDocument();
    expect(within(row).getByText(`What the agent saw in the browser with the saved login: ${seen}`)).toBeInTheDocument();
    await userEvent.click(within(row).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/sign-in"))?.body).toEqual({ url: "https://accounts.google.com" }));
  });

  it("shows nothing when no request is pending", async () => {
    const { calls } = renderList([request({ status: "declined" })]);
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/access-requests"))).toBe(true));
    expect(screen.queryByRole("heading", { name: "What your agents asked for" })).toBeNull();
  });
});
