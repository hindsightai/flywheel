import type { Task, TaskListItem, TaskWorkProduct, WaitingQuestion } from "@hindsightai/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, liveRunItem, me, taskSummary } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { routineRun, teamIds, teamRoutes, waitingGroup, waitingQuestion, workProduct as task } from "@/components/teams/test-fixtures";
import { TaskBoardPage } from "../../../src/components/teams/task-board-page";

/** The queue holds a request on each of these tasks. A test that names no queue gets an empty one. */
const queueOf = (owed: readonly Task[], kind: WaitingQuestion["kind"] = "confirmation") => [
  waitingGroup({
    questions: owed.map((item, index) => waitingQuestion({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c${String(index).padStart(2, "0")}`, kind, taskId: item.id, taskIdentifier: item.identifier, taskTitle: item.title })),
  }),
];

const livePath = api(`/companies/${ids.company}/runs/live`);

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}, live: MockRoute["body"] = { items: [] }) => [
  { path: api("/me"), body: me() },
  { path: livePath, body: live },
  ...teamRoutes({ groups: queueOf([]), ...extra }),
];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}, more: MockRoute[] = [], live: MockRoute["body"] = { items: [] }) => {
  const calls = mockFetch([...more, ...routes(extra, live)]);
  return { calls, ...renderWithProviders(<TaskBoardPage teamSlug="video-production" />, { company: company() }) };
};

const article: TaskWorkProduct = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01", title: "Ford Model T in 60 seconds", typeLabel: "Short video", stageId: null, stageName: "Working" };

/** A task as the list read answers it. The fixture task is open in `todo`. */
const item = (overrides: Partial<TaskListItem> = {}): TaskListItem => ({ ...task(), workProduct: null, waitsOnPerson: false, goal: null, ...overrides });

const second = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", title: "Script for the LEGO video" };
const third = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f34", identifier: "MEDA-390", title: "Approve the LEGO video" };

/** The drag payload a browser would carry: the card's id under the board's own type. */
const transfer = (id: string) => ({ setData: () => {}, getData: () => id, types: ["application/x-flywheel-task"], effectAllowed: "move", dropEffect: "move" });

const dropOn = async (region: string) => {
  const card = await screen.findByTestId("board-card");
  const target = screen.getByRole("region", { name: region });
  const dataTransfer = transfer(task().id);
  fireEvent.dragStart(card, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
};

const patchPath = (taskId: string) => api(`/companies/${ids.company}/tasks/${taskId}`);
const column = (name: string) => screen.getByRole("region", { name });

describe("TaskBoardPage", () => {
  it("requests the team's cards from local midnight and skips the historical list", async () => {
    const { calls } = render({}, [{
      path: /\/tasks\/board\?/,
      body: (_: unknown, url: string) => new URL(url, "http://localhost").searchParams.has("cursor")
        ? { items: [item({ ...second })], nextCursor: null }
        : { items: [item()], nextCursor: "next-page" },
    }]);
    expect(await screen.findAllByTestId("board-card")).toHaveLength(2);
    const urls = calls.map(call => new URL(call.url, "http://localhost"));
    expect(urls.filter(url => url.pathname.endsWith("/tasks/board")).map(url => url.searchParams.get("cursor"))).toEqual([null, "next-page"]);
    const board = urls.find(url => url.pathname.endsWith("/tasks/board"));
    expect(board?.searchParams.get("teamId")).toBe(teamIds.video);
    expect(new Date(board!.searchParams.get("since")!).getHours()).toBe(0);
    expect(urls.some(url => url.pathname.endsWith("/tasks"))).toBe(false);
  });

  it("creates an unassigned task for the team shown on the board", async () => {
    const user = userEvent.setup();
    const { calls } = render({}, [{ method: "POST", path: api(`/companies/${ids.company}/tasks`), body: task({ identifier: "VIDEO-1", teamId: teamIds.video }) }]);
    await user.click(await screen.findByRole("button", { name: "Create task" }));
    const dialog = screen.getByRole("dialog", { name: "Create task" });
    await user.type(within(dialog).getByLabelText("Title"), "Review the launch schedule");
    await user.click(within(dialog).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({ title: "Review the launch schedule", teamId: teamIds.video, assignee: null });
  });

  it("shows the scheduled release separately from uploads that need verification", async () => {
    const wait = { policyId: ids.writer, evidenceType: "dispatch", revisionId: ids.cmo, observationId: null, ownerId: ids.writer, waitsOnBoss: false };
    render({ tasks: [
      item({ status: "todo", finalStageWait: { ...wait, nextCheckAt: "2099-12-04T17:00:00Z" } }),
      item({ ...second, status: "in_progress", finalStageWait: { ...wait, nextCheckAt: null } }),
    ] });
    expect(await within(await screen.findByRole("region", { name: "Scheduled" })).findByText(/Next verification · Dec 4, 2099/)).toBeVisible();
    expect(within(column("In progress")).getByText("Waiting for delivery verification")).toBeVisible();
  });

  /** Spec 2026-11-03, section 4: six status columns, the same in every team. */
  it("draws the six status columns, with each task in the column of its status", async () => {
    render({
      tasks: [
        item({ status: "in_progress" }),
        item({ ...second, status: "in_review", waitsOnPerson: false }),
        item({ ...third, status: "in_review", waitsOnPerson: true }),
        item({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f35", identifier: "MEDA-391", title: "Old done task", status: "done", completedAt: "2026-10-01T09:00:00.000Z" }),
      ],
    });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((one) => within(one).getByRole("heading").textContent)).toEqual(["Scheduled", "To do", "In progress", "In review", "Waiting on you", "Blocked", "Done today"]);
    expect(await within(column("In progress")).findByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(within(column("In review")).getByText(second.title)).toBeInTheDocument();
    expect(within(column("Waiting on you")).getByText(third.title)).toBeInTheDocument();
    // A task done before today is off the board.
    expect(screen.queryByText("Old done task")).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "3 tasks are open" })).toBeInTheDocument();
  });

  /** PRD 4.4 and AC 10: the Scheduled column lists each planned task with its day and its goal. */
  it("lists scheduled work with its day and its goal, says when the goal waits, and takes no drop", async () => {
    const goal = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f40", measureKey: "readers", target: 200, endOn: "2026-12-31", proposed: true };
    render({ tasks: [item({ ...second, status: "scheduled", startsAt: "2026-11-21T09:00:00.000Z", goal }), item({ ...third, status: "scheduled", startsAt: "2026-11-28T09:00:00.000Z", goal: { ...goal, proposed: false } })] });
    const scheduled = await screen.findByRole("region", { name: "Scheduled" });
    expect(within(scheduled).getByText("Planned work. The team starts each item on its day.")).toBeInTheDocument();
    const first = within(scheduled).getByText(second.title).closest("li")!;
    expect(within(first).getByText("Starts Nov 21, 2026")).toBeInTheDocument();
    expect(within(first).getByText("Goal: readers to 200 by Dec 31, 2026")).toBeInTheDocument();
    expect(within(first).getByText("Waits for the goal's approval.")).toBeInTheDocument();
    const later = within(scheduled).getByText(third.title).closest("li")!;
    expect(within(later).queryByText("Waits for the goal's approval.")).toBeNull();
    // A person schedules from the task's day field, so the column takes no drop.
    expect(scheduled).toHaveAttribute("data-drop-target", "false");
  });

  it("names the work product on each card, and says One-off for a task with none", async () => {
    render({ tasks: [item({ workProduct: article }), item({ ...second })] });
    const cards = await screen.findAllByTestId("board-card");
    const ford = cards.find((card) => within(card).queryByText("Fact sheet for the Ford video"))!;
    expect(within(ford).getByRole("link", { name: /Ford Model T in 60 seconds/ })).toHaveAttribute("href", `/c/acme/work/${article.id}`);
    expect(within(ford).getByTestId("type-chip")).toHaveTextContent("Short video");
    const lego = cards.find((card) => within(card).queryByText(second.title))!;
    expect(within(lego).getByText("One-off")).toBeInTheDocument();
  });

  it("opens the task from the card's title", async () => {
    render({ tasks: [item()] });
    const card = await screen.findByTestId("board-card");
    expect(within(card).getByRole("link", { name: "Fact sheet for the Ford video" })).toHaveAttribute("href", `/c/acme/tasks/${task().identifier}`);
  });

  it("filters by work product type and by One-off, with a chip per type the tasks name", async () => {
    render({ tasks: [item({ workProduct: article }), item({ ...second })] });
    expect(await screen.findByText(second.title)).toBeInTheDocument();
    const chips = within(screen.getByRole("group", { name: "Filter the tasks" })).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual(["All 2", "Short video 1", "One-off 1"]);
    await userEvent.click(screen.getByRole("button", { name: /One-off/ }));
    expect(screen.queryByText("Fact sheet for the Ford video")).toBeNull();
    expect(screen.getByText(second.title)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Short video/ }));
    expect(screen.getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(screen.queryByText(second.title)).toBeNull();
  });

  it("pulses on a card whose task has a running run, and counts it in the heading", async () => {
    render({ tasks: [item({ status: "in_progress" })] }, [], { items: [liveRunItem({ task: taskSummary(task({ status: "in_progress" })) })] });
    expect(await screen.findByText("1 is being worked now. 0 wait on you. 0 are blocked.")).toBeInTheDocument();
    expect(within(await screen.findByTestId("board-card")).getByText("now")).toBeInTheDocument();
  });

  /** A drag sets the status through the task patch. */
  it("sets the status of a dropped card, and keeps it in its new column until the list agrees", async () => {
    const { calls } = render({ tasks: [item()] }, [{ method: "PATCH", path: patchPath(task().id), status: 200, body: task({ status: "in_progress" }) }]);
    await dropOn("In progress");
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ status: "in_progress" }));
    // The refetch is the second read of the list. The mock still answers To do, so the list has not caught up.
    await waitFor(() => expect(calls.filter((call) => call.method === "GET" && call.url.includes(`/tasks/board?teamId=${teamIds.video}&`)).length).toBeGreaterThan(1));
    expect(within(column("In progress")).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
  });

  it("puts a card back when the patch fails", async () => {
    render({ tasks: [item()] }, [{ method: "PATCH", path: patchPath(task().id), status: 500, body: apiError("internal", "The patch failed.") }]);
    await dropOn("Done today");
    await waitFor(() => expect(within(column("To do")).getByText("Fact sheet for the Ford video")).toBeInTheDocument());
  });

  /** Only a request to a person puts a task in Waiting on you. */
  it("refuses a drop on Waiting on you", async () => {
    const { calls } = render({ tasks: [item()] });
    await dropOn("Waiting on you");
    expect(column("Waiting on you")).toHaveAttribute("data-drop-target", "false");
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  /** The mock's "Task list": one row per task, grouped by column. */
  it("lists the tasks grouped by column, with the ID, the task, what it is part of, the assignee and the time", async () => {
    render({ tasks: [item({ status: "in_progress", workProduct: article, assignee: { kind: "agent", id: ids.cmo } }), item({ ...third, status: "in_review", waitsOnPerson: true })] });
    expect(await screen.findAllByTestId("board-card")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "List" }));
    const list = screen.getByTestId("task-list");
    expect(within(list).getAllByTestId("list-group").map((group) => group.getAttribute("data-list-group"))).toEqual(["in_progress", "waiting"]);
    const rows = within(list).getAllByTestId("list-row");
    expect(rows[0]).toHaveTextContent(task().identifier);
    expect(within(rows[0]!).getByRole("link", { name: "Fact sheet for the Ford video" })).toHaveAttribute("href", `/c/acme/tasks/${task().identifier}`);
    expect(within(rows[0]!).getByTestId("part-of")).toHaveTextContent("Short video");
    expect(await within(rows[0]!).findByText("Casey Morgan")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("One-off")).toBeInTheDocument();
  });

  it("groups the cards by agent on request, with a column for nobody", async () => {
    render({ tasks: [item({ assignee: { kind: "agent", id: ids.cmo } }), item({ ...second, assignee: null })] });
    expect(await screen.findByText(second.title)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "By agent" }));
    const columns = screen.getAllByRole("region");
    expect(columns.map((one) => within(one).getByRole("heading").textContent)).toEqual(["Casey Morgan", "Nobody"]);
    expect(within(column("Casey Morgan")).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(within(column("Nobody")).getByText(second.title)).toBeInTheDocument();
  });

  it("names the view it shows, with the current one pressed", async () => {
    render({ tasks: [item()] });
    const board = await screen.findByRole("button", { name: "Board" });
    const list = screen.getByRole("button", { name: "List" });
    expect(board).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(list);
    expect(board).toHaveAttribute("aria-pressed", "false");
    expect(list).toHaveAttribute("aria-pressed", "true");
  });

  it("names what the person owes and the earlier task a waiting card comes after", async () => {
    const owed = item({ status: "in_progress" });
    const waits = item({ ...second, status: "blocked", blockedReason: { code: "dependency", params: { agent: "Team lead", blocker: "PLANFR-7" }, since: "2026-10-30T09:00:00.000Z" } });
    render({ tasks: [owed, waits], groups: queueOf([owed], "questions") });
    expect(await screen.findByText(second.title)).toBeInTheDocument();
    expect(await within(column("In progress")).findByText("Decide")).toBeInTheDocument();
    expect(within(column("To do")).getByText("After PLANFR-7")).toBeInTheDocument();
  });

  it("says why a blocked card is blocked, in the agent's first sentence", async () => {
    render({ tasks: [item({ status: "blocked", assignee: { kind: "agent", id: ids.cmo }, blockedReason: { code: "agent_blocked", params: { detail: "The Zep pricing page needs a sign-in. I cannot read it." }, since: "2026-10-30T09:00:00.000Z" } })] });
    expect(await screen.findByText("The Zep pricing page needs a sign-in.")).toBeInTheDocument();
    expect(within(column("Blocked")).getByText("The Zep pricing page needs a sign-in.")).toBeInTheDocument();
  });

  it("draws a routine's task as a card that names the routine, and the Routine chip shows only those", async () => {
    const run = routineRun({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fd2", taskId: second.id, taskIdentifier: second.identifier, createdAt: new Date().toISOString() });
    render({ tasks: [item(), item({ ...second, routineRunId: run.id })], runs: [run] });
    const card = (await screen.findByText(second.title)).closest("[data-testid='board-card']") as HTMLElement;
    expect(within(card).getByText("Routine")).toBeInTheDocument();
    expect(within(card).getByText("Daily start")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Routine/ }));
    expect(screen.getAllByTestId("board-card")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: /^One-off/ }));
    expect(screen.queryByText(second.title)).toBeNull();
  });

  it("keeps a task cancelled today in Done today, marked Cancelled, and leaves out one cancelled before today", async () => {
    render({
      tasks: [
        item({ ...second, status: "cancelled", updatedAt: new Date().toISOString() }),
        item({ ...third, status: "cancelled", updatedAt: "2026-10-20T09:00:00.000Z" }),
      ],
    });
    await screen.findByText(second.title);
    const done = column("Done today");
    expect(within(done).getByText(second.title)).toBeInTheDocument();
    expect(within(done).getByText("Cancelled", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText(third.title)).toBeNull();
  });

  it("gives one line for a routine firing today that made no task, and none for a firing that made one", async () => {
    render({
      runs: [
        routineRun({ outcome: "skipped", detail: "The last one it made (MEDA-1) is still open.", createdAt: new Date().toISOString() }),
        routineRun({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fd3", taskId: second.id, taskIdentifier: second.identifier, createdAt: new Date().toISOString() }),
        routineRun({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fd4", outcome: "skipped", createdAt: "2026-10-20T09:00:00.000Z" }),
      ],
    });
    const skips = await screen.findByTestId("routine-skips");
    expect(within(skips).getAllByRole("listitem")).toHaveLength(1);
    expect(within(skips).getByText(/^Daily start skipped at .+: The last one it made \(MEDA-1\) is still open\.$/)).toBeInTheDocument();
  });
});
