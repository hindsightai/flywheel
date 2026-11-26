import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CompanyPluginsPage } from "../../../src/components/plugins/company-plugins-page";
import { plugin, pluginKey } from "../../../src/components/plugins/test-fixtures";

const base = api(`/companies/${ids.company}`);
const routes = (items = [plugin()], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: api(`/plugins?companyId=${ids.company}`), body: { items } },
  { path: `${base}/plugins/${pluginKey}/config`, body: { values: { greeting: "Hello" }, secrets: { token: { set: true, vaultKey: "PLUGIN_HINDSIGHT_HELLO_DASHBOARD_TOKEN" } } } },
  { method: "PUT", path: `${base}/plugins/${pluginKey}/config`, status: 200, body: { values: { greeting: "Hi" }, secrets: { token: { set: true, vaultKey: "PLUGIN_HINDSIGHT_HELLO_DASHBOARD_TOKEN" } } } },
  { method: "POST", path: `${base}/plugins/${pluginKey}/config/test`, status: 200, body: { ok: true, message: "Reached it." } },
  { method: "POST", path: `${base}/plugins/${pluginKey}/enable`, status: 200, body: plugin() },
  { method: "POST", path: `${base}/plugins/${pluginKey}/disable`, status: 200, body: plugin({ enabledForCompany: false }) },
];

describe("CompanyPluginsPage", () => {
  it("lists the instance's plugins with a switch for this company and a way to the dashboard", async () => {
    mockFetch(routes());
    renderWithProviders(<CompanyPluginsPage />, { company: company() });
    const card = await screen.findByTestId(`plugin-${pluginKey}`);
    expect(within(card).getByRole("switch", { name: "Turn off Hello dashboard for this organization" })).toBeChecked();
    expect(within(card).getByRole("link", { name: "Open" })).toHaveAttribute("href", `/c/acme/plugins/${pluginKey}`);
  });

  it("turns a plugin off and on for this company", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<CompanyPluginsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("switch", { name: "Turn off Hello dashboard for this organization" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith(`/plugins/${pluginKey}/disable`))).toBe(true));
  });

  /** Rule 4 as the operator sees it: the form never has the secret, only whether one is set. */
  it("shows the company's config: plain fields with their values, a secret as Set and never its value", async () => {
    mockFetch(routes());
    renderWithProviders(<CompanyPluginsPage />, { company: company() });
    const card = await screen.findByTestId(`plugin-${pluginKey}`);
    expect(await within(card).findByLabelText("Greeting")).toHaveValue("Hello");
    expect(within(card).getByTestId("secret-token")).toHaveTextContent("Set");
    const secretBox = within(card).getByLabelText("API token");
    expect(secretBox).toHaveAttribute("type", "password");
    expect(secretBox).toHaveValue("");
    // The instance-wide field is not on the company's form.
    expect(within(card).queryByLabelText("Shout it")).not.toBeInTheDocument();
  });

  it("sends only what changed, and a typed secret as a value that then leaves the form", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<CompanyPluginsPage />, { company: company() });
    const card = await screen.findByTestId(`plugin-${pluginKey}`);
    const greeting = await within(card).findByLabelText("Greeting");
    await userEvent.clear(greeting);
    await userEvent.type(greeting, "Hi");
    await userEvent.type(within(card).getByLabelText("API token"), "hunter2");
    await userEvent.click(within(card).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    const put = calls.find((call) => call.method === "PUT")!;
    expect(put.body).toEqual({ values: { greeting: "Hi", token: "hunter2" } });
    await waitFor(() => expect(within(card).getByLabelText("API token")).toHaveValue(""));
  });

  it("clears a secret by sending null for it", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<CompanyPluginsPage />, { company: company() });
    const card = await screen.findByTestId(`plugin-${pluginKey}`);
    await userEvent.click(await within(card).findByRole("button", { name: "Clear" }));
    await userEvent.click(within(card).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect(calls.find((call) => call.method === "PUT")!.body).toEqual({ values: { token: null } });
  });

  it("asks the plugin whether the config works", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<CompanyPluginsPage />, { company: company() });
    const card = await screen.findByTestId(`plugin-${pluginKey}`);
    await userEvent.click(await within(card).findByRole("button", { name: "Test" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/config/test"))).toBe(true));
  });

  it("says when nothing is on for the instance and where that is decided", async () => {
    mockFetch(routes([plugin({ status: "disabled", enabledForCompany: false })]));
    renderWithProviders(<CompanyPluginsPage />, { company: company() });
    expect(await screen.findByText("No plugins are on for this instance.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Install and manage" })).toHaveAttribute("href", "/instance/plugins");
  });
});
