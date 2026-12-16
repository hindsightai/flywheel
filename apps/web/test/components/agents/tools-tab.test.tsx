import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { accessRequest, agentTrust, api, company, ids, me } from "@test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ToolsTab } from "../../../src/components/agents/tools-tab";

const co = company();
const agentPath = api(`/companies/${co.id}/agents/${ids.writer}`);
const inspectionPath = `${agentPath}/tool-access-inspection`;
const connectionId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac51";
const functionId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f13";
const account = { connectionId, connectionName: "Research browser", identity: "browser", name: "Team browser", on: true };
const action = { toolName: "upload_file", label: "Upload a file", permission: "ask", reason: "Set by Research", businessFunctionId: functionId, businessFunctionName: "Custom research", teamSlug: "research", source: "team" };
const group = { ...account, actions: [action] };
const agentName = "Wren Ito";
const switchName = "Use Team browser for Wren Ito";
const agentHref = `/c/acme/teams/research/agents/${ids.writer}`;
const setup = (body: unknown, extras: MockRoute[] = []) => mockFetch([
  ...extras,
  { path: inspectionPath, body },
  { path: api("/me"), body: me() },
  { path: api(`/companies/${co.id}/access-requests`), body: { items: [], browserConnectionId: null } },
  { path: `${agentPath}/trust`, body: agentTrust() },
]);
const open = () => renderWithProviders(<ToolsTab companyId={co.id} agentId={ids.writer} agentName={agentName} agentHref={agentHref} />, { company: co });

