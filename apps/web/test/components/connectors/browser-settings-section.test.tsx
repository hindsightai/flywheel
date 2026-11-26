import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { BrowserSettingsSection, browserProviderOf, isBrowserConnection } from "../../../src/components/connectors/browser-settings-section";

const co = company();
const base = api(`/companies/${ids.company}/tool-connections/${ids.connection}`);
const open = (provider: "browser_use_cloud" | "self_hosted" = "browser_use_cloud") => renderWithProviders(<BrowserSettingsSection companyId={ids.company} connectionId={ids.connection} provider={provider} />, { company: co });

describe("a hosted-browser connection's settings", () => {
  it("is only for a connection to the provider", () => {
    expect(isBrowserConnection({ config: { url: "https://api.browser-use.com/api/v4" } })).toBe(true);
    expect(isBrowserConnection({ config: { url: "https://mcp.example.com" } })).toBe(false);
    expect(isBrowserConnection({ config: {} })).toBe(false);
    expect(browserProviderOf({ config: { url: "hindsight://browser" } })).toBe("self_hosted");
    expect(browserProviderOf({ config: { url: "https://api.browser-use.com/api/v4" } })).toBe("browser_use_cloud");
  });

  it("for a browser this instance runs: no cost cap, and the saved logins take the profiles' place", async () => {
    mockFetch([
      { path: `${base}/browser-settings`, body: { allowedProfileIds: [], maxCostUsd: null } },
      { path: `${base}/browser-identities`, body: { items: [] } },
    ]);
    open("self_hosted");
    expect(await screen.findByText("Saved logins")).toBeInTheDocument();
    expect(await screen.findByText(/No saved logins yet/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Most one run may cost (USD)")).not.toBeInTheDocument();
    expect(screen.queryByText("Saved profiles")).not.toBeInTheDocument();
  });

  it("for a browser this instance runs: a View choice between the page and the full browser, with its hint, saved with the rest", async () => {
    const calls = mockFetch([
      { path: `${base}/browser-settings`, body: { allowedProfileIds: [], maxCostUsd: null, view: "page" } },
      { path: `${base}/browser-identities`, body: { items: [] } },
      { method: "PUT", path: `${base}/browser-settings`, status: 200, body: { allowedProfileIds: [], maxCostUsd: null, view: "full" } },
    ]);
    open("self_hosted");
    expect(await screen.findByRole("radio", { name: "Page" })).toBeChecked();
    const full = screen.getByRole("radio", { name: "Full browser" });
    expect(full).not.toBeChecked();
    expect(screen.getByText(/Full browser shows the whole window, including other tabs and dialogs; it needs the full browser image\./)).toBeInTheDocument();
    await userEvent.click(full);
    await userEvent.click(screen.getByRole("button", { name: "Save browser settings" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ allowedProfileIds: [], maxCostUsd: null, view: "full" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Browser settings saved."));
  });

  it("a hosted browser has no View choice: its live view is the provider's", async () => {
    mockFetch([
      { path: `${base}/browser-settings`, body: { allowedProfileIds: [], maxCostUsd: null } },
      { path: `${base}/browser-profiles`, body: { items: [] } },
    ]);
    open();
    await screen.findByLabelText("Most one run may cost (USD)");
    expect(screen.queryByRole("radio", { name: "Full browser" })).not.toBeInTheDocument();
  });

  it("lists the provider's profiles by name with the allowed ones checked, and saves what was changed", async () => {
    const calls = mockFetch([
      { path: `${base}/browser-settings`, body: { allowedProfileIds: ["p-work"], maxCostUsd: 2 } },
      { path: `${base}/browser-profiles`, body: { items: [{ id: "p-work", name: "Work" }, { id: "p-personal", name: null }] } },
      { method: "PUT", path: `${base}/browser-settings`, status: 200, body: { allowedProfileIds: ["p-work", "p-personal"], maxCostUsd: 5 } },
    ]);
    open();
    const work = await screen.findByRole("checkbox", { name: "Work" });
    expect(work).toBeChecked();
    const personal = screen.getByRole("checkbox", { name: "Profile p-personal" });
    expect(personal).not.toBeChecked();
    await userEvent.click(personal);
    const cost = screen.getByLabelText("Most one run may cost (USD)");
    expect(cost).toHaveValue(2);
    await userEvent.clear(cost);
    await userEvent.type(cost, "5");
    await userEvent.click(screen.getByRole("button", { name: "Save browser settings" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ allowedProfileIds: ["p-work", "p-personal"], maxCostUsd: 5, view: "page" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Browser settings saved."));
  });

  it("says when the profiles cannot be read, and still lets the cap be saved", async () => {
    const calls = mockFetch([
      { path: `${base}/browser-settings`, body: { allowedProfileIds: [], maxCostUsd: null } },
      { path: `${base}/browser-profiles`, status: 409, body: { error: { code: "conflict", message: "This connection has no key" } } },
      { method: "PUT", path: `${base}/browser-settings`, status: 200, body: { allowedProfileIds: [], maxCostUsd: null } },
    ]);
    open();
    expect(await screen.findByText(/The profiles could not be read/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save browser settings" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ allowedProfileIds: [], maxCostUsd: null, view: "page" }));
  });

  it("refuses a cap that is not above zero without sending it", async () => {
    const calls = mockFetch([
      { path: `${base}/browser-settings`, body: { allowedProfileIds: [], maxCostUsd: null } },
      { path: `${base}/browser-profiles`, body: { items: [] } },
    ]);
    open();
    const cost = await screen.findByLabelText("Most one run may cost (USD)");
    await userEvent.type(cost, "0");
    await userEvent.click(screen.getByRole("button", { name: "Save browser settings" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Enter an amount above zero/)));
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });
});
