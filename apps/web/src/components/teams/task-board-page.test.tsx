import type { Case } from "@hindsight-os/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stageIds } from "@/components/cases/test-fixtures";
import { api, company, ids, me } from "@/test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, deliverable, oneOfEach, outputTaskId, routineRun, stagedFunction, teamRoutes, waitingGroup, waitingItem, workProduct } from "@/components/teams/test-fixtures";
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
    render({ cases: [open()] });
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
    render({ cases: [open({ asks: { verb: "do", instruction: "x", confirmLabel: "y" } })] });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Waiting on you", "Triage", "Working", "Done"]);
  });

  /** A finished work item belongs to the gallery. The board is what is still in flight. */
  it("leaves finished work items off the board", async () => {
    render({ cases: [deliverable()] });
    expect(await screen.findByRole("heading", { name: "Nothing is open" })).toBeInTheDocument();
    expect(screen.queryByText("Ford's $5 day came with home inspectors")).toBeNull();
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
    await userEvent.click(screen.getByRole("button", { name: "Group by agent" }));
    const columns = screen.getAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Casey Morgan", "Nobody"]);
    expect(within(screen.getByRole("region", { name: "Casey Morgan" })).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Nobody" })).getByText("Script for the LEGO video")).toBeInTheDocument();
  });

  /** A function that runs with no pipeline has no stages to draw, so the page says so. */
  it("says the team has no stages rather than drawing an empty board", async () => {
    render({ functions: [businessFunction()], cases: [open()] });
    expect(await screen.findByText("This team has no stages yet")).toBeInTheDocument();
    expect(screen.queryByTestId("task-board")).toBeNull();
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
});
