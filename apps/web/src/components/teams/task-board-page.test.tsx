import type { Case } from "@hindsight-os/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stageIds } from "@/components/cases/test-fixtures";
import { agent, api, company, ids, me } from "@/test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { approvalDetail, businessFunction, deliverable, deliverableType, oneOfEach, outputTaskId, routineRun, stagedFunction, teamRoutes, typeIds, waitingGroup, waitingItem, workProduct } from "@/components/teams/test-fixtures";
import { TaskBoardPage } from "./task-board-page";

/**
 * The server puts every open work item with an ask in the queue. A test that names no queue gets that one,
 * so the board reads the queue as it does in the product.
 */
const queueOf = (cases: readonly Case[] | undefined) => [waitingGroup({ items: (cases ?? []).filter((item) => item.status === "open" && item.asks).map((item) => waitingItem({ case: item })) })];

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes({ functions: [stagedFunction()], groups: queueOf(extra.cases), ...extra })];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}, more: MockRoute[] = []) => {
  const calls = mockFetch([...more, ...routes(extra)]);
  return { calls, ...renderWithProviders(<TaskBoardPage teamSlug="video-production" />, { company: company() }) };
};

/** An open work item. `workProduct` is open already, so this names what the board is about. */
const open = workProduct;

/** The drag payload a browser would carry: the card's id under the board's own type. */
const transfer = (id: string) => ({ setData: () => {}, getData: () => id, types: ["application/x-hos-case"], effectAllowed: "move", dropEffect: "move" });

/** An item in Triage that the pipeline lets move to Working. */
const inTriage = () => open({ stageId: stageIds.triage, stageName: "Triage", nextStages: [{ stageId: stageIds.working, stageName: "Working" }] });

