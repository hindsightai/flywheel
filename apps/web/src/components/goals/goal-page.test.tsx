import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, assumption, cmo, company, finding, goal, goalDetail, ids, keyResult, me, project, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { GoalPage } from "./goal-page";

const base = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [
  { path: `${base}/goals/by-slug/video-1`, body: goalDetail() },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/projects`, body: { items: [project()] } },
  { path: `${base}/documents?ownerKind=goal&ownerId=${ids.goal}`, body: { items: [] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("GoalPage", () => {
  it("groups stage tasks by status and shows documents and projects", async () => {
    mockFetch(routes());
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Launch video 1" })).toBeInTheDocument();
    const todo = await screen.findByRole("region", { name: "Todo" });
    expect(within(todo).getByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(within(todo).getByText("Write the script")).toBeInTheDocument();
    const review = screen.getByRole("region", { name: "In review" });
    expect(within(review).getByRole("link", { name: "ACME-2" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Done" })).toBeNull();
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /OPS/ })).toHaveAttribute("href", `/c/acme/projects/${ids.project}`);
    expect(screen.getByTestId("markdown")).toHaveTextContent("The first channel video, end to end.");
    expect(screen.queryByTestId("goal-key-results")).toBeNull();
  });

  it("lists the key results read-only: metric, current → target in the unit, due date, and the owner by name or Unowned; a draft goal's are marked Draft", async () => {
    const detail = goalDetail({
      status: "draft",
      keyResults: [keyResult({ owner: { kind: "agent", id: ids.cmo } }), keyResult({ id: ids.keyResult2, position: 1, metric: "Average watch-through", unit: "%", target: 55, dueDate: "2026-11-30" })],
    });
    mockFetch([...routes().filter((route) => !route.path.toString().endsWith("/by-slug/video-1")), { path: `${base}/goals/by-slug/video-1`, body: detail }]);
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    const section = await screen.findByRole("region", { name: "Key results" });
    expect(section).toHaveTextContent("Draft");
    const rows = within(section).getAllByTestId("goal-key-result");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Returning viewers per video");
    expect(rows[0]).toHaveTextContent("0 → 500");
    expect(rows[0]).toHaveTextContent("by Dec 31, 2026");
    await waitFor(() => expect(rows[0]).toHaveTextContent("Casey Morgan"));
    expect(rows[1]).toHaveTextContent("0% → 55%");
    expect(rows[1]).toHaveTextContent("by Nov 30, 2026");
    expect(rows[1]).toHaveTextContent("Unowned");
    expect(within(section).queryAllByRole("button")).toHaveLength(0);
    expect(within(section).queryByRole("textbox")).toBeNull();
  });

  it("does not mark an active goal's key results as a draft", async () => {
    const detail = goalDetail({ keyResults: [keyResult()] });
    mockFetch([...routes().filter((route) => !route.path.toString().endsWith("/by-slug/video-1")), { path: `${base}/goals/by-slug/video-1`, body: detail }]);
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    const section = await screen.findByRole("region", { name: "Key results" });
    expect(section).not.toHaveTextContent("Draft");
    expect(within(section).getAllByTestId("goal-key-result")).toHaveLength(1);
  });

  it("says what each number is for, what its target rests on, and how it is read", async () => {
    const detail = goalDetail({
      keyResults: [
        keyResult({ kind: "gate", basis: { kind: "finding", id: ids.finding, note: "" }, measurement: { kind: "platform", cadence: "weekly", connectionId: ids.connection } }),
        keyResult({ id: ids.keyResult2, position: 1, metric: "Average watch-through", unit: "%", target: 55, kind: "leading", basis: { kind: "assumption", id: ids.assumption, note: "" }, measurement: { kind: "agent_report", cadence: "monthly", connectionId: null } }),
      ],
    });
    mockFetch([
      ...routes().filter((route) => !route.path.toString().endsWith("/by-slug/video-1")),
      { path: `${base}/goals/by-slug/video-1`, body: detail },
      { path: `${base}/findings`, body: { items: [finding()] } },
      { path: `${base}/assumptions`, body: { items: [assumption()] } },
    ]);
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    const rows = within(await screen.findByRole("region", { name: "Key results" })).getAllByTestId("goal-key-result");
    expect(rows[0]).toHaveTextContent("gate");
    expect(rows[1]).toHaveTextContent("leading");
    // The fact itself, not its id: the Boss can read what the target was built on.
    await waitFor(() => expect(within(rows[0]!).getByTestId("key-result-basis")).toHaveTextContent("fact — The Partner Programme asks for 1,000 subscribers and 4,000 public watch hours in twelve months."));
    await waitFor(() => expect(within(rows[1]!).getByTestId("key-result-basis")).toHaveTextContent("assumption — Retention above forty-five percent is achievable in backcountry skiing."));
    expect(within(rows[0]!).getByTestId("key-result-measurement")).toHaveTextContent("read from a connected account, weekly");
    expect(within(rows[1]!).getByTestId("key-result-measurement")).toHaveTextContent("reported by whoever owns it, monthly");
  });

  it("reads the Boss's basis off the row itself and asks for no evidence at all", async () => {
    const detail = goalDetail({ keyResults: [keyResult()] });
    const calls = mockFetch([...routes().filter((route) => !route.path.toString().endsWith("/by-slug/video-1")), { path: `${base}/goals/by-slug/video-1`, body: detail }]);
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    const row = within(await screen.findByRole("region", { name: "Key results" })).getByTestId("goal-key-result");
    expect(within(row).getByTestId("key-result-basis")).toHaveTextContent("the Boss said — You said the regulars are what matter");
    expect(within(row).getByTestId("key-result-measurement")).toHaveTextContent("the Boss tells us the figure, weekly");
    expect(calls.some((call) => call.url.endsWith("/findings") || call.url.endsWith("/assumptions"))).toBe(false);
  });

  it("marks a number nobody is reading and one whose fact has moved", async () => {
    const detail = goalDetail({ keyResults: [keyResult({ unmeasured: true, stale: true })] });
    mockFetch([...routes().filter((route) => !route.path.toString().endsWith("/by-slug/video-1")), { path: `${base}/goals/by-slug/video-1`, body: detail }]);
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    const row = within(await screen.findByRole("region", { name: "Key results" })).getByTestId("goal-key-result");
    expect(within(row).getByTestId("key-result-unmeasured")).toHaveTextContent("unmeasured");
    expect(within(row).getByTestId("key-result-stale")).toHaveTextContent("stale");
  });

  it("lists a project under the number it targets, and not again under the goal's own projects", async () => {
    const detail = goalDetail({ keyResults: [keyResult()] });
    const aimed = project({ id: ids.project, key: "SUBS", name: "Returning viewers", keyResultId: ids.keyResult1 });
    mockFetch([
      ...routes().filter((route) => !route.path.toString().endsWith("/by-slug/video-1") && !route.path.toString().endsWith("/projects")),
      { path: `${base}/goals/by-slug/video-1`, body: detail },
      { path: `${base}/projects`, body: { items: [aimed] } },
    ]);
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    const row = within(await screen.findByRole("region", { name: "Key results" })).getByTestId("goal-key-result");
    const under = await within(row).findByTestId("key-result-project");
    expect(within(under).getByRole("link", { name: /SUBS/ })).toHaveAttribute("href", `/c/acme/projects/${ids.project}`);
    expect(screen.getByText("No projects point at this goal.")).toBeInTheDocument();
  });

  it("marks the goal achieved", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: `${base}/goals/${ids.goal}`, body: goal({ status: "achieved" }) }]);
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Mark achieved" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Goal marked Achieved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "achieved" });
  });
});
