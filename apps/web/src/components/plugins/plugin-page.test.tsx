import { screen } from "@testing-library/react";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { PluginNav } from "./plugin-nav";
import { PluginPage } from "./plugin-page";
import { plugin, pluginKey } from "./test-fixtures";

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

describe("PluginNav", () => {
  it("adds the pages plugins declared for the sidebar, for this company, in their order", async () => {
    const second = plugin({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f99", pluginKey: "acme.reports", displayName: "Reports", ui: [{ kind: "page", key: "weekly", displayName: "Weekly report", entry: "weekly.html", entityTypes: [], nav: "company", order: 5, url: "/_plugins/acme.reports/ui/weekly.html" }, { kind: "page", key: "hidden", displayName: "Hidden", entry: "h.html", entityTypes: [], nav: null, order: 1, url: "/_plugins/acme.reports/ui/h.html" }] });
    mockFetch([{ path: `${base}/plugins`, body: { items: [plugin(), second] } }]);
    renderWithProviders(<PluginNav slug="acme" collapsed={false} />, { company: company() });
    const nav = await screen.findByTestId("plugin-nav");
    const links = nav.querySelectorAll("a");
    expect([...links].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Weekly report", "/c/acme/p/acme.reports/weekly"],
      ["Hello", `/c/acme/p/${pluginKey}/home`],
    ]);
  });

  it("renders nothing outside a company", () => {
    mockFetch([]);
    const { container } = renderWithProviders(<PluginNav slug="acme" collapsed={false} />);
    expect(container).toBeEmptyDOMElement();
  });
});
