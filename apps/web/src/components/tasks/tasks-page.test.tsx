import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, blocked, cmo, company, goal, ids, me, project, secondTask, task, thirdTask, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { TasksPage } from "./tasks-page";

const base = api(`/companies/${ids.company}`);
const tasksPath = `${base}/tasks`;
const routes = (items = [task(), secondTask(), thirdTask()]): MockRoute[] => [
  { path: /\/api\/v1\/companies\/[^/]+\/tasks(\?.*)?$/, body: { items, nextCursor: null } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [project()] } },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: api("/me"), body: me() },
];

describe("TasksPage", () => {
  it("shows a table skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<TasksPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create task" })).toBeInTheDocument();
  });

  it("says what to do first when there are no tasks", async () => {
    mockFetch(routes([]));
    renderWithProviders(<TasksPage />, { company: company() });
    expect(await screen.findByText("No tasks yet")).toBeInTheDocument();
  });

  it("lists identifier, title, status, priority, assignee, and due date", async () => {
    mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: "ACME-1" })).closest("tr") as HTMLTableRowElement;
    const cells = within(row);
    expect(cells.getByRole("link", { name: "Write the script" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(cells.getByText("Todo")).toBeInTheDocument();
    expect(cells.getByText("High")).toBeInTheDocument();
    expect(await cells.findByText("Wren Ito")).toBeInTheDocument();
    expect(cells.getByText("Nov 1, 2026")).toBeInTheDocument();
    const unassigned = within(screen.getByRole("link", { name: "OPS-1" }).closest("tr") as HTMLTableRowElement);
    expect(unassigned.getByText("Unassigned")).toBeInTheDocument();
    expect(unassigned.getAllByText("—")).toHaveLength(2); // no priority, no due date
  });

  it("switches to the board, remembers it, and groups tasks by status", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    const first = renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: "ACME-1" });
    await user.click(screen.getByRole("button", { name: "Board view" }));
    expect(screen.queryByRole("table")).toBeNull();
    const todo = screen.getByRole("region", { name: "Todo" });
    expect(within(todo).getByRole("link", { name: /ACME-1/ })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Done" })).getByRole("link", { name: /OPS-1/ })).toBeInTheDocument();
    expect(window.localStorage.getItem("hos-tasks-view")).toBe("board");
    first.unmount();

    mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    expect(await screen.findByRole("region", { name: "In review" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("sends the filters as the server's query string", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: "ACME-1" });
    expect(calls.some((c) => c.url === tasksPath)).toBe(true); // agents, me, projects, goals are requested first

    await user.click(screen.getByRole("button", { name: "Status" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Todo" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo`)).toBe(true));

    await user.type(screen.getByRole("textbox", { name: "Search tasks" }), "script{Enter}");
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo&q=script`)).toBe(true));

    await user.click(screen.getByRole("combobox", { name: "Assignee" }));
    await user.click(await screen.findByRole("option", { name: /Wren Ito/ }));
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo&assignee=agent%3A${ids.writer}&q=script`)).toBe(true));

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(calls.filter((c) => c.url === tasksPath).length).toBeGreaterThanOrEqual(1));
  });

  it("creates a task from the dialog with the defaults the server expects", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "POST", path: tasksPath, body: task({ id: ids.task3, identifier: "ACME-3", title: "Edit the cut" }) }]);
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: "ACME-1" });
    await user.click(screen.getByRole("button", { name: "Create task" }));
    const dialog = await screen.findByRole("dialog", { name: "Create task" });
    expect(within(dialog).getAllByRole("textbox")).toHaveLength(2); // Title and Description; the rest is behind More
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    await user.type(within(dialog).getByLabelText("Title"), "Edit the cut");
    await user.click(within(dialog).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("ACME-3 created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      title: "Edit the cut",
      description: "",
      priority: 0,
      assignee: null,
      projectId: null,
      goalId: null,
      parentTaskId: null,
      dueDate: null,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps project, goal, priority, assignee, parent, and due date behind More and sends what is picked there", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "POST", path: tasksPath, body: thirdTask() }]);
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: "ACME-1" });
    await user.click(screen.getByRole("button", { name: "Create task" }));
    const dialog = await screen.findByRole("dialog", { name: "Create task" });
    await user.type(within(dialog).getByLabelText("Title"), "Book the studio");
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    for (const name of ["Project", "Goal", "Priority", "Assignee"]) expect(within(dialog).getByRole("combobox", { name })).toBeInTheDocument();
    expect(within(dialog).getByText("Parent task")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Due date")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("combobox", { name: "Project" }));
    await user.click(await screen.findByRole("option", { name: /^OPS/ }));
    await user.click(within(dialog).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("OPS-1 created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      title: "Book the studio",
      description: "",
      priority: 0,
      assignee: null,
      projectId: ids.project,
      goalId: null,
      parentTaskId: null,
      dueDate: null,
    });
  });

  it("puts the reason sentence under the title in the list", async () => {
    mockFetch(routes([task({ blockedReason: blocked("dependency", { blocker: "ACME-9" }) }), secondTask()]));
    renderWithProviders(<TasksPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: "ACME-1" })).closest("tr") as HTMLTableRowElement;
    expect(within(row).getByRole("status")).toHaveTextContent("Blocked by ACME-9 until it is done.");
    expect(within(screen.getByRole("link", { name: "ACME-2" }).closest("tr") as HTMLTableRowElement).queryByRole("status")).toBeNull();
  });

  it("puts the reason sentence on the board card", async () => {
    window.localStorage.setItem("hos-tasks-view", "board");
    mockFetch(routes([task({ blockedReason: blocked("slot_full", { agent: "Wren Ito" }) })]));
    renderWithProviders(<TasksPage />, { company: company() });
    const todo = await screen.findByRole("region", { name: "Todo" });
    expect(within(todo).getByRole("status")).toHaveTextContent("Wren Ito is busy with another task; this one is queued behind it.");
    expect(screen.getByRole("region", { name: "Blocked" })).toBeInTheDocument(); // the column exists even when empty
  });
});
