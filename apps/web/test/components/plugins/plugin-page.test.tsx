import { screen } from "@testing-library/react";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { PluginPage } from "../../../src/components/plugins/plugin-page";
import { plugin, pluginKey } from "../../../src/components/plugins/test-fixtures";

const base = api(`/companies/${ids.company}`);

describe("PluginPage", () => {
  /** The frame points at the plugin's own files on the API origin, and tells the page only which company and plugin it is for. */
  it("frames the plugin's page with the company and plugin in the query string", async () => {
    mockFetch([{ path: `${base}/plugins/${pluginKey}`, body: plugin() }]);
    renderWithProviders(<PluginPage pluginKey={pluginKey} pageKey="home" />, { company: company() });
    const frame = await screen.findByTestId("plugin-frame");
    expect(frame).toHaveAttribute("src", `/_plugins/${pluginKey}/ui/index.html?companyId=${ids.company}&plugin=${encodeURIComponent(pluginKey)}`);
    expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
    expect(screen.getByRole("heading", { name: "Hello" })).toBeInTheDocument();
  });

  it("opens the first page when none is named", async () => {
    mockFetch([{ path: `${base}/plugins/${pluginKey}`, body: plugin() }]);
    renderWithProviders(<PluginPage pluginKey={pluginKey} pageKey={null} />, { company: company() });
    expect(await screen.findByTestId("plugin-frame")).toHaveAttribute("src", expect.stringContaining("/ui/index.html?"));
  });

  it("says so when the plugin is not on for this company or has no such page", async () => {
    mockFetch([{ path: `${base}/plugins/${pluginKey}`, body: plugin({ enabledForCompany: false }) }]);
    renderWithProviders(<PluginPage pluginKey={pluginKey} pageKey="home" />, { company: company() });
    expect(await screen.findByText("No such page")).toBeInTheDocument();
    expect(screen.queryByTestId("plugin-frame")).not.toBeInTheDocument();
  });
});