const dropOn = async (region: string) => {
  const card = await screen.findByTestId("board-card");
  const target = screen.getByRole("region", { name: region });
  const dataTransfer = transfer(workProduct().id);
  fireEvent.dragStart(card, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
};

const blockedLink = { taskId: outputTaskId, taskIdentifier: "ACME-1", taskTitle: "Read", taskStatus: "blocked", role: "work", assignee: { kind: "agent", id: ids.cmo }, blocked: { code: "agent_blocked", params: { detail: "No competitors named." } } } as const;

describe("TaskBoardPage", () => {
  it("draws one column per stage of the function's pipeline, in the drawn order", async () => {
    render({ cases: [open({ stageId: stageIds.working, stageName: "Working" })] });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Triage", "Working", "Done"]);
  });

  it("draws the four setup lanes while the function sets up", async () => {
    render({ functions: [stagedFunction({ status: "setting_up" })], cases: [open({ asks: { verb: "do", instruction: "x", confirmLabel: "y" } })] });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Blocked", "Waiting on you", "An agent is on it", "Settled"]);
    expect(within(screen.getByRole("region", { name: "Waiting on you" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
  });

  /** A function that sets up has no pipeline yet. The four lanes do not need one. */
  it("draws the setup lanes for a function with no pipeline", async () => {
    render({ functions: [businessFunction({ status: "setting_up" })], cases: [open()] });
    expect(await screen.findByRole("region", { name: "An agent is on it" })).toBeInTheDocument();
  });

  it("puts an open work item in the column of the stage it sits in", async () => {
    render({ cases: [open({ stageId: stageIds.working, stageName: "Working" })] });
    const column = await screen.findByTestId("task-board").then(() => screen.getByRole("region", { name: "Working" }));
    expect(within(column).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Triage" })).getByText("Empty.")).toBeInTheDocument();
  });

  it("puts what the person owes in a first column, ahead of the stages", async () => {
    render({ cases: [open({ asks: { verb: "do", instruction: "x", confirmLabel: "y" } }), open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", stageId: stageIds.working })] });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Waiting on you", "Triage", "Working", "Done"]);
  });

  /** A deliverable stays on the board for seven days after it is published. Older ones belong to the gallery. */
  it("leaves a deliverable published more than seven days ago off the board", async () => {
    render({ cases: [deliverable({ stageId: null, resolvedAt: "2026-01-01T09:00:00.000Z" })] });
    expect(await screen.findByRole("region", { name: "Published" })).toBeInTheDocument();
    expect(screen.queryByText("Ford's $5 day came with home inspectors")).toBeNull();
  });

  it("draws the four lanes when no work item sits in a stage, and puts each item where it stands", async () => {
    const made = open({ stageId: null, title: "Letta battlecard", deliverableTypeId: typeIds.shortVideo, status: "open" });
    const held = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: null, status: "open", resolvedAt: null, title: "Zep battlecard", tasks: [] });
    const sentBack = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f34", identifier: "MEDA-390", stageId: null, status: "open", resolvedAt: null, title: "Mem0 battlecard", tasks: [] });
    const published = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", identifier: "MEDA-391", stageId: null, title: "Cognee battlecard", resolvedAt: new Date().toISOString() });
    const { tasks: _tasks, comments: _comments, ...asked } = approvalDetail({ status: "revision_requested", effect: { kind: "publish_deliverable", caseId: sentBack.id } });
    render({ cases: [made, held, sentBack, published], groups: [waitingGroup({ items: [waitingItem({ case: held })] })], approvals: [asked] });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Being made", "Waiting on you", "Being changed", "Published"]);
    expect(within(screen.getByRole("region", { name: "Being made" })).getByText("Letta battlecard")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Waiting on you" })).getByText("Zep battlecard")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Being changed" })).getByText("Mem0 battlecard")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Published" })).getByText("Cognee battlecard")).toBeInTheDocument();
  });

  it("keeps a published card in Published while a newer version of it is made", async () => {
    const card = deliverableType({ fields: [{ name: "competitor", kind: "text", required: true, identity: true }] });
    const published = deliverable({ stageId: null, title: "Zep battlecard, 2026-10-29", fields: { competitor: "Zep" }, resolvedAt: new Date().toISOString() });
    const making = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: null, title: "Zep battlecard, 2026-10-30", fields: { competitor: "Zep" }, status: "open", resolvedAt: null, tasks: [] });
    render({ functions: [stagedFunction({ deliverableTypes: [card] })], cases: [published, making] });
    expect(within(await screen.findByRole("region", { name: "Published" })).getByText("Zep battlecard, 2026-10-29")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Being made" })).getByText("Zep battlecard, 2026-10-30")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "1 work item is open" })).toBeInTheDocument();
  });

  it("makes one card of two versions of one competitor's card, and says so", async () => {
    const card = deliverableType({ fields: [{ name: "competitor", kind: "text", required: true, identity: true }] });
    const first = deliverable({ stageId: null, title: "Zep battlecard, 2026-10-29", fields: { competitor: "Zep" }, status: "open", resolvedAt: null, tasks: [] });
    const second = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: null, title: "Zep battlecard, 2026-10-30", fields: { competitor: "Zep" }, status: "open", resolvedAt: null, tasks: [], createdAt: new Date().toISOString() });
    render({ functions: [stagedFunction({ deliverableTypes: [card] })], cases: [first, second] });
    const cards = await screen.findAllByTestId("board-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByText("Zep battlecard, 2026-10-30")).toBeInTheDocument();
    expect(within(cards[0]!).getByText("2 versions")).toBeInTheDocument();
  });

  it("filters to the work items that wait on a person", async () => {
    render({
      cases: [
        open({ asks: { verb: "decide", options: [{ key: "yes", label: "Yes", detail: "" }] } }),
        open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", title: "Script for the LEGO video" }),
      ],
    });
    expect(await screen.findByText("Script for the LEGO video")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Waiting on you/ }));
    expect(screen.getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(screen.queryByText("Script for the LEGO video")).toBeNull();
  });

  /** The rail, the team tile, the board chip and the overview all say 2 for this queue. */
  it("counts the queue on the waiting chip: a held deliverable and a question's card, and no sent-back card", async () => {
    render(oneOfEach());
    expect(await screen.findByText("Letta battlecard")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Waiting on you/ })).toHaveTextContent("2");
    const lane = screen.getByRole("region", { name: "Waiting on you" });
    expect(within(lane).getByText("Mem0 battlecard")).toBeInTheDocument();
    expect(within(lane).getByText("Read the Zep pages")).toBeInTheDocument();
    expect(within(lane).queryByText("Letta battlecard")).toBeNull();
  });

  it("says a work item waits on a person, and on which verb", async () => {
    render({ cases: [open({ asks: { verb: "decide", options: [{ key: "yes", label: "Yes", detail: "" }] } })] });
    expect(await screen.findByText("Decide")).toBeInTheDocument();
  });

  it("puts the agent's face on a card, and the sentence it stopped on", async () => {
    render({ cases: [open({ stageId: stageIds.working, stageName: "Working", tasks: [blockedLink] })] });
    const card = await screen.findByTestId("board-card");
    expect(within(card).getByRole("img", { name: "Casey Morgan" })).toBeInTheDocument();
    expect(within(card).getByText("No competitors named.")).toBeInTheDocument();
  });

  /** The work link can sit idle while the agent that holds the work has the output task. The card names that agent. */
  it("names the agent that holds a linked task, rather than nobody", async () => {
    const idle = { taskId: outputTaskId, taskIdentifier: "ACME-1", taskTitle: "Plan", taskStatus: "done", role: "work", assignee: null, blocked: null } as const;
    const writing = { taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f62", taskIdentifier: "ACME-2", taskTitle: "Write the card", taskStatus: "in_progress", role: "output", assignee: { kind: "agent", id: ids.cmo }, blocked: null } as const;
    render({ cases: [open({ stageId: stageIds.working, tasks: [idle, writing] })], agents: [agent({ name: "Writer" })] });
    const card = await screen.findByTestId("board-card");
    expect(await within(card).findByText("Writer")).toBeInTheDocument();
    expect(within(card).queryByText("Nobody has it")).toBeNull();
  });

  it("shows the first sentence of a blocked linked task on its card, and counts the card as blocked", async () => {
    const working = { taskId: outputTaskId, taskIdentifier: "ACME-1", taskTitle: "Write", taskStatus: "in_progress", role: "work", assignee: { kind: "agent", id: ids.cmo }, blocked: null } as const;
    const stuck = { taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f62", taskIdentifier: "ACME-7", taskTitle: "Read the pages", taskStatus: "blocked", role: "output", assignee: { kind: "agent", id: ids.cmo }, blocked: { code: "agent_blocked", params: { detail: "The Zep pricing page needs a sign-in. I cannot read it." } } } as const;
    render({ cases: [open({ stageId: stageIds.working, tasks: [working, stuck] })] });
    const card = await screen.findByTestId("board-card");
    expect(within(card).getByText("The Zep pricing page needs a sign-in.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Blocked/ })).toHaveTextContent("1");
  });

  it("leaves the holder slot empty on a card with no task and no claim", async () => {
    render({ cases: [open({ stageId: stageIds.working, tasks: [], claimedByAgentId: null })] });
    const card = await screen.findByTestId("board-card");
    expect(within(card).queryByText("Nobody has it")).toBeNull();
    expect(within(card).queryByRole("img")).toBeNull();
  });

  it("moves a card to the next stage on drop, through the transition the pipeline allows", async () => {
    const item = inTriage();
    const { calls } = render({ cases: [item] }, [{ method: "POST", path: api(`/companies/${ids.company}/cases/${item.id}/transition`), body: open({ stageId: stageIds.working, stageName: "Working" }) }]);
    await dropOn("Working");
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/cases/${item.id}/transition`))).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ toStageId: stageIds.working, note: "" });
  });

  /** The list is refetched after a move, and the card must not jump back while the old list is still on screen. */
  it("keeps a dropped card in its new column until the list agrees", async () => {
    const item = inTriage();
    const { calls } = render({ cases: [item] }, [{ method: "POST", path: api(`/companies/${ids.company}/cases/${item.id}/transition`), body: open({ stageId: stageIds.working, stageName: "Working" }) }]);
    await dropOn("Working");
    // The refetch is the second read of the list. The mock still answers Triage, so the list has not caught up.
    await waitFor(() => expect(calls.filter((call) => call.method === "GET" && call.url.endsWith("/cases?status=all")).length).toBeGreaterThan(1));
    expect(within(screen.getByRole("region", { name: "Working" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
  });

  it("puts a card back when the move fails", async () => {
    const item = inTriage();
    render({ cases: [item] }, [{ method: "POST", path: api(`/companies/${ids.company}/cases/${item.id}/transition`), status: 500, body: apiError("internal", "The move failed.") }]);
    await dropOn("Working");
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Triage" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument());
  });

  /** The pipeline draws the moves. A drop on a stage the item may not go to does nothing. */
  it("refuses a drop on a stage the pipeline does not allow", async () => {
    const { calls } = render({ cases: [inTriage()] });
    await dropOn("Done");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("groups the cards by agent on request, with a lane for nobody", async () => {
    render({ cases: [open({ tasks: [blockedLink] }), open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", title: "Script for the LEGO video" })] });
    expect(await screen.findByText("Script for the LEGO video")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "By agent" }));
    const columns = screen.getAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Casey Morgan", "Nobody"]);
    expect(within(screen.getByRole("region", { name: "Casey Morgan" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Nobody" })).getByText("Script for the LEGO video")).toBeInTheDocument();
  });

  /** A function that runs with no pipeline has no stages to draw. Its work items still have the four lanes. */
  it("draws the four lanes for a running function with no pipeline", async () => {
    render({ functions: [businessFunction()], cases: [open({ stageId: null })] });
    expect(await screen.findByRole("region", { name: "Being made" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Being made" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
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
    render({
      cases: [
        open({ stageId: stageIds.working, asks: { verb: "decide", options: [{ key: "yes", label: "Yes", detail: "" }] } }),
        open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: stageIds.working, title: "Script for the LEGO video", asks: { verb: "do", instruction: "x", confirmLabel: "y" } }),
        open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f34", identifier: "MEDA-390", stageId: stageIds.working, title: "Notes for the Ford video" }),
      ],
    });
    expect(await screen.findByRole("heading", { level: 2, name: "3 work items are open" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Waiting on you/ }));
    expect(screen.getByRole("heading", { level: 2, name: "2 wait on you" })).toBeInTheDocument();
  });

  it("names the grouping it shows, with the current one pressed", async () => {
    render({ cases: [open({ stageId: stageIds.working })] });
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

  it("opens a deliverable on its review page and any other card on its work item, and says so", async () => {
    const card = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", stageId: stageIds.working, status: "open", resolvedAt: null, tasks: [] });
    render({ cases: [open({ stageId: stageIds.working }), card] });
    const links = await screen.findAllByTestId("board-card").then((cards) => cards.map((one) => within(one).getByRole("link").getAttribute("href")));
    expect(links).toContain(`/c/${company().slug}/review/${card.id}`);
    expect(links).toContain(`/c/${company().slug}/cases/${workProduct().id}`);
    expect(screen.getByText("A deliverable opens its review page. Any other card opens its work item.")).toBeInTheDocument();
  });
});
