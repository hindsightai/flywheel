import type { Task, WaitingQuestion } from "@hindsight-os/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { pipeline, stageIds } from "@/components/pipelines/test-fixtures";
import { agent, api, company, ids, me } from "@/test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, deliverable, deliverableType, functionTasksPath, oneOfEach, routineRun, stagedFunction, teamRoutes, waitingGroup, waitingQuestion, workProduct } from "@/components/teams/test-fixtures";
import { TaskBoardPage } from "./task-board-page";

/** The queue holds a request on each of these tasks. A test that names no queue gets an empty one. */
const queueOf = (owed: readonly Task[], kind: WaitingQuestion["kind"] = "confirmation") => [
  waitingGroup({
    questions: owed.map((item, index) => waitingQuestion({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c${String(index).padStart(2, "0")}`, kind, taskId: item.id, taskIdentifier: item.identifier, taskTitle: item.title })),
  }),
];

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes({ functions: [stagedFunction()], groups: queueOf([]), ...extra })];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}, more: MockRoute[] = []) => {
  const calls = mockFetch([...more, ...routes(extra)]);
  return { calls, ...renderWithProviders(<TaskBoardPage teamSlug="video-production" />, { company: company() }) };
};

/** An open task. `workProduct` is open already, so this names what the board is about. */
const open = workProduct;

/** The drag payload a browser would carry: the card's id under the board's own type. */
const transfer = (id: string) => ({ setData: () => {}, getData: () => id, types: ["application/x-hos-task"], effectAllowed: "move", dropEffect: "move" });

/** A task in Triage. The function draws an edge from Triage to Working. */
const inTriage = () => open({ stageId: stageIds.triage });

const dropOn = async (region: string) => {
  const card = await screen.findByTestId("board-card");
  const target = screen.getByRole("region", { name: region });
  const dataTransfer = transfer(workProduct().id);
  fireEvent.dragStart(card, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
};

/** A task an agent stopped on, with the sentence it wrote. */
const stopped = (overrides: Partial<Task> = {}) => open({ status: "blocked", assignee: { kind: "agent", id: ids.cmo }, blockedReason: { code: "agent_blocked", params: { detail: "No competitors named." }, since: "2026-10-30T09:00:00.000Z" }, ...overrides });

const movePath = (taskId: string) => api(`/companies/${ids.company}/tasks/${taskId}/move`);

describe("TaskBoardPage", () => {
  it("draws one column per stage of the function's pipeline, in the drawn order", async () => {
    render({ tasks: [open({ stageId: stageIds.working })] });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Triage", "Working", "Done"]);
  });

  /** Part 1: an optional setup task has no assignee. It is under "Ways to do better", not on the board. */
  it("leaves an optional setup task off the board", async () => {
    const connect = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9d01", identifier: "MEDA-420", title: "Connect Search Console", setupSlotKey: "search-console", setupOptional: true });
    render({ functions: [stagedFunction({ status: "setting_up" })], tasks: [open(), connect] });
    expect(await screen.findByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(screen.getAllByTestId("board-card")).toHaveLength(1);
    expect(screen.queryByText("Connect Search Console")).toBeNull();
  });

  it("draws the four setup lanes while the function sets up", async () => {
    render({ functions: [stagedFunction({ status: "setting_up" })], tasks: [open()], groups: queueOf([open()]) });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Blocked", "Waiting on you", "An agent is on it", "Settled"]);
    expect(within(screen.getByRole("region", { name: "Waiting on you" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
  });

  /** A function that sets up has no pipeline yet. The four lanes do not need one. */
  it("draws the setup lanes for a function with no pipeline", async () => {
    render({ functions: [businessFunction({ status: "setting_up" })], tasks: [open({ status: "in_progress", assignee: { kind: "agent", id: ids.cmo } })] });
    expect(await screen.findByRole("region", { name: "An agent is on it" })).toBeInTheDocument();
  });

  it("puts an open task in the column of the stage it sits in", async () => {
    render({ tasks: [open({ stageId: stageIds.working })] });
    const column = await screen.findByTestId("task-board").then(() => screen.getByRole("region", { name: "Working" }));
    expect(within(column).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Triage" })).getByText("Empty.")).toBeInTheDocument();
  });

  /** The mock has no column for what the person owes. An owed task stays in its stage, and its card says what is owed. */
  it("keeps what the person owes in its stage, with the verb on the card", async () => {
    render({ tasks: [open({ stageId: stageIds.working })], groups: queueOf([open()], "questions") });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Triage", "Working", "Done"]);
    expect(within(screen.getByRole("region", { name: "Working" })).getByText("Decide")).toBeInTheDocument();
  });

  /** A done task stays in its last column. The drafts of Plan From A Brief 2 left the board when they finished. */
  it("keeps a done task on the board in the column it finished in", async () => {
    render({ functions: [businessFunction()], tasks: [deliverable({ stageId: null, completedAt: "2026-01-01T09:00:00.000Z" }), open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", title: "Script for the LEGO video", status: "done", completedAt: "2026-01-02T09:00:00.000Z", stageId: null })] });
    const done = await screen.findByRole("region", { name: "Done" });
    expect(within(done).getByText("Ford's $5 day came with home inspectors")).toBeInTheDocument();
    expect(within(done).getByText("Script for the LEGO video")).toBeInTheDocument();
  });

  /** A function with no stages shows the task statuses. Nothing is invented. */
  it("draws the four status columns for a function with no stages, and puts each task under its status", async () => {
    const made = open({ stageId: null, title: "Letta battlecard", status: "in_progress" });
    const held = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: null, status: "in_review", completedAt: null, title: "Zep battlecard" });
    const queued = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f34", identifier: "MEDA-390", stageId: null, status: "backlog", title: "Mem0 battlecard" });
    const published = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", identifier: "MEDA-391", stageId: null, title: "Cognee battlecard", completedAt: new Date().toISOString() });
    const dropped = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f37", identifier: "MEDA-392", stageId: null, status: "cancelled", title: "Old card" });
    render({ functions: [businessFunction()], tasks: [made, held, queued, published, dropped], groups: queueOf([held], "approve") });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["To do", "In progress", "In review", "Done"]);
    expect(within(screen.getByRole("region", { name: "To do" })).getByText("Mem0 battlecard")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "In progress" })).getByText("Letta battlecard")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "In review" })).getByText("Zep battlecard")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Done" })).getByText("Cognee battlecard")).toBeInTheDocument();
    expect(screen.queryByText("Old card")).toBeNull();
  });

  it("keeps a done card in Done while a newer version of it is made", async () => {
    const card = deliverableType({ fields: [{ name: "competitor", kind: "text", required: true, identity: true, choice: false }] });
    const published = deliverable({ stageId: null, title: "Zep battlecard, 2026-10-29", fields: { competitor: "Zep" }, completedAt: new Date().toISOString() });
    const making = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: null, title: "Zep battlecard, 2026-10-30", fields: { competitor: "Zep" }, status: "in_progress", completedAt: null });
    render({ functions: [businessFunction({ deliverableTypes: [card] })], tasks: [published, making] });
    expect(within(await screen.findByRole("region", { name: "Done" })).getByText("Zep battlecard, 2026-10-29")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "In progress" })).getByText("Zep battlecard, 2026-10-30")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "1 task is open" })).toBeInTheDocument();
  });

  /** Item 1: the filters said "Deliverables 0" and "Work products 10". The chips count what the columns hold. */
  it("has the chips All work, Waiting on you and Blocked, each counting the cards the columns hold", async () => {
    const waits = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", title: "Script for the LEGO video", status: "blocked", blockedReason: { code: "dependency", params: { agent: "Writer", blocker: "MEDA-388" }, since: "2026-10-30T09:00:00.000Z" } });
    render({ functions: [businessFunction()], tasks: [stopped({ stageId: null }), waits, open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f34", identifier: "MEDA-390", title: "Notes", status: "done", stageId: null })], groups: queueOf([waits]) });
    const chips = await screen.findByRole("group", { name: "Filter the board" });
    expect(within(chips).getAllByRole("button").map((chip) => chip.textContent)).toEqual(["All work 3", "Waiting on you 1", "Blocked 1"]);
    expect(screen.getAllByTestId("board-card")).toHaveLength(3);
  });

  /** Item 1a: PLANFR-8 waited for its busy checker and PLANFR-10 waited for PLANFR-7. Neither is blocked. */
  it("names the earlier task a card waits for, and calls neither a queued card nor a waiting card blocked", async () => {
    const queued = open({ status: "todo", blockedReason: { code: "slot_full", params: { agent: "Evidence checker" }, since: "2026-10-30T09:00:00.000Z" }, stageId: null });
    const waits = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "PLANFR-10", title: "Prepare the Mem0 battlecard for approval", status: "blocked", blockedReason: { code: "dependency", params: { agent: "Team lead", blocker: "PLANFR-7" }, since: "2026-10-30T09:00:00.000Z" }, stageId: null });
    render({ functions: [businessFunction()], tasks: [queued, waits] });
    const todo = await screen.findByRole("region", { name: "To do" });
    expect(within(todo).getAllByTestId("board-card")).toHaveLength(2);
    expect(within(todo).getByText("After PLANFR-7")).toBeInTheDocument();
    expect(within(todo).queryByText("Blocked")).toBeNull();
    expect(screen.getByRole("button", { name: /Blocked/ })).toHaveTextContent("0");
  });

  /** The speed check of 2026-11-02, F2: SPEEDC-7 waited on 4, 5 and 6, and its card named only SPEEDC-4. */
  it("names every task a card waits for, up to three, then says how many more", async () => {
    const waitsOn = (id: string, identifier: string, blocker: string) =>
      open({ id, identifier, title: identifier, status: "blocked", blockedReason: { code: "dependency", params: { agent: "Reviewer", blocker }, since: "2026-10-30T09:00:00.000Z" }, stageId: null });
    render({
      functions: [businessFunction()],
      tasks: [
        waitsOn("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f61", "SPEEDC-7", "SPEEDC-4, SPEEDC-5, SPEEDC-6"),
        waitsOn("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f62", "SPEEDC-8", "SPEEDC-4, SPEEDC-5"),
        waitsOn("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f63", "SPEEDC-3", "SPEEDC-4, SPEEDC-5, SPEEDC-6, SPEEDC-7, SPEEDC-8"),
      ],
    });
    const todo = await screen.findByRole("region", { name: "To do" });
    expect(within(todo).getByText("After SPEEDC-4, SPEEDC-5 and SPEEDC-6")).toBeInTheDocument();
    expect(within(todo).getByText("After SPEEDC-4 and SPEEDC-5")).toBeInTheDocument();
    expect(within(todo).getByText("After SPEEDC-4, SPEEDC-5, SPEEDC-6 and 2 more")).toBeInTheDocument();
  });

  /** Item 1c: the standing task is a container. Nobody works it, so no view of the board shows it. */
  it("leaves the function's standing task off the lanes, the agent lanes and the tree", async () => {
    const standing = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f50", identifier: "MEDA-1", title: "Build your own", status: "backlog", stageId: null, assignee: null });
    const child = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f51", identifier: "MEDA-2", title: "Mem0 battlecard", parentTaskId: standing.id, stageId: null });
    render({ functions: [businessFunction({ standingTaskId: standing.id })], tasks: [standing, child] });
    expect(await screen.findByText("Mem0 battlecard")).toBeInTheDocument();
    expect(screen.queryByText("Build your own")).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "1 task is open" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "By agent" }));
    expect(screen.queryByText("Build your own")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "All tasks" }));
    expect(within(screen.getByRole("tree")).getByText("Mem0 battlecard")).toBeInTheDocument();
    expect(screen.queryByText("Build your own")).toBeNull();
  });

  /** The By agent view and the All tasks tree say the same thing about one task: the same glyph, the same words. */
  it("gives a card and its tree row the same glyph and the same words", async () => {
    const waits = open({ status: "blocked", blockedReason: { code: "dependency", params: { agent: "Team lead", blocker: "PLANFR-7" }, since: "2026-10-30T09:00:00.000Z" }, stageId: null, assignee: { kind: "agent", id: ids.cmo } });
    render({ functions: [businessFunction()], tasks: [waits] });
    await userEvent.click(await screen.findByRole("button", { name: "By agent" }));
    const card = await screen.findByTestId("board-card");
    expect(within(card).getByRole("img", { name: "Todo" })).toHaveAttribute("data-status", "todo");
    expect(within(card).getByText("After PLANFR-7")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "All tasks" }));
    const row = within(screen.getByRole("tree")).getAllByRole("treeitem")[0]!;
    expect(within(row).getByRole("img", { name: "Todo" })).toHaveAttribute("data-status", "todo");
    expect(within(row).getByText("After PLANFR-7")).toBeInTheDocument();
    expect(within(row).queryByText(/Waiting on/)).toBeNull();
  });

  it("makes one card of two versions of one competitor's card, and says so", async () => {
    const card = deliverableType({ fields: [{ name: "competitor", kind: "text", required: true, identity: true, choice: false }] });
    const first = deliverable({ stageId: null, title: "Zep battlecard, 2026-10-29", fields: { competitor: "Zep" }, status: "in_progress", completedAt: null });
    const second = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: null, title: "Zep battlecard, 2026-10-30", fields: { competitor: "Zep" }, status: "in_progress", completedAt: null, createdAt: new Date().toISOString() });
    render({ functions: [stagedFunction({ deliverableTypes: [card] })], tasks: [first, second] });
    const cards = await screen.findAllByTestId("board-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByText("Zep battlecard, 2026-10-30")).toBeInTheDocument();
    expect(within(cards[0]!).getByText("2 versions")).toBeInTheDocument();
  });

  it("filters to the tasks that wait on a person", async () => {
    render({ tasks: [open(), open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", title: "Script for the LEGO video" })], groups: queueOf([open()], "questions") });
    expect(await screen.findByText("Script for the LEGO video")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Waiting on you/ }));
    expect(screen.getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(screen.queryByText("Script for the LEGO video")).toBeNull();
  });

  /** The rail, the team tile, the board chip and the overview all say 2 for this queue. */
  it("counts the queue on the waiting chip: a held deliverable and a question's card, and no sent-back card", async () => {
    render({ functions: [businessFunction()], ...oneOfEach() });
    expect(await screen.findByText("Letta battlecard")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Waiting on you/ })).toHaveTextContent("2");
    await userEvent.click(screen.getByRole("button", { name: /Waiting on you/ }));
    expect(screen.getByText("Mem0 battlecard")).toBeInTheDocument();
    expect(screen.getByText("Read the Zep pages")).toBeInTheDocument();
    expect(screen.queryByText("Letta battlecard")).toBeNull();
  });

  it("says a task waits on a person, and on which verb", async () => {
    render({ tasks: [open()], groups: queueOf([open()], "questions") });
    expect(await screen.findByText("Decide")).toBeInTheDocument();
  });

  it("puts the agent's face on a card, and the sentence it stopped on", async () => {
    render({ tasks: [stopped({ stageId: stageIds.working })] });
    const card = await screen.findByTestId("board-card");
    expect(within(card).getByRole("img", { name: "Casey Morgan" })).toBeInTheDocument();
    expect(within(card).getByText("No competitors named.")).toBeInTheDocument();
  });

  it("names the agent the task is assigned to", async () => {
    render({ tasks: [open({ stageId: stageIds.working, status: "in_progress", assignee: { kind: "agent", id: ids.cmo } })], agents: [agent({ name: "Writer" })] });
    const card = await screen.findByTestId("board-card");
    expect(await within(card).findByText("Writer")).toBeInTheDocument();
  });

  it("shows the first sentence of a blocked task on its card, and counts the card as blocked", async () => {
    render({ tasks: [stopped({ stageId: stageIds.working, blockedReason: { code: "agent_blocked", params: { detail: "The Zep pricing page needs a sign-in. I cannot read it." }, since: "2026-10-30T09:00:00.000Z" } })] });
    const card = await screen.findByTestId("board-card");
    expect(within(card).getByText("The Zep pricing page needs a sign-in.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Blocked/ })).toHaveTextContent("1");
  });

  it("leaves the holder slot empty on a card with nobody assigned", async () => {
    render({ tasks: [open({ stageId: stageIds.working, assignee: null })] });
    const card = await screen.findByTestId("board-card");
    expect(within(card).queryByText("Nobody has it")).toBeNull();
    // The one image is the status glyph. No face.
    expect(within(card).getAllByRole("img").map((img) => img.getAttribute("data-status"))).toEqual(["todo"]);
  });

  it("moves a card to the next stage on drop, along the edge the function draws", async () => {
    const item = inTriage();
    const { calls } = render({ tasks: [item] }, [{ method: "POST", path: movePath(item.id), status: 200, body: open({ stageId: stageIds.working }) }]);
    await dropOn("Working");
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/tasks/${item.id}/move`))).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ stageId: stageIds.working, note: "" });
  });

  /** A task in no stage enters the first stage. The server refuses every other move. */
  it("lets a task in no stage enter the first stage, and no other", async () => {
    const item = open({ stageId: null });
    const { calls } = render({ tasks: [item, open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: stageIds.working })] }, [{ method: "POST", path: movePath(item.id), status: 200, body: open({ stageId: stageIds.triage }) }]);
    const card = (await screen.findAllByTestId("board-card"))[0]!;
    const dataTransfer = transfer(item.id);
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.drop(screen.getByRole("region", { name: "Working" }), { dataTransfer });
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.drop(screen.getByRole("region", { name: "Triage" }), { dataTransfer });
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ stageId: stageIds.triage, note: "" }));
  });

  /** The list is refetched after a move, and the card must not jump back while the old list is still on screen. */
  it("keeps a dropped card in its new column until the list agrees", async () => {
    const item = inTriage();
    const { calls } = render({ tasks: [item] }, [{ method: "POST", path: movePath(item.id), status: 200, body: open({ stageId: stageIds.working }) }]);
    await dropOn("Working");
    // The refetch is the second read of the list. The mock still answers Triage, so the list has not caught up.
    await waitFor(() => expect(calls.filter((call) => call.method === "GET" && call.url.endsWith(functionTasksPath)).length).toBeGreaterThan(1));
    expect(within(screen.getByRole("region", { name: "Working" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
  });

  it("puts a card back when the move fails", async () => {
    const item = inTriage();
    render({ tasks: [item] }, [{ method: "POST", path: movePath(item.id), status: 500, body: apiError("internal", "The move failed.") }]);
    await dropOn("Working");
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Triage" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument());
  });

  /** The function draws the moves. A drop on a stage the task may not go to does nothing. */
  it("refuses a drop on a stage the function draws no edge to", async () => {
    const { calls } = render({ tasks: [inTriage()] });
    await dropOn("Done");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("groups the cards by agent on request, with a lane for nobody", async () => {
    render({ tasks: [stopped(), open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", title: "Script for the LEGO video" })] });
    expect(await screen.findByText("Script for the LEGO video")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "By agent" }));
    const columns = screen.getAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Casey Morgan", "Nobody"]);
    expect(within(screen.getByRole("region", { name: "Casey Morgan" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Nobody" })).getByText("Script for the LEGO video")).toBeInTheDocument();
  });

  /** Part 8, Task 8.3: All tasks shows every task, under its parent. */
  it("shows every task of the function under its parent in the All tasks view", async () => {
    const parent = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f40", identifier: "MEDA-380", title: "Write the first fact sheets", status: "done", stageId: null });
    const child = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f41", identifier: "MEDA-381", title: "Fact sheet for the LEGO video", parentTaskId: parent.id, stageId: stageIds.working });
    const grandchild = open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f42", identifier: "MEDA-382", title: "Correct the LEGO dates", parentTaskId: child.id, status: "done", stageId: null, deliverableTypeId: null });
    render({ tasks: [parent, child, grandchild] });
    expect(await screen.findByText("Fact sheet for the LEGO video")).toBeInTheDocument();
    // A finished task in no stage stays on the board under its status.
    expect(screen.getAllByTestId("board-card").map((card) => card.textContent)).toContainEqual(expect.stringContaining("Write the first fact sheets"));
    const all = screen.getByRole("button", { name: "All tasks" });
    await userEvent.click(all);
    expect(all).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("task-board")).toBeNull();
    const tree = screen.getByRole("tree");
    const root = within(tree).getAllByRole("treeitem")[0]!;
    expect(root).toHaveTextContent("Write the first fact sheets");
    expect(root).toHaveTextContent("MEDA-380");
    const under = within(root).getByRole("group");
    expect(under).toHaveTextContent("Fact sheet for the LEGO video");
    // A deeper level opens on demand.
    await userEvent.click(within(under).getByRole("button", { name: /Show 1/ }));
    expect(within(under).getByText("Correct the LEGO dates")).toBeInTheDocument();
  });

  /** Part 6: a team from nothing has a pipeline with no stage, and its preset still says it has stages. */
  it("draws the status columns for a running function whose pipeline has no stage", async () => {
    render({ functions: [stagedFunction()], pipelines: [pipeline({ stages: [], transitions: [] })], tasks: [open({ stageId: null })] });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["To do", "In progress", "In review", "Done"]);
    expect(within(screen.getByRole("region", { name: "To do" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
  });

  it("lists the routines that ran today for this team's functions", async () => {
    render({ runs: [routineRun({ createdAt: new Date().toISOString() })] });
    const runs = await screen.findByTestId("routine-runs");
    expect(within(runs).getByText("Daily start")).toBeInTheDocument();
    expect(within(runs).getByText("Started one video.")).toBeInTheDocument();
    expect(within(runs).getByText("Done")).toBeInTheDocument();
  });

  /** The sentence the agent wrote when it finished, and where its task is now. The fire's own detail is the fallback. */
  it("says what each run did, and where its task is", async () => {
    render({ runs: [routineRun({ createdAt: new Date().toISOString(), taskStatus: "in_progress", summary: "Producer planned the day and started nothing." })] });
    const runs = await screen.findByTestId("routine-runs");
    expect(within(runs).getByText("Producer planned the day and started nothing.")).toBeInTheDocument();
    expect(within(runs).queryByText("Started one video.")).toBeNull();
    expect(within(runs).getByText("In progress")).toBeInTheDocument();
  });

  it("leaves a run from another day out of today's list", async () => {
    render({ runs: [routineRun({ createdAt: "2026-10-20T09:00:00.000Z" })] });
    expect(await screen.findByText("No routine has run today.")).toBeInTheDocument();
    expect(screen.queryByText("Daily start")).toBeNull();
  });

  it("counts the chosen function's cards under the chip in the heading", async () => {
    const owed = [open({ stageId: stageIds.working }), open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: stageIds.working, title: "Script for the LEGO video" })];
    render({ tasks: [...owed, open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f34", identifier: "MEDA-390", stageId: stageIds.working, title: "Notes for the Ford video" })], groups: queueOf(owed) });
    expect(await screen.findByRole("heading", { level: 2, name: "3 tasks are open" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Waiting on you/ }));
    expect(screen.getByRole("heading", { level: 2, name: "2 wait on you" })).toBeInTheDocument();
  });

  it("names the grouping it shows, with the current one pressed", async () => {
    render({ tasks: [open({ stageId: stageIds.working })] });
    const byLane = await screen.findByRole("button", { name: "By lane" });
    const byAgent = screen.getByRole("button", { name: "By agent" });
    expect(byLane).toHaveAttribute("aria-pressed", "true");
    expect(byAgent).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(byAgent);
    expect(byLane).toHaveAttribute("aria-pressed", "false");
    expect(byAgent).toHaveAttribute("aria-pressed", "true");
  });

  /** The summary is what the agent wrote, in Markdown. Rendered as plain text, its list dashes ran inline. */
  it("renders a routine's summary as Markdown, clamped, with a link that opens the run's task", async () => {
    const summary = "The record shows:\n\n- 3 published cards.\n- 2 cards wait on you.";
    render({ runs: [routineRun({ createdAt: new Date().toISOString(), taskIdentifier: "MEMORY-12", taskStatus: "done", summary })] });
    const runs = await screen.findByTestId("routine-runs");
    // Jest replaces react-markdown with plain text, so the test reads the clamped box that holds the Markdown.
    const said = within(runs).getByTestId("routine-summary");
    expect(said).toHaveClass("line-clamp-3");
    expect(within(said).getByTestId("markdown")).toHaveTextContent("- 3 published cards.");
    expect(within(runs).getByRole("link", { name: "Open" })).toHaveAttribute("href", `/c/${company().slug}/tasks/MEMORY-12`);
  });

  /** 2026-11-03: a blocked deliverable opened its review page, which does not say why the task is blocked. */
  it("opens every card on its task, a deliverable too, and says so", async () => {
    const card = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: stageIds.working, status: "in_progress", completedAt: null });
    render({ tasks: [open({ stageId: stageIds.working }), card] });
    const links = await screen.findAllByTestId("board-card").then((cards) => cards.map((one) => within(one).getByRole("link").getAttribute("href")));
    expect(links).toContain(`/c/${company().slug}/tasks/${card.identifier}`);
    expect(links).toContain(`/c/${company().slug}/tasks/${workProduct().identifier}`);
    expect(links.some((href) => href?.includes("/review/"))).toBe(false);
    expect(screen.getByText("A card opens its task.")).toBeInTheDocument();
  });
});
