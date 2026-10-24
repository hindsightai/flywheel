import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { agent, api, cmo, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SupervisorPage } from "./supervisor-page";

const co = company();
const base = api(`/companies/${ids.company}`);
const limits = { mayReassign: true, mayWakeWithInstructions: true, mayPauseAgents: true, mayCancelRuns: true, mayForceRelease: true, maxBudgetRaisePercent: 0, maxRunsPerHour: 4, pageAfterMinutes: 30 };
const finding = { id: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a91", supervisorAgentId: ids.cmo, runId: null, taskId: ids.task1, subjectAgentId: ids.writer, summary: "Writer looped on the render step.", cause: null, severity: "stuck", resolution: "paused", resolvedByActionId: null, createdAt: "2026-10-22T12:00:00.000Z" };
const action = { id: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a92", companyId: ids.company, taskId: ids.task1, runId: null, agentId: ids.writer, cause: "supervisor_judgement", action: "paused", code: "paused", params: { agent: "Writer" }, findingId: null, createdAt: "2026-10-22T12:00:00.000Z" };

describe("the supervisor page", () => {
  it("offers to hire when there is none, round-trips the limits, and lists findings and acts", async () => {
    const calls = mockFetch([
      { path: `${base}/agents`, body: { items: [cmo()] } },
      { path: `${base}/supervisor-limits`, body: limits },
      { method: "PUT", path: `${base}/supervisor-limits`, status: 200, body: { ...limits, maxBudgetRaisePercent: 10, mayPauseAgents: false } },
      { path: `${base}/supervisor-findings`, body: { items: [finding] } },
      { path: `${base}/supervisor-actions`, body: { items: [action] } },
    ]);
    renderWithProviders(<SupervisorPage />, { company: co });
    expect(await screen.findByRole("link", { name: "Hire a supervisor" })).toBeInTheDocument();
    const limitsSection = await screen.findByTestId("supervisor-limits");
    await userEvent.click(await within(limitsSection).findByLabelText("Pause and resume agents"));
    const percent = within(limitsSection).getByLabelText("Raise a budget by at most (%)");
    await userEvent.clear(percent);
    await userEvent.type(percent, "10");
    await userEvent.click(within(limitsSection).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ ...limits, mayPauseAgents: false, maxBudgetRaisePercent: 10 }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Supervisor limits saved."));
    expect(within(screen.getByTestId("supervisor-findings")).getByText("Writer looped on the render step.")).toBeInTheDocument();
    expect(within(screen.getByTestId("supervisor-findings")).getByText("Done: paused")).toBeInTheDocument();
    expect(within(screen.getByTestId("supervisor-actions")).getByText("Paused")).toBeInTheDocument();
  });

  it("names the supervisor when there is one", async () => {
    mockFetch([
      { path: `${base}/agents`, body: { items: [agent({ id: ids.cmo, name: "Sentinel", role: "supervisor" })] } },
      { path: `${base}/supervisor-limits`, body: limits },
      { path: `${base}/supervisor-findings`, body: { items: [] } },
      { path: `${base}/supervisor-actions`, body: { items: [] } },
    ]);
    renderWithProviders(<SupervisorPage />, { company: co });
    expect(await screen.findByRole("link", { name: "Sentinel" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Hire a supervisor" })).not.toBeInTheDocument();
    expect(screen.getByText("No findings yet.")).toBeInTheDocument();
  });

  /** P10a: the Chief of Staff supervises too, so a company whose only supervising agent is its Chief is not offered a hire. */
  it("lists the Chief of Staff as a supervisor", async () => {
    mockFetch([
      { path: `${base}/agents`, body: { items: [agent({ id: ids.ceo, name: "Chief", role: "chief_of_staff", title: "Chief of Staff" })] } },
      { path: `${base}/supervisor-limits`, body: limits },
      { path: `${base}/supervisor-findings`, body: { items: [] } },
      { path: `${base}/supervisor-actions`, body: { items: [] } },
    ]);
    renderWithProviders(<SupervisorPage />, { company: co });
    expect(await screen.findByRole("link", { name: "Chief" })).toHaveAttribute("href", `/c/acme/agents/${ids.ceo}`);
    expect(screen.queryByRole("link", { name: "Hire a supervisor" })).not.toBeInTheDocument();
  });
});
