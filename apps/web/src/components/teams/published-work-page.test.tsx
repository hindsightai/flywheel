import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WorkProductListItem } from "@hindsight-os/shared";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { connectionWorkTitle } from "@hindsight-os/shared";
import { renderWithProviders } from "@/test/render";
import { businessFunction, deliverable, deliverableType, solution, sreFunction, teamRoutes, typeIds, videoArtifact, withTrait, workProduct } from "@/components/teams/test-fixtures";
import { inStage, workProductIds, workProductItem } from "@/components/work-products/test-fixtures";
import { galleryTabs, PublishedWorkPage } from "./published-work-page";

const longType = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f15", key: "long-video", label: "Long video", isDeliverable: true };

/** A work product of the video function that went out on the day given. */
const sent = (sentOutAt: string, overrides: Partial<WorkProductListItem> = {}) => workProductItem({ stage: inStage("done"), sentOutAt, ...overrides });
const ford = () =>
  sent("2026-10-29T09:00:00.000Z", {
    latestFacts: [{ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8d01", measureId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8d02", measureKey: "views", measureName: "Video views", value: 1716, readAt: "2026-10-30T09:00:00.000Z", taskId: null }],
  });

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes({ workProducts: [ford()], ...extra })];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<PublishedWorkPage teamSlug="video-production" />, { company: company() });
};

describe("galleryTabs", () => {
  it("gives each PRODUCES type a tab, with its sent-out work products newest first, and leaves out a tracked type", () => {
    const fn = businessFunction({ deliverableTypes: [deliverableType(), deliverableType({ ...longType, businessFunctionId: businessFunction().id }), deliverableType({ id: typeIds.factSheet, key: "fact-sheet", label: "Fact sheet", isDeliverable: false })] });
    const older = sent("2026-10-20T09:00:00.000Z", { id: workProductIds.second });
    const newer = sent("2026-10-29T09:00:00.000Z");
    const open = workProductItem({ id: workProductIds.third });
    const tabs = galleryTabs([fn], [older, open, newer]);
    expect(tabs.map((tab) => [tab.type.label, tab.items.map((item) => item.id)])).toEqual([
      ["Short video", [workProductIds.first, workProductIds.second]],
      ["Long video", []],
    ]);
  });
});