describe("agent tools", () => {
  it("shows a custom function's effective decision and links to its governing team action", async () => {
    const calls = setup({ groups: [group] });
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^Team browser/ }));
    expect(screen.getByText("Upload a file")).toBeVisible();
    expect(screen.getByText("Ask me first")).toBeVisible();
    expect(screen.getByRole("link", { name: /Set by Research/ }).getAttribute("href")).toContain(`/c/acme/teams/research/settings/tools?function=${functionId}&connection=${connectionId}&action=upload_file`);
    expect(screen.queryByText("Reads")).toBeNull();
    expect(calls.some(call => call.url.endsWith("/connectors/accounts"))).toBe(false);
  });

  it("keeps the expanded group and its switch available after narrowing access and restores the inherited decision", async () => {
    let on = true;
    setup(() => ({ groups: [{ ...group, on, actions: [on ? action : { ...action, permission: "off", source: "agent", reason: "Switched off for Wren Ito" }] }] }), [
      { method: "PUT", path: `${agentPath}/tool-switches/${connectionId}/browser`, body: (body: { on: boolean }) => ({ ...account, on: (on = body.on) }) },
    ]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^Team browser/ }));
    await userEvent.click(screen.getByRole("switch", { name: switchName }));
    expect(await screen.findByText("Switched off for Wren Ito")).toBeVisible();
    expect(screen.getByRole("switch", { name: switchName })).not.toBeChecked();
    await userEvent.click(screen.getByRole("switch", { name: switchName }));
    expect(await screen.findByText("Ask me first")).toBeVisible();
  });

  it("keeps the service selected when following its source and returning", async () => {
    setup({ groups: [group] });
    open();
    const header = await screen.findByRole("button", { name: /^Team browser/ });
    await userEvent.click(header);
    const query = new URLSearchParams(window.location.search);
    expect(query.get("connection")).toBe(connectionId);
    expect(query.get("service")).toBe("browser");
    const link = screen.getByRole("link", { name: /Set by Research/ });
    expect(new URL(link.getAttribute("href")!, window.location.origin).searchParams.get("returnTo")).toBe(`${agentHref}/tools?connection=${connectionId}&service=browser`);
    await userEvent.click(header);
    expect(new URLSearchParams(window.location.search).get("service")).toBe("browser");
    expect(header).toHaveAttribute("aria-current", "true");
  });

  it("preserves the previous decision and explains a failed switch save", async () => {
    setup({ groups: [group] }, [
      { method: "PUT", path: `${agentPath}/tool-switches/${connectionId}/browser`, status: 409, body: apiError("conflict", "Account changed. Try again.") },
    ]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^Team browser/ }));
    await userEvent.click(screen.getByRole("switch", { name: switchName }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Account changed. Try again.");
    expect(screen.getByRole("switch", { name: switchName })).toBeChecked();
    expect(screen.getByText("Ask me first")).toBeVisible();
  });

  it("distinguishes accounts on one service and names each function's decision", async () => {
    const second = { ...group, connectionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac52", connectionName: "Data browser" };
    const otherAction = { ...action, permission: "off", businessFunctionId: ids.company, businessFunctionName: "Source checks" };
    setup({ groups: [{ ...group, actions: [action, otherAction] }, second] });
    open();
    expect(await screen.findByRole("switch", { name: "Use Team browser (Data browser) for Wren Ito" })).toBeEnabled();
    await userEvent.click(screen.getAllByRole("button", { name: /^Team browser/ })[0]!);
    const rows = within(screen.getByRole("region", { name: "Team browser" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("Custom research")).toBeVisible();
    expect(within(rows[0]!).getByText("Ask me first")).toBeVisible();
    expect(within(rows[1]!).getByText("Source checks")).toBeVisible();
    expect(within(rows[1]!).getByText("Off")).toBeVisible();
  });

  it("shows the checked destination next to the permission and isolates other functions and services", async () => {
    const request = accessRequest({ businessFunctionId: functionId, target: { name: "Fieldwork records", resourceId: "fieldwork.example" },
      lastCheck: { checkedAt: "2026-12-15T11:00:00.000Z", evidence: "The account listed only archive.example.", observed: "archive.example", status: "mismatch",
        connectionId, service: "browser", accountId: "research-login" } });
    setup({ groups: [group] }, [{ path: api(`/companies/${co.id}/access-requests`), body: { browserConnectionId: null, items: [
      request, { ...request, id: ids.company, businessFunctionId: ids.writer, target: { name: "Other function", resourceId: "other.example" } },
      { ...request, id: ids.writer, lastCheck: { ...request.lastCheck, service: "storage" }, target: { name: "Other service", resourceId: "storage.example" } },
    ] } }]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^Team browser/ }));
    expect(screen.getByText("The account listed only archive.example.")).toBeVisible();
    expect(screen.getByText("Ask me first")).toBeVisible();
    expect(screen.queryByText(/Other function|Other service/)).toBeNull();
    const review = new URL(screen.getByRole("link", { name: /Fieldwork records/ }).getAttribute("href")!, window.location.origin);
    expect(review.pathname).toBe(`/c/acme/connectors/${connectionId}`);
    expect(Object.fromEntries(review.searchParams)).toMatchObject({ request: request.id, account: "research-login", service: "browser", returnTo: expect.stringContaining(agentHref) });
  });

  it("names both provider accounts governed by one switch and opens each exact account", async () => {
    const installed = (id: string, alias: string) => ({ connectionId, provider: "composio", identity: "notion", name: "Notion",
      account: { id, alias, status: "ACTIVE", isDefault: false }, checkedAt: "2026-12-15T11:00:00.000Z" });
    setup({ groups: [{ ...group, identity: "notion", name: "Notion", provider: "composio" }] }, [
      { path: api(`/companies/${co.id}/connectors/accounts`), body: { items: [installed("ca_1", "Research"), installed("ca_2", "Archive"),
        { ...installed("other", "Unrelated"), identity: "gmail" }] } },
    ]);
    open();
    const header = await screen.findByRole("button", { name: /^Notion/ });
    expect(screen.getByText("This switch applies to all Notion accounts on this connection for Wren Ito.")).toBeVisible();
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    await userEvent.click(header);
    const second = await screen.findByRole("link", { name: "Archive" });
    expect(second).toHaveAttribute("title", "ca_2");
    expect(screen.getByRole("link", { name: "Research" })).toBeVisible();
    const target = new URL(second.getAttribute("href")!, window.location.origin);
    expect(target.pathname).toBe(`/c/acme/connectors/${connectionId}`);
    expect(Object.fromEntries(target.searchParams)).toMatchObject({ service: "notion", account: "ca_2", returnTo: expect.stringContaining(agentHref) });
    expect(screen.queryByText(/Unrelated/)).toBeNull();
  });

  it("keeps effective actions visible when the viewer cannot read the provider account inventory", async () => {
    setup({ groups: [{ ...group, provider: "composio" }] }, [
      { path: api(`/companies/${co.id}/connectors/accounts`), status: 403, body: apiError("forbidden", "Account details require additional access.") },
    ]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^Team browser/ }));
    expect(await screen.findByText("Account details require additional access.")).toBeVisible();
    expect(screen.getByText("Ask me first")).toBeVisible();
  });

  it("lets a viewer inspect decisions with a read-only switch", async () => {
    setup({ groups: [group] }, [{ path: api("/me"), body: { ...me(), memberships: [{ ...me().memberships[0], role: "viewer" }] } }]);
    open();
    expect(await screen.findByRole("switch", { name: switchName })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: /^Team browser/ }));
    expect(screen.getByText("Ask me first")).toBeVisible();
  });

  it("counts the services and actions, explains a service with no actions seen, and undoes a switch change", async () => {
    let on = true;
    const unused = { ...account, identity: "apollo", name: "Apollo", provider: "composio", actions: [] };
    const calls = setup(() => ({ groups: [{ ...group, on }, unused] }), [
      { method: "PUT", path: `${agentPath}/tool-switches/${connectionId}/browser`, body: (body: { on: boolean }) => ({ ...account, on: (on = body.on) }) },
    ]);
    open();
    const summary = await screen.findByTestId("agent-tools-summary");
    expect(summary).toHaveTextContent("2 of 2 services on for Wren Ito");
    expect(summary).toHaveTextContent("1 action Wren Ito can call");
    expect(summary).toHaveTextContent("1 service with no actions seen yet");
    await userEvent.click(screen.getByRole("button", { name: /^Apollo/ }));
    expect(screen.getByText("No actions seen yet. An action shows here after an agent uses it or after someone gives it a setting.")).toBeVisible();

    await userEvent.click(screen.getByRole("switch", { name: switchName }));
    const status = screen.getByRole("status");
    expect(await within(status).findByText("Team browser is off for Wren Ito.")).toBeVisible();
    await userEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.filter(call => call.method === "PUT")).toHaveLength(2));
    expect(calls.filter(call => call.method === "PUT").map(call => (call.body as { on: boolean }).on)).toEqual([false, true]);
  });

  it("links the review restriction to the agent's trust settings", async () => {
    setup({ groups: [] }, [{ path: `${agentPath}/trust`, body: agentTrust({ preset: "low_trust_review" }) }]);
    open();
    expect(await screen.findByText("While this agent's work is being reviewed, it cannot use connected tools.")).toBeVisible();
    expect(screen.getByRole("link", { name: "View trust settings" })).toHaveAttribute("href", `${agentHref}/trust`);
  });

  it("keeps the empty state hidden while loading", async () => {
    pendingFetch();
    open();
    expect(screen.queryByText("No services available to this agent.")).toBeNull();
  });

  it("can retry an inspection read", async () => {
    setup(null, [{ path: inspectionPath, status: 500, body: apiError("internal_error", "Unavailable") }]);
    open();
    const retry = await screen.findByRole("button", { name: /try again/i });
    expect(screen.queryByText("No services available to this agent.")).toBeNull();
    setup({ groups: [] });
    await userEvent.click(retry);
    expect(await screen.findByText("No services available to this agent.")).toBeVisible();
  });
});
