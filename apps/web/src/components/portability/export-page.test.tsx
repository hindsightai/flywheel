import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CompanyExport, FidelityReport } from "@hindsight-os/shared";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ExportPage } from "./export-page";

const base = api(`/companies/${ids.company}`);
const fidelity = (): FidelityReport => ({
  schema: "hindsight-export-fidelity/1",
  companyId: ids.company,
  counts: { runs: 12, costEvents: 3, activity: 40, approvals: 0, decisions: 0, cases: 0, secrets: 2, agentApiKeys: 3, sessions: 1, toolConnections: 0, chatEndpoints: 0, attachments: 0, pluginState: 0, skillSources: 0 },
  warnings: [
    { code: "runs_not_exported", severity: "warning", message: "12 runs stay here: history is not a definition." },
    { code: "secrets_not_exported", severity: "warning", message: "2 secrets are named in the bundle and never valued; set each again after import." },
  ],
  generatedAt: "2026-10-22T09:00:00.000Z",
});
const counts = { labels: 1, agents: 3, skills: 2, goals: 1, projects: 1, tasks: 14, comments: 5, routines: 1, pipelines: 1, documents: 2 };
const exported = (): CompanyExport => ({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f01", companyId: ids.company, counts, warnings: [], fidelity: fidelity(), bundleBytes: 20_480, contentUrl: `/api/v1/companies/${ids.company}/exports/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f01/content`, createdBy: null, createdAt: "2026-10-22T09:00:00.000Z" });
const routes = (extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/export/fidelity`, body: fidelity() },
  { path: `${base}/exports`, body: { items: [exported()] } },
  { method: "POST", path: `${base}/exports/preview`, status: 200, body: { counts, warnings: ["No agent is called ghost; it was not exported."], fidelity: fidelity(), bundleBytes: 20_480 } },
  { method: "POST", path: `${base}/exports`, status: 201, body: exported() },
];

describe("ExportPage", () => {
  /** What the bundle cannot carry is beside the button, not behind it. */
  it("shows what stays behind before anything is exported, and the past exports with a download", async () => {
    mockFetch(routes());
    renderWithProviders(<ExportPage />, { company: company() });
    const stays = await screen.findByTestId("fidelity");
    expect(within(stays).getByText("12 runs stay here: history is not a definition.")).toBeInTheDocument();
    expect(within(stays).getByText("2 secrets are named in the bundle and never valued; set each again after import.")).toBeInTheDocument();
    const list = await screen.findByTestId("exports");
    expect(within(list).getByText("3 agents, 14 tasks · 20.0 KB")).toBeInTheDocument();
    expect(within(list).getByRole("link", { name: "Download" })).toHaveAttribute("href", expect.stringContaining("/exports/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f01/content"));
  });

  it("previews with the chosen entities and exports with the same choice", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<ExportPage />, { company: company() });
    await userEvent.click(await screen.findByRole("checkbox", { name: "Tasks" }));
    await userEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByTestId("export-preview");
    expect(within(preview).getByText("14 tasks")).toBeInTheDocument();
    expect(within(preview).getByText("No agent is called ghost; it was not exported.")).toBeInTheDocument();
    const previewCall = calls.find((call) => call.url.endsWith("/exports/preview"))!;
    expect(previewCall.body).toEqual({ include: { tasks: false }, agents: "all" });
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/exports"))).toBe(true));
    expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/exports"))!.body).toEqual({ include: { tasks: false }, agents: "all" });
  });
});
