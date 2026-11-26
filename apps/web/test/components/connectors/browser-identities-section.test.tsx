import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { BrowserIdentity } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { BrowserSettingsSection } from "../../../src/components/connectors/browser-settings-section";

const co = company();
const base = api(`/companies/${ids.company}/tool-connections/${ids.connection}`);
const identityId = "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a91";
const identity = (over: Partial<BrowserIdentity> = {}): BrowserIdentity => ({
  id: identityId,
  connectionId: ids.connection,
  name: "YouTube channel",
  origins: ["https://www.youtube.com"],
  checkUrl: "https://www.youtube.com/",
  device: { userAgent: "Mozilla/5.0 Chrome/155", width: 1280, height: 800, timezone: "America/New_York", locale: "en-US" },
  hasProxy: false,
  hasState: true,
  status: "signed_in",
  statusDetail: "The page shows an account",
  lastCheckedAt: "2026-10-22T12:00:00.000Z",
  lastSavedAt: "2026-10-22T12:00:00.000Z",
  lastUsedAt: null,
  createdAt: "2026-10-22T11:00:00.000Z",
  updatedAt: "2026-10-22T12:00:00.000Z",
  ...over,
});
const open = () => renderWithProviders(<BrowserSettingsSection companyId={ids.company} connectionId={ids.connection} provider="self_hosted" />, { company: co });

describe("saved logins on a browser this instance runs", () => {
  it("lists each login with whether it holds, lets the allow-list be set, and saves it", async () => {
    const calls = mockFetch([
      { path: `${base}/browser-settings`, body: { allowedProfileIds: [], maxCostUsd: null } },
      { path: `${base}/browser-identities`, body: { items: [identity(), identity({ id: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a92", name: "LinkedIn page", status: "needs_sign_in", statusDetail: "Landed on a sign-in page: www.linkedin.com", hasProxy: true, hasState: false })] } },
      { method: "PUT", path: `${base}/browser-settings`, status: 200, body: { allowedProfileIds: [identityId], maxCostUsd: null } },
    ]);
    open();
    const row = await screen.findByTestId(`identity-${identityId}`);
    expect(within(row).getByText("Signed in")).toBeInTheDocument();
    const linkedin = screen.getByTestId("identity-0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a92");
    expect(within(linkedin).getByText("Needs sign-in")).toBeInTheDocument();
    expect(within(linkedin).getByText("Own egress")).toBeInTheDocument();
    expect(within(linkedin).getByRole("button", { name: "Check" })).toBeDisabled(); // nothing saved to check yet
    expect(screen.queryByLabelText("Most one run may cost (USD)")).not.toBeInTheDocument();
    await userEvent.click(within(row).getByRole("checkbox", { name: "YouTube channel" }));
    await userEvent.click(screen.getByRole("button", { name: "Save browser settings" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ allowedProfileIds: [identityId], maxCostUsd: null, view: "page" }));
  });

  it("names a new login with its site and proxy, and sends the person to sign in on the sign-in task's Browser tab", async () => {
    const calls = mockFetch([
      { path: `${base}/browser-settings`, body: { allowedProfileIds: [], maxCostUsd: null } },
      { path: `${base}/browser-identities`, body: { items: [identity({ status: "needs_sign_in", hasState: false })] } },
      { method: "POST", path: `${base}/browser-identities`, status: 201, body: identity({ id: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a93", name: "X account", origins: ["https://x.com"], status: "needs_sign_in", hasProxy: true }) },
      { method: "POST", path: `${base}/browser-identities/${identityId}/sign-in`, status: 200, body: { taskId: ids.task1, taskIdentifier: "ACME-7", browserId: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a81" } },
    ]);
    open();
    await screen.findByTestId(`identity-${identityId}`);
    await userEvent.type(screen.getByLabelText("Name"), "X account");
    await userEvent.type(screen.getByLabelText("Site"), "https://x.com");
    await userEvent.click(screen.getByRole("button", { name: "Use its own egress address (proxy)" }));
    await userEvent.type(screen.getByLabelText("Proxy"), "http://u:p@egress.example.net:8080");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/browser-identities"))?.body).toEqual({ name: "X account", origins: ["https://x.com"], proxyUrl: "http://u:p@egress.example.net:8080" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("X account added."));
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/${co.slug}/tasks/ACME-7?tab=browser`));
  });
});
