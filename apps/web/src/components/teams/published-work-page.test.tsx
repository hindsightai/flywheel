import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { connectionWorkTitle } from "@hindsight-os/shared";
import { renderWithProviders } from "@/test/render";
import { assetId, businessFunction, deliverable, solution, sreFunction, teamRoutes, videoArtifact, withTrait, workProduct } from "@/components/teams/test-fixtures";
import { PublishedWorkPage } from "./published-work-page";

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes(extra)];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<PublishedWorkPage teamSlug="video-production" />, { company: company() });
};

describe("PublishedWorkPage", () => {
  /** Spec section 3: a work product never appears beside a deliverable in a gallery. */
  it("shows deliverables only", async () => {
    render({ tasks: [deliverable(), workProduct({ status: "done", completedAt: "2026-10-28T09:00:00.000Z" })] });
    const cards = await screen.findAllByTestId("deliverable-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByText(/Ford/)).toBeInTheDocument();
  });

  it("opens a card on the review page of its task", async () => {
    render();
    const card = await screen.findByTestId("deliverable-card");
    expect(within(card).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/review/${deliverable().identifier}`);
  });

  it("puts a platform chip on every card", async () => {
    render();
    const card = await screen.findByTestId("deliverable-card");
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
  });

  /** Task 6.4, B11: the person skipped the connection, so nothing went out on it, and no card names it. */
  it("puts no platform chip on a card whose connection the person skipped", async () => {
    const slot = solution().startingWork.connections[0]!;
    const skipped = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", identifier: "MEDA-392", title: connectionWorkTitle(slot), setupSlotKey: slot.key, deliverableTypeId: null, status: "done", completedAt: "2026-10-28T09:00:00.000Z", resolution: "Skipped. YouTube is not connected." });
    render({ tasks: [deliverable(), skipped] });
    const card = await screen.findByTestId("deliverable-card");
    expect(await within(card).findByText("Generated Genius AI")).toBeInTheDocument();
    expect(within(card).queryByText("YouTube")).toBeNull();
  });

  it("plays the file the deliverable task produced", async () => {
    render();
    expect(await screen.findByTestId("deliverable-card")).toBeInTheDocument();
    expect(screen.getByTestId("deliverable-video")).toHaveAttribute("src", `/api/v1/assets/${assetId}/content`);
  });

  it("shows the opening of a text deliverable when nothing is attached", async () => {
    render({ artifacts: [], tasks: [deliverable({ description: "# Mem0 battlecard\n\nMem0 calls itself drop-in memory. Read on 2026-10-30." })] });
    const card = await screen.findByTestId("deliverable-card");
    expect(within(card).getByText(/drop-in memory/)).toBeInTheDocument();
    expect(within(card).queryByText("Nothing is attached yet.")).toBeNull();
  });

  /** P1: a long word or a wide table pushed the card text past the right edge of the tile. */
  it("keeps the text of a text deliverable inside its tile", async () => {
    render({ artifacts: [], tasks: [deliverable({ description: "# Zep battlecard\n\nZep calls itself a temporal knowledge graph." })] });
    const card = await screen.findByTestId("deliverable-card");
    const wrapper = within(card).getByTestId("deliverable-text");
    expect(wrapper).toHaveClass("min-w-0", "break-words", "overflow-hidden");
    expect(within(card).getByRole("heading", { level: 3 })).toHaveClass("min-w-0", "break-words");
  });

  /** Friction item 5: a document deliverable showed its Markdown as raw text, "# Hindsight against Letta" and "**Scope:**". */
  it("renders the Markdown of a document deliverable", async () => {
    const card = videoArtifact({ kind: "document", asset: null, documentId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f82", preview: "# Hindsight against Letta\n\n**Scope:** Hindsight's public memory services against Letta Code." });
    render({ artifacts: [card] });
    const tile = await screen.findByTestId("deliverable-card");
    // Jest stands react-markdown in with a div that prints the source, so the test asks that the source reaches it.
    expect(within(tile).getByTestId("markdown")).toHaveTextContent("# Hindsight against Letta **Scope:**");
  });

  /** Friction item 5: the opening stopped after six lines and left most of the box empty. */
  it("fills the box with the opening of a document deliverable", async () => {
    render({ artifacts: [videoArtifact({ kind: "document", asset: null, documentId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f82", preview: "# Zep\n\nZep calls itself a temporal knowledge graph." })] });
    const tile = await screen.findByTestId("deliverable-card");
    const box = within(tile).getByTestId("deliverable-text");
    expect(box).toHaveClass("overflow-hidden");
    expect(box.querySelector(".line-clamp-6")).toBeNull();
  });

  /** Friction item 5: the note about platform numbers sat over battlecards, which come from no platform. */
  it("says nothing about platforms on a team that reads no platform", async () => {
    render({ solution: { startingWork: { asks: [], connections: [], begins: [] } } });
    expect(await screen.findByTestId("deliverable-card")).toBeInTheDocument();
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
    expect(screen.queryByTestId("deliverable-card")).toBeNull();
  });

  /** The function still declares a short video type, so only `reviewableOutput` can take the gallery away. */
  it("has no gallery for a function that reviews no output", async () => {
    render({ functions: [withTrait(businessFunction(), "reviewableOutput", false)] });
    expect(await screen.findByText("This team has no gallery")).toBeInTheDocument();
    expect(screen.queryByTestId("deliverable-card")).toBeNull();
  });

  it("draws the gallery for the same function once it reviews its output", async () => {
    render({ functions: [withTrait(businessFunction(), "reviewableOutput", true)] });
    expect(await screen.findByTestId("deliverable-card")).toBeInTheDocument();
    expect(screen.queryByTestId("work-table")).toBeNull();
  });

  /** Decision 4: hundreds, all alike, are one row each. The task's own page is the same page either way. */
  it("renders a table of rows for a function with hundreds of alike tasks", async () => {
    render({ functions: [withTrait(businessFunction(), "manyInstances", true)] });
    const table = await screen.findByTestId("work-table");
    expect(within(table).getAllByTestId("work-row")).toHaveLength(1);
    expect(within(table).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/tasks/${deliverable().identifier}`);
    expect(within(table).getByText("Short video")).toBeInTheDocument();
    expect(screen.queryByTestId("deliverable-card")).toBeNull();
  });

  /** steady-state.html#deliv: the chips order the gallery. The server's order is not read. */
  it("puts the newest first, and the oldest first on request", async () => {
    const older = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f37", identifier: "MEDA-380", title: "Tulip mania", completedAt: "2026-10-20T09:00:00.000Z" });
    render({ tasks: [older, deliverable()] });
    const user = userEvent.setup();
    let cards = await screen.findAllByTestId("deliverable-card");
    expect(within(cards[0]!).getByText(/Ford/)).toBeInTheDocument();
    expect(within(cards[1]!).getByText("Tulip mania")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Oldest" }));
    cards = screen.getAllByTestId("deliverable-card");
    expect(within(cards[0]!).getByText("Tulip mania")).toBeInTheDocument();
    expect(within(cards[1]!).getByText(/Ford/)).toBeInTheDocument();
  });

  it("counts only the deliverable tasks that are done", async () => {
    render({ tasks: [deliverable(), deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f34", identifier: "MEDA-390", status: "in_review", completedAt: null })] });
    expect(await screen.findByRole("heading", { name: "1 deliverable is published" })).toBeInTheDocument();
  });
});

describe("PublishedWorkPage hand-overs", () => {
  it("counts the documents handed over when nothing is published", async () => {
    const doc = (n: number) => videoArtifact({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f9${n}`, kind: "document", asset: null, title: `Brief ${n}`, producedByAgentId: ids.cmo, producedByAgentName: "Cleo", createdAt: `2026-10-2${n}T09:00:00.000Z` });
    render({ tasks: [], artifacts: [doc(1), doc(2), doc(3)] });
    expect(await screen.findByText("3 documents are handed over and not yet published.")).toBeInTheDocument();
  });
});
