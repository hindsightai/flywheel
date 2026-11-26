import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PublicMcpGrant, PublicMcpSubscription } from "@hindsight-os/shared";
import { api, ids } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { AssistantConnections } from "../../../src/components/connectors/assistant-connections";

const base = api(`/companies/${ids.company}/public-mcp`);
const grantId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eaa01";
const subId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eaa02";
const grant = (over: Partial<PublicMcpGrant> = {}): PublicMcpGrant => ({ id: grantId, companyId: ids.company, userId: ids.operator, userName: "Chris", clientId: "hosmcp_client_1", clientName: "Claude Desktop", scopes: ["tasks:read"], consentShown: ["Read tasks and their comment threads"], createdAt: "2026-10-22T09:00:00.000Z", lastUsedAt: "2026-10-22T10:00:00.000Z", revokedAt: null, ...over });
const subscription = (over: Partial<PublicMcpSubscription> = {}): PublicMcpSubscription => ({ id: subId, companyId: ids.company, grantId, clientName: "Claude Desktop", userName: "Chris", taskId: ids.task1, urlOrigin: "https://hooks.assistant.test", cursorAt: "2026-10-22T09:00:00.000Z", expiresAt: "2026-10-23T09:00:00.000Z", stoppedAt: null, stopReason: null, delivered: 3, failed: 0, createdAt: "2026-10-22T09:00:00.000Z", ...over });
const routes = (grants = [grant()], subs = [subscription()], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/connections`, body: { items: grants } },
  { path: `${base}/subscriptions`, body: { items: subs } },
  { method: "DELETE", path: `${base}/connections/${grantId}`, status: 204 },
  { method: "DELETE", path: `${base}/subscriptions/${subId}`, status: 200, body: subscription({ stoppedAt: "2026-10-22T11:00:00.000Z", stopReason: "stopped by the operator" }) },
];

describe("AssistantConnections", () => {
  it("shows each assistant as the person it acts as, the sentences they agreed to, and what it is subscribed to", async () => {
    mockFetch(routes());
    renderWithProviders(<AssistantConnections companyId={ids.company} />);
    const card = await screen.findByTestId(`grant-${grantId}`);
    expect(within(card).getByText("Claude Desktop")).toBeInTheDocument();
    expect(within(card).getByText("as Chris")).toBeInTheDocument();
    expect(within(card).getByText("Read tasks and their comment threads")).toBeInTheDocument();
    const subs = await within(card).findByTestId("subscriptions");
    expect(within(subs).getByText("Told about one task at https://hooks.assistant.test")).toBeInTheDocument();
    expect(within(subs).getByText("3 delivered")).toBeInTheDocument();
  });

  it("says why a subscription stopped, and lets the operator stop one or disconnect the assistant", async () => {
    const calls = mockFetch(routes([grant()], [subscription(), subscription({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eaa03", taskId: null, stoppedAt: "2026-10-22T10:30:00.000Z", stopReason: "3 deliveries to https://hooks.assistant.test failed" })]));
    renderWithProviders(<AssistantConnections companyId={ids.company} />);
    const card = await screen.findByTestId(`grant-${grantId}`);
    expect(await within(card).findByText("Stopped: 3 deliveries to https://hooks.assistant.test failed")).toBeInTheDocument();
    expect(within(card).getAllByRole("button", { name: "Stop" })).toHaveLength(1);
    await userEvent.click(within(card).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url.endsWith(`/subscriptions/${subId}`))).toBe(true));
    await userEvent.click(within(card).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url.endsWith(`/connections/${grantId}`))).toBe(true));
  });

  it("renders nothing when no assistant is connected", async () => {
    mockFetch(routes([], []));
    const { container } = renderWithProviders(<AssistantConnections companyId={ids.company} />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
