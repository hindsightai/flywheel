import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, blocked, cmo, company, documentRow, ids, me, secondTask, task, thirdTask, writer } from "@test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { pipelineId } from "@/components/pipelines/test-fixtures";
import { businessFunction, team } from "@/components/teams/test-fixtures";
import { TasksPage } from "../../../src/components/tasks/tasks-page";

const base = api(`/companies/${ids.company}`);
const tasksPath = `${base}/tasks`;
const routes = (items = [task(), secondTask(), thirdTask()]): MockRoute[] => [
  { path: /\/api\/v1\/companies\/[^/]+\/tasks(\?.*)?$/, body: { items, nextCursor: null } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

const rowOf = (identifier: string) => screen.getByRole("link", { name: new RegExp(identifier) });

describe("TasksPage", () => {
  it("shows a skeleton while loading, with the one primary button already there", () => {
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

  /** P9 rule 1: a row is a glyph, the title, a pill when stopped, the assignee's mark, the identifier and when it moved. */
  it("lists each task as one row: glyph, title, assignee, identifier, relative time", async () => {
    mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    const row = await screen.findByRole("link", { name: /ACME-1/ });
    expect(row).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(within(row).getByRole("img", { name: "Todo" })).toHaveAttribute("data-status", "todo");
    expect(within(row).getByText("Write the script")).toBeInTheDocument();
    expect(await within(row).findByRole("img", { name: "Wren Ito" })).toBeInTheDocument();
    expect(within(row).getByText("ACME-1").className).toContain("font-mono");
    expect(row.querySelector("time")).not.toBeNull();
    // No status or priority pills in a list, and no empty due-date column.
    expect(within(row).queryByText("Todo", { selector: "span" })).toBeNull();
    expect(within(row).queryByText("High", { selector: "span" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    // Rows sit under day dividers.
    expect(screen.getAllByRole("separator").length).toBeGreaterThan(0);
  });

  it("switches to the board, remembers it, and groups tasks by status", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    const first = renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: /ACME-1/ });
    await user.click(screen.getByRole("button", { name: "Board view" }));
    const todo = screen.getByRole("region", { name: "Todo" });
    expect(within(todo).getByRole("link", { name: /ACME-1/ })).toBeInTheDocument();
    // P5: a lane that holds tasks is open, Done included.
    expect(within(screen.getByRole("region", { name: "Done" })).getByRole("link", { name: /OPS-1/ })).toBeInTheDocument();
    expect(window.localStorage.getItem("flywheel-tasks-view")).toBe("board");
    first.unmount();

    mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    expect(await screen.findByRole("region", { name: "In review" })).toBeInTheDocument();
  });

  it("nests subtasks under their parent in the tree view", async () => {
    const user = userEvent.setup();
    mockFetch(routes([task(), { ...secondTask(), parentTaskId: ids.task1 }, thirdTask()]));
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: /ACME-1/ });
    await user.click(screen.getByRole("button", { name: "Tree view" }));
    const tree = screen.getByRole("tree");
    const items = within(tree).getAllByRole("treeitem");
    expect(items[0]).toHaveAttribute("aria-expanded", "true");
    expect(within(items[0] as HTMLElement).getByRole("link", { name: /ACME-2/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hide 1 subtask" }));
    expect(screen.queryByRole("link", { name: /ACME-2/ })).toBeNull();
  });

  /** UX fixes, Task 3 (item 1c): an old organization keeps its standing task. Nobody works it, so no view shows it. */
  it("leaves a function's standing task out of the tree and the list, and shows its children as roots", async () => {
    const user = userEvent.setup();
    const standing = { ...thirdTask(), title: "Build your own", status: "backlog" as const };
    mockFetch([
      { path: `${base}/business-functions`, body: { items: [businessFunction({ standingTaskId: standing.id })] } },
      ...routes([task(), { ...secondTask(), parentTaskId: standing.id }, standing]),
    ]);
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: /ACME-1/ });
    await waitFor(() => expect(screen.queryByText("Build your own")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Tree view" }));
    const tree = screen.getByRole("tree");
    expect(within(tree).getByRole("link", { name: /ACME-2/ })).toBeInTheDocument();
    expect(within(tree).queryByText("Build your own")).toBeNull();
  });

  it("sends the filters as the server's query string", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: /ACME-1/ });
    expect(calls.some((c) => c.url === tasksPath)).toBe(true);

    await user.click(screen.getByRole("button", { name: "Filters" }));
    await user.click(await screen.findByRole("checkbox", { name: "Todo" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo`)).toBe(true));
    expect(screen.getByRole("button", { name: /Filters/ })).toHaveTextContent("1");

    await user.click(screen.getByRole("combobox", { name: "Assignee" }));
    await user.click(await screen.findByRole("option", { name: /Wren Ito/ }));
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo&assignee=agent%3A${ids.writer}`)).toBe(true));

    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("searchbox", { name: "Search tasks" }), "script{Enter}");
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo&assignee=agent%3A${ids.writer}&q=script`)).toBe(true));
  });

  /** The quick view is the address, so a colleague can be sent to "the blocked ones". */
  it("fixes the statuses from the quick view in the URL", async () => {
    globalThis.__hosTestSearch = "view=active";
    const calls = mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo&status=in_progress&status=in_review&status=blocked`)).toBe(true));
    expect(screen.getByRole("link", { name: "Active" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Done" })).toHaveAttribute("href", "/?view=done");
  });

  it("creates a task from the dialog with the defaults the server expects", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "POST", path: tasksPath, body: task({ id: ids.task3, identifier: "ACME-3", title: "Edit the cut" }) }]);
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: /ACME-1/ });
    await user.click(screen.getByRole("button", { name: "Create task" }));
    const dialog = await screen.findByRole("dialog", { name: "Create task" });
    expect(within(dialog).getAllByRole("textbox")).toHaveLength(2);
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    await user.type(within(dialog).getByLabelText("Title"), "Edit the cut");
    await user.click(within(dialog).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("ACME-3 created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ title: "Edit the cut", description: "", priority: 0, assignee: null, parentTaskId: null, dueDate: null });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps team, priority, assignee, parent, and due date behind More and sends what is picked there", async () => {
    const user = userEvent.setup();
    const purchasing = team({ name: "Purchasing", slug: "purchasing", taskKey: "BUY" });
    const calls = mockFetch([
      ...routes(),
      { path: `${base}/teams`, body: { items: [purchasing] } },
      { method: "POST", path: tasksPath, body: task({ teamId: purchasing.id, identifier: "BUY-1", title: "Book the studio" }) },
    ]);
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: /ACME-1/ });
    await user.click(screen.getByRole("button", { name: "Create task" }));
    const dialog = await screen.findByRole("dialog", { name: "Create task" });
    await user.type(within(dialog).getByLabelText("Title"), "Book the studio");
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    for (const name of ["Team", "Priority", "Assignee"]) expect(within(dialog).getByRole("combobox", { name })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("combobox", { name: "Team" }));
    await user.click(await screen.findByRole("option", { name: "Purchasing" }));
    await user.click(within(dialog).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("BUY-1 created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ title: "Book the studio", description: "", priority: 0, assignee: null, teamId: purchasing.id, parentTaskId: null, dueDate: null });
  });

  it("lists the documents of the function of the assignee with their sizes, and sends the checked ones", async () => {
    const user = userEvent.setup();
    const guide = documentRow({ id: ids.document, ownerKind: "pipeline", ownerId: pipelineId, key: "style-guide", title: "Style guide", chars: 12000 });
    const facts = documentRow({ id: ids.document2, ownerKind: "pipeline", ownerId: pipelineId, key: "fact-sheet", title: "Fact sheet", chars: 800 });
    const calls = mockFetch([
      ...routes(),
      { path: `${base}/teams`, body: { items: [team({ agentIds: [ids.cmo] })] } },
      { path: `${base}/business-functions`, body: { items: [businessFunction({ pipelineId })] } },
      { path: `${base}/documents?ownerKind=pipeline&ownerId=${pipelineId}`, body: { items: [facts, guide] } },
      { method: "POST", path: tasksPath, body: thirdTask() },
    ]);
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: /ACME-1/ });
    await user.click(screen.getByRole("button", { name: "Create task" }));
    const dialog = await screen.findByRole("dialog", { name: "Create task" });
    await user.type(within(dialog).getByLabelText("Title"), "Book the studio");
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    // No assignee, so no function, so no field.
    expect(within(dialog).queryByRole("group", { name: "Documents" })).toBeNull();
    await user.click(within(dialog).getByRole("combobox", { name: "Assignee" }));
    await user.click(await screen.findByRole("option", { name: new RegExp(cmo().name) }));
    const documents = await within(dialog).findByRole("group", { name: "Documents" });
    expect(await within(documents).findByRole("checkbox", { name: "Style guide" })).toHaveAccessibleDescription("12,000 characters");
    await user.click(within(documents).getByRole("checkbox", { name: "Style guide" }));
    await user.click(within(dialog).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ assignee: { kind: "agent", id: ids.cmo }, documentIds: [guide.id] }));
  });

  it("shows no field Documents when the assignee is in no team with a business function", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(), { path: `${base}/teams`, body: { items: [team({ agentIds: [ids.cmo] })] } }, { path: `${base}/business-functions`, body: { items: [businessFunction({ pipelineId })] } }]);
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: /ACME-1/ });
    await user.click(screen.getByRole("button", { name: "Create task" }));
    const dialog = await screen.findByRole("dialog", { name: "Create task" });
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Assignee" }));
    await user.click(await screen.findByRole("option", { name: new RegExp(writer().name) }));
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: "Assignee" })).toHaveTextContent(writer().name));
    expect(within(dialog).queryByRole("group", { name: "Documents" })).toBeNull();
  });

  /** P9 rule 4: a stop is a pill and a duration in a list; the sentence is the row's title and lives on the task. */
  it("marks a stopped task with the kind of stop, and keeps the sentence for the task page", async () => {
    mockFetch(routes([task({ blockedReason: blocked("dependency", { blocker: "ACME-9" }) }), secondTask()]));
    renderWithProviders(<TasksPage />, { company: company() });
    const row = await screen.findByRole("link", { name: /ACME-1/ });
    expect(within(row).getByText("Waiting on ACME-9")).toBeInTheDocument();
    expect(row).toHaveAttribute("title", "Blocked by ACME-9 until it is done.");
    expect(within(row).queryByRole("status")).toBeNull();
    expect(within(rowOf("ACME-2")).queryByText(/Waiting/)).toBeNull();
  });

  /** P9b: the card is the row turned sideways — the pill, not the sentence; the sentence is the card's title and on the task. */
  it("puts the pill on the board card, the sentence in its title, and folds the empty lanes", async () => {
    window.localStorage.setItem("flywheel-tasks-view", "board");
    mockFetch(routes([task({ blockedReason: blocked("slot_full", { agent: "Wren Ito" }) })]));
    renderWithProviders(<TasksPage />, { company: company() });
    const todo = await screen.findByRole("region", { name: "Todo" });
    const card = within(todo).getByRole("link", { name: /ACME-1/ });
    /**
     * The card already names its assignee underneath, and the busy agent is that same agent, so the chip said
     * the name twice: "Agent Memory Research A…" over "Agent Memory Research Analyst". It says what is true of
     * this card instead, which fits in a 260px column whole.
     */
    expect(within(card).getByText("Busy on another task")).toBeInTheDocument();
    expect(within(card).queryByText(/Wren Ito is busy/)).toBeNull();
    expect(card).toHaveAttribute("title", "Wren Ito is busy with another task; this one is queued behind it.");
    expect(within(todo).queryByText(/is busy with another task/)).toBeNull();
    expect(screen.queryByRole("region", { name: "Blocked" })).toBeNull();
    expect(screen.getByRole("button", { name: "Blocked: 0" })).toBeInTheDocument();
  });

  /** A different agent holding the slot is news, so the chip names them. */
  it("names the agent on the board card when the one that is busy is not this card's assignee", async () => {
    window.localStorage.setItem("flywheel-tasks-view", "board");
    mockFetch(routes([task({ blockedReason: blocked("slot_full", { agent: "Someone Else" }) })]));
    renderWithProviders(<TasksPage />, { company: company() });
    const todo = await screen.findByRole("region", { name: "Todo" });
    expect(within(within(todo).getByRole("link", { name: /ACME-1/ })).getByText("Someone Else is busy")).toBeInTheDocument();
  });

  /** P5: the Done lane folded while it held 6 tasks. Only an empty lane folds, and it opens on a click. */
  it("folds only the empty lanes, and keeps Done open while it holds tasks", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("flywheel-tasks-view", "board");
    mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    expect(await screen.findByRole("region", { name: "Todo" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Done" })).getByRole("link", { name: /OPS-1/ })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Cancelled" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Cancelled: / }));
    expect(screen.getByRole("region", { name: "Cancelled" })).toBeInTheDocument();
  });

  it("folds the quiet lanes from the toolbar and remembers it", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("flywheel-tasks-view", "board");
    mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("region", { name: "Todo" });
    await user.click(screen.getByRole("button", { name: "Fold the quiet lanes" }));
    expect(screen.queryByRole("region", { name: "Todo" })).toBeNull();
    expect(screen.getByRole("region", { name: "In review" })).toBeInTheDocument();
    expect(window.localStorage.getItem("flywheel-tasks-board-lanes")).toBe("warm");
  });
});
