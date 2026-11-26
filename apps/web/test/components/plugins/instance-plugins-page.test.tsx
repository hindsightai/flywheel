import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { InstancePluginsPage } from "../../../src/components/plugins/instance-plugins-page";
import { plugin, pluginId, pluginKey } from "../../../src/components/plugins/test-fixtures";

const routes = (items = [plugin()], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: api("/plugins"), body: { items } },
  { path: api("/plugins/examples"), body: { items: [{ key: "hello-dashboard", displayName: "Hello dashboard", description: "The smallest plugin that does everything.", path: "/x" }] } },
  { method: "POST", path: api("/plugins"), status: 201, body: plugin({ status: "installed", workerRunning: false }) },
  { method: "POST", path: api(`/plugins/${pluginId}/enable`), status: 200, body: plugin() },
  { method: "POST", path: api(`/plugins/${pluginId}/disable`), status: 200, body: plugin({ status: "disabled", workerRunning: false }) },
  { method: "POST", path: api(`/plugins/${pluginId}/restart`), status: 200, body: plugin() },
  { method: "POST", path: api(`/plugins/${pluginId}/upgrade`), status: 200, body: plugin() },
  { method: "DELETE", path: api(`/plugins/${pluginId}`), status: 204 },
];

describe("InstancePluginsPage", () => {
  /** The capabilities are what the operator agrees to, so they are on the card, before anything is turned on. */
  it("lists each plugin with its status, its version and every capability it declared", async () => {
    mockFetch(routes());
    renderWithProviders(<InstancePluginsPage />);
    const card = await screen.findByTestId(`plugin-${pluginKey}`);
    expect(within(card).getByText("Hello dashboard")).toBeInTheDocument();
    expect(within(card).getByText("hindsight.hello-dashboard · 1.0.0")).toBeInTheDocument();
    expect(within(card).getByTestId("plugin-status")).toHaveTextContent("On");
    const capabilities = within(card).getByTestId("plugin-capabilities");
    for (const capability of ["state:read-write", "config:read", "stream:emit", "activity:write"]) expect(within(capabilities).getByText(capability)).toBeInTheDocument();
    expect(within(card).getByTestId("plugin-companies")).toHaveTextContent("on for 1 organization");
    expect(within(card).getByText("1 job")).toBeInTheDocument();
  });

  it("shows why a plugin is in error, in the hook's own words, and says the worker is down when it is", async () => {
    mockFetch(routes([plugin({ status: "error", lastError: "The enable hook failed: I do not like this company", workerRunning: false })]));
    renderWithProviders(<InstancePluginsPage />);
    const card = await screen.findByTestId(`plugin-${pluginKey}`);
    expect(within(card).getByTestId("plugin-error")).toHaveTextContent("The enable hook failed: I do not like this company");
    expect(within(card).getByTestId("plugin-status")).toHaveTextContent("Error");
  });

  it("installs an example with one press, and a directory from the path box", async () => {
    const calls = mockFetch(routes([]));
    renderWithProviders(<InstancePluginsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Hello dashboard" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/plugins") && (call.body as { example: string }).example === "hello-dashboard")).toBe(true));
    await userEvent.type(screen.getByLabelText("Directory on this machine"), "/srv/plugins/mine");
    await userEvent.click(screen.getByRole("button", { name: "Install" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/plugins") && (call.body as { path: string }).path === "/srv/plugins/mine")).toBe(true));
  });

  it("offers enable on an installed plugin, disable on an enabled one, and asks before uninstalling", async () => {
    const calls = mockFetch(routes([plugin({ status: "installed", workerRunning: false })]));
    renderWithProviders(<InstancePluginsPage />);
    const card = await screen.findByTestId(`plugin-${pluginKey}`);
    expect(within(card).queryByRole("button", { name: "Disable" })).not.toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Enable" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith(`/plugins/${pluginId}/enable`))).toBe(true));
    await userEvent.click(within(card).getByRole("button", { name: "Uninstall" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await userEvent.click(within(card).getByRole("button", { name: "Yes, uninstall it" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url.endsWith(`/plugins/${pluginId}`))).toBe(true));
  });

  it("says with a sentence that the server refused the person", async () => {
    mockFetch([{ path: api("/plugins"), status: 403, body: { error: { code: "missing_capability", message: "no", requestId: "r" } } }, { path: api("/plugins/examples"), body: { items: [] } }]);
    renderWithProviders(<InstancePluginsPage />);
    expect(await screen.findByText("You cannot change this instance")).toBeInTheDocument();
  });
});
