import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, goalDetail, ids, keyResult, me, project, writer } from "@/test/fixtures";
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

  it("marks the goal achieved", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: `${base}/goals/${ids.goal}`, body: goal({ status: "achieved" }) }]);
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Mark achieved" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Goal marked Achieved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "achieved" });
  });
});
