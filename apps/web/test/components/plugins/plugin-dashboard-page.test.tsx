import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { PluginDashboardPage } from "../../../src/components/plugins/plugin-dashboard-page";
import { dashboard, jobRun, pluginKey } from "../../../src/components/plugins/test-fixtures";

const base = api(`/companies/${ids.company}/plugins/${pluginKey}`);
const routes = (board = dashboard(), extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/dashboard`, body: board },
  { path: `${base}/managed-resources`, body: { items: [{ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f50", companyId: ids.company, kind: "task", resourceKey: "weekly-digest", resourceId: ids.task1, createdAt: "2026-10-22T00:00:00.000Z" }] } },
  { method: "POST", path: `${base}/jobs/tick/run`, status: 201, body: jobRun({ result: { n: 4 } }) },
];

describe("PluginDashboardPage", () => {
  it("shows health, jobs with their schedule, the webhook address for this company, the log and the hooks", async () => {
    mockFetch(routes());
    renderWithProviders(<PluginDashboardPage pluginKey={pluginKey} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Hello dashboard" })).toBeInTheDocument();
    expect(within(screen.getByTestId("plugin-health")).getByText("Well")).toBeInTheDocument();
    expect(within(screen.getByTestId("plugin-health")).getByText("ticking")).toBeInTheDocument();
    const job = screen.getByTestId("job-tick");
    expect(within(job).getByText("Tick")).toBeInTheDocument();
    expect(within(job).getByText("Every hour")).toBeInTheDocument();
    expect(within(screen.getByTestId("webhook-inbound")).getByText(`/api/v1/plugin-webhooks/${pluginKey}/inbound?companyId=${ids.company}`)).toBeInTheDocument();
    expect(within(screen.getByTestId("deliveries")).getByText("Rejected")).toBeInTheDocument();
    expect(within(screen.getByTestId("plugin-log")).getByText("hello-dashboard starting")).toBeInTheDocument();
    expect(within(screen.getByTestId("plugin-acks")).getByText("ok in 12 ms")).toBeInTheDocument();
    expect(within(await screen.findByTestId("plugin-managed")).getByText("weekly-digest")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Hello" })).toHaveAttribute("href", `/c/acme/p/${pluginKey}/home`);
  });

  it("runs a job now from the dashboard", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<PluginDashboardPage pluginKey={pluginKey} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Run now" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/jobs/tick/run"))).toBe(true));
  });

  it("says the worker is down and why when the plugin is in error", async () => {
    mockFetch(routes(dashboard({ health: { status: "error", message: "The worker exited unexpectedly (code 3)", details: {}, workerRunning: false, checkedAt: "2026-10-22T09:30:00.000Z" } })));
    renderWithProviders(<PluginDashboardPage pluginKey={pluginKey} />, { company: company() });
    const health = await screen.findByTestId("plugin-health");
    expect(within(health).getByText("Error")).toBeInTheDocument();
    expect(within(health).getByText("The worker exited unexpectedly (code 3)")).toBeInTheDocument();
  });
});
