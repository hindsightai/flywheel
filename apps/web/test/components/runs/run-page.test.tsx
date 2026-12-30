import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, ids, liveRun, me, run, taskDetail, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { RunPage } from "../../../src/components/runs/run-page";

const base = api(`/companies/${ids.company}`);
const routes = (current = run()): MockRoute[] => [
  { path: `${base}/runs/${ids.run1}`, body: current },
  { path: `${base}/agents/${ids.writer}`, body: writer() },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/tasks/${ids.task1}`, body: taskDetail({ status: "in_progress" }) },
  { path: `${base}/tasks/${ids.task2}`, body: taskDetail({ id: ids.task2, identifier: "ACME-2", title: "Record voiceover", status: "in_review" }) },
  { path: `${base}/runs/${ids.run1}/tasks`, body: { taskIds: [ids.task1, ids.task2], touches: [{ taskId: ids.task1, kinds: ["worked"] }, { taskId: ids.task2, kinds: ["created"] }] } },
  { path: `${base}/runs/${ids.run1}/events?after=0&limit=1000`, body: { items: [], nextAfter: null } },
  { path: new RegExp(`${base}/runs/${ids.run1}/events\\?after=\\d+&limit=200`), body: { items: [], nextAfter: null } },
  { path: api("/me"), body: me() },
];

describe("RunPage", () => {
  it("links a confirmed model-access failure to the affected agent's harness", async () => {
    mockFetch(routes(run({ status: "failed", failureCode: "model_access" })));
    renderWithProviders(<RunPage agentId={ids.writer} runId={ids.run1} />, { company: company() });
    expect(await screen.findByRole("link", { name: "Choose model" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/harness`);
  });

  it("leads with the agent and the task, then the transcript", async () => {
    mockFetch(routes());
    renderWithProviders(<RunPage agentId={ids.writer} runId={ids.run1} />, { company: company() });
    expect(await screen.findByRole("link", { name: "Wren Ito" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
    expect(await screen.findByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(screen.getByRole("region", { name: "Transcript" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "No activity" })).toBeNull();
  });

  /** P10: the run page had no header, so it did not stay put like every other page. */
  it("has the same page header as every other page, with the agent and the task as crumbs", async () => {
    mockFetch(routes());
    renderWithProviders(<RunPage agentId={ids.writer} runId={ids.run1} />, { company: company() });
    const header = await screen.findByTestId("page-header");
    expect(within(header).getByRole("heading", { level: 1 })).toHaveTextContent("Agents");
    expect(await within(header).findByRole("link", { name: "Wren Ito" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
    expect(await within(header).findByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
  });

  /** A run opened from an agent inside a team stays inside the team, so the rail keeps the team menu. */
  it("links the agent inside the team when the run opens from a team", async () => {
    mockFetch(routes());
    renderWithProviders(<RunPage agentId={ids.writer} runId={ids.run1} teamSlug="video-production" />, { company: company() });
    const header = await screen.findByTestId("page-header");
    expect(await within(header).findByRole("link", { name: "Wren Ito" })).toHaveAttribute("href", `/c/acme/teams/video-production/agents/${ids.writer}`);
    expect(within(header).queryByRole("link", { name: "Agents" })).toBeNull();
  });

  it("asks what to do about a silent run and snoozes it for 30 minutes", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...routes(liveRun({ watchdog: "critical" })),
      { method: "POST", path: `${base}/runs/${ids.run1}/watchdog-decisions`, body: { id: ids.wake1, runId: ids.run1, decision: "snooze", snoozedUntil: "2026-10-19T10:30:00.000Z", note: null, decidedBy: { kind: "user", id: ids.operator }, createdAt: "2026-10-19T10:00:00.000Z" } },
    ]);
    renderWithProviders(<RunPage agentId={ids.writer} runId={ids.run1} />, { company: company() });
    const group = await screen.findByRole("group", { name: "No activity" });
    expect(group).toHaveTextContent("Wren Ito has shown no activity for a while. Keep waiting, mark this as fine, or stop the run and retry.");
    expect(within(group).getByRole("button", { name: "This is fine" })).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: "Stop it" })).toBeInTheDocument();
    await user.click(within(group).getByRole("button", { name: "Keep waiting 30 min" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Waiting 30 more minutes"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ decision: "snooze", snoozeMinutes: 30 });
  });

  it("lists the tasks the run touched, each with its status", async () => {
    mockFetch(routes());
    renderWithProviders(<RunPage agentId={ids.writer} runId={ids.run1} />, { company: company() });
    const touched = await screen.findByRole("region", { name: "Tasks touched" });
    const rows = await within(touched).findAllByRole("listitem");
    expect(rows).toHaveLength(2);
    await waitFor(() => expect(rows[0]).toHaveTextContent("In progress"));
    expect(within(rows[0]!).getByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    await waitFor(() => expect(rows[1]).toHaveTextContent("Record voiceover"));
    expect(rows[1]).toHaveTextContent("In review");
  });

  it("says the run touched no task when it touched none", async () => {
    mockFetch([{ path: `${base}/runs/${ids.run1}/tasks`, body: { taskIds: [], touches: [] } }, ...routes()]);
    renderWithProviders(<RunPage agentId={ids.writer} runId={ids.run1} />, { company: company() });
    const touched = await screen.findByRole("region", { name: "Tasks touched" });
    expect(await within(touched).findByText("This run touched no task.")).toBeInTheDocument();
  });

  it("says on whose behalf it ran, from the origin of the run's task", async () => {
    mockFetch(routes());
    renderWithProviders(<RunPage agentId={ids.writer} runId={ids.run1} />, { company: company() });
    expect(await screen.findByTestId("run-behalf")).toHaveTextContent("On behalf of You");
  });

  it("says the clock for a timer run with no task", async () => {
    mockFetch(routes(run({ taskId: null, invocationSource: "timer" })));
    renderWithProviders(<RunPage agentId={ids.writer} runId={ids.run1} />, { company: company() });
    expect(await screen.findByTestId("run-behalf")).toHaveTextContent("On behalf of the clock");
  });
});