describe("PublishedWorkPage", () => {
  /** Spec 2026-11-03: Published is the work products of PRODUCES types with a sent-out time. */
  it("draws one card per sent-out work product, with its type, its title, the day it went out and its newest facts", async () => {
    render({ workProducts: [ford(), workProductItem({ id: workProductIds.second, title: "Still being made" })] });
    const cards = await screen.findAllByTestId("sent-out-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByText("Short video")).toBeInTheDocument();
    expect(within(cards[0]!).getByText("Out since Oct 29, 2026")).toBeInTheDocument();
    expect(within(cards[0]!).getByText("Video views")).toBeInTheDocument();
    expect(within(cards[0]!).getByText("1,716")).toBeInTheDocument();
    expect(screen.queryByText("Still being made")).toBeNull();
    expect(screen.getByRole("heading", { name: "1 work product went out" })).toBeInTheDocument();
  });

  it("opens a card on the work product's page", async () => {
    render();
    const card = await screen.findByTestId("sent-out-card");
    expect(within(card).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/work/${workProductIds.first}`);
  });

  it("puts the newest first", async () => {
    render({ workProducts: [sent("2026-10-20T09:00:00.000Z", { id: workProductIds.second, title: "Tulip mania" }), ford()] });
    const cards = await screen.findAllByTestId("sent-out-card");
    expect(within(cards[0]!).getByText(/Ford/)).toBeInTheDocument();
    expect(within(cards[1]!).getByText("Tulip mania")).toBeInTheDocument();
  });

  it("draws a tab per type, each with its own work products", async () => {
    const fn = businessFunction({ deliverableTypes: [deliverableType(), deliverableType({ ...longType, businessFunctionId: businessFunction().id })] });
    render({ functions: [fn], workProducts: [ford(), sent("2026-10-28T09:00:00.000Z", { id: workProductIds.second, title: "The long Ford story", type: longType })] });
    expect(await screen.findByRole("tab", { name: "Short video 1" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText("The long Ford story")).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Long video 1" }));
    expect(screen.getByText("The long Ford story")).toBeInTheDocument();
    expect(screen.queryByText("Ford Model T in 60 seconds")).toBeNull();
  });

  it("puts a platform chip on every card", async () => {
    render();
    const card = await screen.findByTestId("sent-out-card");
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
  });

  /** Task 6.4, B11: the person skipped the connection, so nothing went out on it, and no card names it. */
  it("puts no platform chip on a card whose connection the person skipped", async () => {
    const slot = solution().startingWork.connections[0]!;
    const skipped = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", identifier: "MEDA-392", title: connectionWorkTitle(slot), setupSlotKey: slot.key, deliverableTypeId: null, status: "done", completedAt: "2026-10-28T09:00:00.000Z", resolution: "Skipped. YouTube is not connected." });
    render({ tasks: [deliverable(), skipped] });
    const card = await screen.findByTestId("sent-out-card");
    expect(await screen.findByText(/Ford/)).toBeInTheDocument();
    expect(within(card).queryByText("YouTube")).toBeNull();
  });

  /** Friction item 5: the note about platform numbers sat over battlecards, which come from no platform. */
  it("says nothing about platforms on a team that reads no platform", async () => {
    render({ solution: { startingWork: { asks: [], connections: [], begins: [] } } });
    expect(await screen.findByTestId("sent-out-card")).toBeInTheDocument();
    expect(screen.queryByText(/platform reported its numbers/)).toBeNull();
  });

  it("says which platform reported the numbers on a team that reads one", async () => {
    render();
    expect(await screen.findByText(/platform reported its numbers/)).toBeInTheDocument();
  });

  /** Spec section 3: do not render an empty gallery for a team that was never going to fill one. */
  it("says the team has no gallery rather than drawing an empty grid", async () => {
    render({ functions: [sreFunction()], tasks: [] });
    expect(await screen.findByText("This team has no gallery")).toBeInTheDocument();
    expect(screen.queryByTestId("sent-out-card")).toBeNull();
  });

  /** The function still declares a short video type, so only `reviewableOutput` can take the gallery away. */
  it("has no gallery for a function that reviews no output", async () => {
    render({ functions: [withTrait(businessFunction(), "reviewableOutput", false)] });
    expect(await screen.findByText("This team has no gallery")).toBeInTheDocument();
    expect(screen.queryByTestId("sent-out-card")).toBeNull();
  });

  /** Decision 4: hundreds, all alike, are one row each. The work product's own page is the same page either way. */
  it("renders a table of rows for a function with hundreds of alike work products", async () => {
    render({ functions: [withTrait(businessFunction(), "manyInstances", true)] });
    const table = await screen.findByTestId("work-table");
    expect(within(table).getAllByTestId("work-row")).toHaveLength(1);
    expect(within(table).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/work/${workProductIds.first}`);
    expect(within(table).getByText("Short video")).toBeInTheDocument();
    expect(screen.queryByTestId("sent-out-card")).toBeNull();
  });
});

describe("PublishedWorkPage hand-overs", () => {
  it("counts the documents handed over when nothing went out", async () => {
    const doc = (n: number) => videoArtifact({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f9${n}`, kind: "document", asset: null, title: `Brief ${n}`, producedByAgentId: ids.cmo, producedByAgentName: "Cleo", createdAt: `2026-10-2${n}T09:00:00.000Z` });
    render({ workProducts: [], artifacts: [doc(1), doc(2), doc(3)] });
    expect(await screen.findByText("3 documents are handed over and not yet published.")).toBeInTheDocument();
  });
});
