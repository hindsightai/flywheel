import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, goalTree, ids, me, writer } from "@/test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { GoalsPage } from "./goals-page";

const base = api(`/companies/${ids.company}`);
const routes = (tree = goalTree()): MockRoute[] => [
  { path: `${base}/goals/tree`, body: tree },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("GoalsPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<GoalsPage />, { company: company() });
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
  });

  it("says what to do first when there are no goals", async () => {
    mockFetch(routes({ roots: [] }));
    renderWithProviders(<GoalsPage />, { company: company() });
    expect(await screen.findByText("No objectives yet")).toBeInTheDocument();
  });

  it("renders the tree with statuses, targets, and nested children", async () => {
    mockFetch(routes());
    renderWithProviders(<GoalsPage />, { company: company() });
    const root = (await screen.findByRole("link", { name: "Launch video 1" })).closest("li") as HTMLLIElement;
    expect(screen.getByRole("link", { name: "Launch video 1" })).toHaveAttribute("href", "/c/acme/goals/video-1");
    expect(within(root).getByText("Target Dec 1, 2026")).toBeInTheDocument();
    const child = within(root).getByRole("link", { name: "Script approved" });
    expect(child).toHaveAttribute("href", "/c/acme/goals/script-approved");
    expect(within(child.closest("li") as HTMLLIElement).getByText("Achieved")).toBeInTheDocument();
  });

  it("creates a goal with a derived slug", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes({ roots: [] }), { method: "POST", path: `${base}/goals`, body: goal({ slug: "launch-video-2", title: "Launch video 2" }) }]);
    renderWithProviders(<GoalsPage />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Create objective" }));
    const dialog = await screen.findByRole("dialog", { name: "Create objective" });
    await user.type(within(dialog).getByLabelText("Title"), "Launch video 2");
    expect(within(dialog).getByLabelText("Slug")).toHaveValue("launch-video-2");
    await user.click(within(dialog).getByRole("button", { name: "Create objective" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Launch video 2 created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ title: "Launch video 2", slug: "launch-video-2", description: "", parentGoalId: null, owner: null, targetDate: null });
  });

  it("shows the server's duplicate-slug conflict on the slug field and clears it when the slug changes", async () => {
    const user = userEvent.setup();
    mockFetch([...routes({ roots: [] }), { method: "POST", path: `${base}/goals`, status: 409, body: apiError("conflict", 'Goal slug "launch-video-2" is already in use in this company', { field: "slug" }) }]);
    renderWithProviders(<GoalsPage />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Create objective" }));
    const dialog = await screen.findByRole("dialog", { name: "Create objective" });
    await user.type(within(dialog).getByLabelText("Title"), "Launch video 2");
    await user.click(within(dialog).getByRole("button", { name: "Create objective" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent('Goal slug "launch-video-2" is already in use in this company');
    expect(within(dialog).getByLabelText("Slug")).toHaveAttribute("aria-invalid", "true");
    await user.type(within(dialog).getByLabelText("Slug"), "b");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });
});
