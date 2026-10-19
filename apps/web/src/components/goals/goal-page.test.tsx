import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, goalDetail, ids, me, project, writer } from "@/test/fixtures";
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
