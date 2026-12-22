import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WorkProductListItem } from "@hindsightai/shared";
import { queryKeys } from "@/lib/api/keys";
import { useRouter } from "@/i18n/navigation";
import { pipeline, pipelineId, stage, stageIds } from "@/components/pipelines/test-fixtures";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { businessFunction, deliverableType, teamIds, teamRoutes, typeIds, workProductType } from "@/components/teams/test-fixtures";
import { inStage, workProductIds, workProductItem } from "@/components/work-products/test-fixtures";
import { WorkBoardPage } from "../../../src/components/teams/work-board-page";

const staged = () => businessFunction({ deliverableTypes: [deliverableType({ pipelineId, fields: [{ name: "car", kind: "text", required: false, identity: false, choice: false }] }), workProductType()] });
const owned = pipeline({ stages: [stage("triage", { ownerAgentId: ids.cmo, ownerAgentName: "Maya Chen" }), stage("working"), stage("done")] });

/** The open work products answer the `open=true` list. The finished ones answer `open=false`. */
const render = (items: WorkProductListItem[], overrides: MockRoute[] = []) => {
  const calls = mockFetch([
    ...overrides,
    { path: api("/me"), body: me() },
    {
      path: new RegExp(`^${api(`/companies/${ids.company}/work-products`)}\\?`),
      body: (_: unknown, url: string) => ({ items: items.filter((item) => (url.includes("open=true") ? item.sentOutAt === null && item.closedAt === null : item.sentOutAt !== null || item.closedAt !== null)) }),
    },
    {
      path: new RegExp(`^${api(`/companies/${ids.company}/work-products/history`)}\\?`),
      body: (_: unknown, url: string) => {
        const query = new URL(url, "http://localhost").searchParams;
        return { items: [{ id: workProductIds.first, title: `History for ${query.get("typeId")} (${query.get("outcome")})`, stageName: null, finishedAt: "2026-10-29T09:00:00.000Z", outcome: "closed", stopReason: null }], nextCursor: null };
      },
    },
    ...teamRoutes({ functions: [staged()], pipelines: [owned] }),
  ]);
  return { calls, ...renderWithProviders(<WorkBoardPage teamSlug="video-production" />, { company: company() }) };
};

