import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SlackInboxAlerts } from "@/components/auth/slack-inbox-alerts";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";

const co = company();
const path = api(`/companies/${co.id}/chat/inbox-alerts`);
const status = { enabled: false, endpointId: null, memberId: null, reconnectRequired: false, pendingLink: null,
  workspaces: [{ endpointId: ids.endpoint, workspaceId: "T1", label: "Studio", memberIds: ["U1"] }] };

it("enables personal alerts for the selected linked account, confirms delivery and disables them again", async () => {
  const calls = mockFetch([
    { path, body: status },
    { path, method: "PUT", body: { ...status, enabled: true, memberId: "U1", endpointId: ids.endpoint } },
    { path, method: "DELETE", status: 200, body: status },
  ]);
  const user = userEvent.setup();
  renderWithProviders(<SlackInboxAlerts company={co} />);
  await user.click(await screen.findByRole("switch", { name: "Send my inbox messages to Slack" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Test message sent");
  expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ endpointId: ids.endpoint, memberId: "U1" });
  await user.click(screen.getByRole("switch", { name: "Send my inbox messages to Slack" }));
  expect(await screen.findByText("Slack alerts are off.")).toBeVisible();
});

it("explains how to connect a workspace when no eligible destination exists", async () => {
  mockFetch([{ path, body: { ...status, workspaces: [] } }]);
  renderWithProviders(<SlackInboxAlerts company={co} />);
  expect(await screen.findByRole("link", { name: "Open connectors" })).toHaveAttribute("href", expect.stringContaining(`/c/${co.slug}/connectors`));
});


it("resumes an outstanding verification after reloading the account page", async () => {
  const unlinked = { ...status, pendingLink: { endpointId: ids.endpoint, memberId: "U2" }, workspaces: [{ ...status.workspaces[0], memberIds: [] }] };
  const calls = mockFetch([
    { path, body: unlinked },
    { path: path + "/verify", method: "POST", body: { ...status, enabled: true, memberId: "U2", endpointId: ids.endpoint } },
  ]);
  const user = userEvent.setup();
  renderWithProviders(<SlackInboxAlerts company={co} />);
  await user.type(await screen.findByRole("textbox", { name: "Verification code from Slack" }), "0123456789abcdef");
  await user.click(screen.getByRole("button", { name: "Verify and turn on alerts" }));
  expect(await screen.findByRole("switch")).toBeChecked();
  expect(calls.find((c) => c.method === "POST")?.body).toEqual({ code: "0123456789abcdef" });
});
