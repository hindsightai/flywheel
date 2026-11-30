import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WorkProductListItem } from "@hindsight-os/shared";
import { pipeline, pipelineId, stage, stageIds } from "@/components/pipelines/test-fixtures";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { businessFunction, deliverableType, teamRoutes } from "@/components/teams/test-fixtures";
import { inStage, workProductIds, workProductItem } from "@/components/work-products/test-fixtures";
import { WorkBoardPage } from "../../../src/components/teams/work-board-page";

const staged = () => businessFunction({ deliverableTypes: [deliverableType({ pipelineId, fields: [{ name: "car", kind: "text", required: false, identity: false, choice: false }] })] });
const owned = pipeline({ stages: [stage("triage", { ownerAgentId: ids.cmo, ownerAgentName: "Maya Chen" }), stage("working"), stage("done")] });

/** The open work products answer the `open=true` list. The finished ones answer `open=false`. */
const render = (items: WorkProductListItem[]) => {
  const calls = mockFetch([
    { path: api("/me"), body: me() },
    {
      path: new RegExp(`^${api(`/companies/${ids.company}/work-products`)}\\?`),
      body: (_: unknown, url: string) => ({ items: items.filter((item) => (url.includes("open=true") ? item.sentOutAt === null : item.sentOutAt !== null)) }),
    },
    ...teamRoutes({ functions: [staged()], pipelines: [owned] }),
  ]);
  return { calls, ...renderWithProviders(<WorkBoardPage teamSlug="video-production" />, { company: company() }) };
};

describe("WorkBoardPage", () => {
  it("draws one lane per stage of the type, with the stage owner and a count", async () => {
    render([workProductItem()]);
    const board = await screen.findByTestId("work-board");
    const lanes = board.querySelectorAll("[data-work-lane]");
    expect([...lanes].map((lane) => lane.getAttribute("data-work-lane"))).toEqual([stageIds.triage, stageIds.working, stageIds.done]);
    expect(within(lanes[0] as HTMLElement).getByText("Owner: Maya Chen")).toBeInTheDocument();
    expect(within(lanes[1] as HTMLElement).getAllByTestId("work-card")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: /Short video/ })).toHaveAttribute("aria-selected", "true");
  });

  it("shows the field line, the task count, who works on it now and the flags, and opens the work product page", async () => {
    render([
      workProductItem({
        fields: { car: "Ford Model T" },
        flags: { waitingOnYou: true, blocked: false, blockedReason: null },
        workingNow: { agent: { id: ids.cmo, name: "Maya Chen" }, task: { id: ids.task3, identifier: "MEDA-402", title: "Write the script" }, since: "2026-10-28T10:00:00.000Z" },
      }),
    ]);
    const card = await screen.findByTestId("work-card");
    expect(within(card).getByText("Ford Model T")).toBeInTheDocument();
    expect(within(card).getByText("1 of 2 tasks")).toBeInTheDocument();
    expect(within(card).getByText("Maya Chen is working")).toBeInTheDocument();
    expect(within(card).getByText("Waiting on you")).toBeInTheDocument();
    expect(within(card).getByRole("link")).toHaveAttribute("href", `/c/acme/work/${workProductIds.first}`);
  });

  it("shows the newest facts on a card in the last stage", async () => {
    render([
      workProductItem({
        stage: inStage("done"),
        sentOutAt: "2026-10-29T09:00:00.000Z",
        latestFacts: [{ id: ids.task2, measureId: ids.task3, measureKey: "views", measureName: "Views", unit: "count", value: 41200, readAt: "2026-10-30T09:00:00.000Z", taskId: null, hoursAfterSentOut: null, early: false }],
      }),
    ]);
    const card = await screen.findByTestId("work-card");
    expect(within(card).getByText("Views")).toBeInTheDocument();
    expect(within(card).getByText("41,200")).toBeInTheDocument();
  });

  it("keeps only the cards the chip names", async () => {
    render([workProductItem(), workProductItem({ id: workProductIds.second, title: "Blocked one", flags: { waitingOnYou: false, blocked: true, blockedReason: null } })]);
    expect(await screen.findAllByTestId("work-card")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: /^Blocked/ }));
    const cards = screen.getAllByTestId("work-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByText("Blocked one")).toBeInTheDocument();
  });

  it("skips a field that repeats the title, and says why a blocked card is blocked", async () => {
    render([
      workProductItem({
        title: "Agent memory",
        fields: { term: "agent memory", source: "https://example.com/memory", angle: "Recall over time" },
        flags: { waitingOnYou: false, blocked: true, blockedReason: { code: "dependency", params: { agent: "Researcher", blocker: "WORKPR-9" }, since: "2026-10-28T09:00:00.000Z" } },
      }),
    ]);
    const card = await screen.findByTestId("work-card");
    expect(within(card).getByText("Recall over time")).toBeInTheDocument();
    expect(within(card).queryByText("agent memory")).toBeNull();
    expect(within(card).getByTestId("card-blocked-reason")).toHaveTextContent("Blocked by WORKPR-9 until it is done.");
  });

  it("links to the tasks of the team", async () => {
    render([]);
    expect(await screen.findByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/c/acme/teams/video-production/board");
  });
});