describe("WorkBoardPage", () => {
  it("counts only open work and keeps its final-stage card", async () => {
    const finishedAt = "2026-10-29T09:00:00.000Z";
    const { calls } = render([
      workProductItem({ title: "Awaiting release", stage: inStage("done"), flags: { waitingOnYou: true, blocked: false, blockedReason: null } }),
      workProductItem({ id: workProductIds.second, title: "Stopped in Script", stage: inStage("triage"), closedAt: finishedAt, stopReason: "Budget cut" }),
      workProductItem({ id: workProductIds.third, title: "Already delivered", stage: inStage("done"), sentOutAt: finishedAt }),
    ]);
    expect(await screen.findByText("Awaiting release")).toBeInTheDocument();
    expect(screen.getByText("1 open")).toBeVisible();
    expect(screen.queryByText("Stopped in Script")).toBeNull();
    expect(screen.queryByText("Already delivered")).toBeNull();
    expect(screen.getByRole("heading", { name: "Short video" })).toBeVisible();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("button", { name: "Waiting on you 1" })).toBeNull();
    expect(screen.queryByText("Empty.")).toBeNull();
    expect(screen.queryByText(/A card is one work product/)).toBeNull();
    expect(within(screen.getByRole("region", { name: "Triage" })).getByText("0")).toBeInTheDocument();
    expect(calls.filter(({ url }) => url.includes("open=false") || url.includes("/work-products/history"))).toEqual([]);
  });

  it("keeps team counts across types and filter counts within the type selected in the URL", async () => {
    globalThis.__hosTestSearch = `type=${typeIds.factSheet}`;
    render([
      workProductItem(),
      workProductItem({ id: workProductIds.second, type: workProductType(), stage: null, title: "Review figures", flags: { waitingOnYou: false, blocked: true, blockedReason: null } }),
    ]);
    expect(await screen.findByRole("heading", { name: "2 work products are in flight" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Fact sheet 1" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Short video 1" })).toHaveAttribute("aria-selected", "false");
    expect(screen.queryByRole("button", { name: "All 1" })).toBeNull();
    expect(within(screen.getByRole("region", { name: "No stage" })).getByText("Review figures")).toBeVisible();
    expect(screen.getByRole("link", { name: "History" })).toHaveAttribute("href", `/c/acme/teams/video-production/work?view=history&type=${typeIds.factSheet}`);
  });

  it("labels counts at the active fetch ceiling as displayed work", async () => {
    const items = Array.from({ length: 500 }, (_, n) => workProductItem({ id: `019a0f6e-3c8b-7d2a-9f3e-${String(n).padStart(12, "0")}` }));
    render(items);
    expect(await screen.findByTestId("work-board")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Showing 500 active work products" })).toBeInTheDocument();
  });

  it("omits filters that could only return every item or none", async () => {
    render([workProductItem(), workProductItem({id:workProductIds.second,title:"Next video"})]);
    await screen.findByTestId("work-board");
    expect(screen.queryByRole("button", {name:"All 2"})).toBeNull();
  });

  it("draws one lane per stage of the type, with the stage owner and a count", async () => {
    render([workProductItem()]);
    const board = await screen.findByTestId("work-board");
    const lanes = board.querySelectorAll("[data-work-lane]");
    expect([...lanes].map((lane) => lane.getAttribute("data-work-lane"))).toEqual([stageIds.triage, stageIds.working, stageIds.done]);
    expect(within(lanes[0] as HTMLElement).getByText("Owner: Maya Chen")).toBeInTheDocument();
    expect(within(lanes[1] as HTMLElement).getAllByTestId("work-card")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Short video" })).toBeVisible();
  });

  it("shows the field line, the task count, who works on it now and the flags, and opens the work product page", async () => {
    render([
      workProductItem({
        title: "A century of cars",
        fields: { car: "Ford Model T" },
        flags: { waitingOnYou: true, blocked: false, blockedReason: null },
        workingNow: { agent: { id: ids.cmo, name: "Maya Chen" }, task: { id: ids.task3, identifier: "MEDA-402", title: "Write the script" }, since: "2026-10-28T10:00:00.000Z" },
      }),
    ]);
    const card = await screen.findByTestId("work-card");
    expect(within(card).getByText("Ford Model T")).toBeInTheDocument();
    expect(within(card).getByText("1 of 2 tasks done")).toBeInTheDocument();
    expect(within(card).getByText("Maya Chen is working")).toBeInTheDocument();
    expect(within(card).getByText("Waiting on you")).toBeInTheDocument();
    expect(within(card).getByRole("link")).toHaveAttribute("href", `/c/acme/work/${workProductIds.first}`);
  });

  it("does not present an unconfirmed handoff as published", async () => {
    render([workProductItem({stage: inStage("done"), outcome: {
      open: true, status: "handed_over", publicationExpected: true, canConfirmPublication: true,
      revisionId: ids.task2, completedAt: null, confirmedAt: null, confirmedBy: null,
      externalReference: null, scheduledFor: null, handedOverAt: "2026-11-01T12:00:00.000Z",
    }})]);
    expect(await screen.findByRole("region", {name: "Pending delivery"})).toHaveTextContent("1 open");
  });

  it("shows the newest facts on a card in the last stage", async () => {
    render([
      workProductItem({
        stage: inStage("done"),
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

  it("opens history for a declared type with no current work or stages and follows URL navigation", async () => {
    const boardPath = "/c/acme/teams/video-production/work";
    const search = `view=history&type=${typeIds.factSheet}&outcome=stopped`;
    globalThis.__hosTestSearch = search;
    const { calls, rerender } = render([]);
    expect(await screen.findByText(`History for ${typeIds.factSheet} (stopped)`)).toBeVisible();
    expect(screen.getByRole("button", { name: "Stopped" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("link", { name: "In progress" })).toHaveAttribute("href", boardPath);
    expect(screen.getByRole("tab", { name: "Fact sheet" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("work-board")).toBeNull();
    expect(calls.some(({ url }) => url.includes("open=true"))).toBe(false);

    const router = useRouter();
    await userEvent.click(screen.getByRole("button", { name: "Completed" }));
    expect(router.push).toHaveBeenCalledWith(`${boardPath}?view=history&type=${typeIds.factSheet}&outcome=completed`, { scroll: false });
    globalThis.__hosTestSearch = search.replace("stopped", "completed");
    rerender(<WorkBoardPage teamSlug="video-production" />);
    expect(await screen.findByText(`History for ${typeIds.factSheet} (completed)`)).toBeVisible();
    expect(screen.queryByText(`History for ${typeIds.factSheet} (stopped)`)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "All" }));
    expect(router.push).toHaveBeenCalledWith(`${boardPath}?view=history&type=${typeIds.factSheet}`, { scroll: false });
    await userEvent.click(screen.getByRole("tab", { name: "Short video" }));
    expect(router.push).toHaveBeenCalledWith(`${boardPath}?view=history&type=${typeIds.shortVideo}&outcome=completed`, { scroll: false });

    // The router supplies the prior search again on Back.
    globalThis.__hosTestSearch = search;
    rerender(<WorkBoardPage teamSlug="video-production" />);
    expect(await screen.findByText(`History for ${typeIds.factSheet} (stopped)`)).toBeVisible();
    expect(screen.getByRole("button", { name: "Stopped" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps both loaded history pages through a failed team metadata refresh and retry", async () => {
    globalThis.__hosTestSearch = `view=history&type=${typeIds.factSheet}&outcome=stopped`;
    const functions = { path: api(`/companies/${ids.company}/business-functions`), body: { items: [staged()] }, status: 200 };
    const first = { id: workProductIds.first, title: "First stopped item", stageName: null, finishedAt: "2026-10-29T09:00:00.000Z", outcome: "stopped", stopReason: "Cancelled" };
    const older = { ...first, id: workProductIds.second, title: "Older stopped item", finishedAt: "2026-10-28T09:00:00.000Z" };
    const history = {
      path: /\/work-products\/history\?/,
      body: (_: unknown, url: string) => url.includes("cursor=older") ? { items: [older], nextCursor: null } : { items: [first], nextCursor: "older" },
    };
    const { client, calls, rerender } = render([], [functions, history]);
    await userEvent.click(await screen.findByRole("button", { name: "Load older" }));
    expect(await screen.findByText(older.title)).toBeVisible();
    functions.status = 503;
    await act(() => client.invalidateQueries({ queryKey: queryKeys.businessFunctions(ids.company) }));
    const alert = await screen.findByRole("alert");
    expect(screen.getByText(first.title)).toBeVisible();
    expect(screen.getByText(older.title)).toBeVisible();
    functions.status = 200;
    await userEvent.click(within(alert).getByRole("button"));
    await waitFor(() => expect(alert).not.toBeInTheDocument());
    expect(screen.getByText(older.title)).toBeVisible();

    rerender(<WorkBoardPage teamSlug="another-team" />);
    expect(screen.queryByText(older.title)).toBeNull();
    expect(calls.filter(({ url }) => url.includes("/work-products/history"))).toHaveLength(2);
  });

  it("waits for the selected team’s type metadata after an initial failure", async () => {
    globalThis.__hosTestSearch = `view=history&type=${typeIds.factSheet}`;
    const functions = { path: api(`/companies/${ids.company}/business-functions`), body: { items: [staged()] }, status: 503 };
    const { calls } = render([], [functions]);
    const alert = await screen.findByRole("alert");
    expect(calls.some(({ url }) => url.includes("/work-products/history"))).toBe(false);
    functions.status = 200;
    await userEvent.click(within(alert).getByRole("button"));
    expect(await screen.findByText(`History for ${typeIds.factSheet} (all)`)).toBeVisible();
    expect(calls.filter(({ url }) => url.includes("/work-products/history"))).toHaveLength(1);
  });

  it.each(["open", "pipelines"])("keeps active cards when a cached %s query fails during refresh", async (source) => {
    const card = workProductItem();
    const route = source === "open"
      ? { path: /\/work-products\?/, body: { items: [card] }, status: 200 }
      : { path: api(`/companies/${ids.company}/pipelines`), body: { items: [owned] }, status: 200 };
    const { client } = render([card], [route]);
    expect(await screen.findByText(card.title)).toBeVisible();
    route.status = 503;
    const queryKey = source === "open" ? queryKeys.workProductsRoot(ids.company) : queryKeys.pipelines(ids.company);
    await act(() => client.invalidateQueries({ queryKey }));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByText(card.title)).toBeVisible();
  });

  it("falls back to a local type and All for a stale history link", async () => {
    globalThis.__hosTestSearch = "view=history&type=foreign&outcome=invalid";
    const { calls } = render([]);
    expect(await screen.findByText(`History for ${typeIds.shortVideo} (all)`)).toBeVisible();
    const reads = calls.filter(({ url }) => url.includes("/work-products/history"));
    expect(reads).toHaveLength(1);
    const params = new URL(reads[0]!.url, "http://localhost").searchParams;
    expect(params.get("teamId")).toBe(teamIds.video);
    expect(params.get("typeId")).toBe(typeIds.shortVideo);
  });

  it("links to history for the selected active type", async () => {
    render([]);
    expect(await screen.findByRole("link", { name: "History" })).toHaveAttribute("href", `/c/acme/teams/video-production/work?view=history&type=${typeIds.shortVideo}`);
  });

  it("links to the tasks of the team", async () => {
    render([]);
    expect(await screen.findByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/c/acme/teams/video-production/board");
  });
});
