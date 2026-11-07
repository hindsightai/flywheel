import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FEATURED_SOLUTION_KEYS } from "@hindsight-os/shared";
import { company } from "@/test/fixtures";
import { useRouter } from "@/i18n/navigation";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { catalogRoutes, invoiceSummary, runningFunction, summary, teamId, videoSolution } from "@/components/catalog/test-fixtures";
import { CatalogPage } from "./catalog-page";

const render = (extra: Parameters<typeof catalogRoutes>[0] = {}) => {
  mockFetch(catalogRoutes(extra));
  return renderWithProviders(<CatalogPage organizationSlug="acme" />, { company: company() });
};

const cardNamed = async (name: string) => {
  const heading = await screen.findByRole("heading", { name });
  const card = heading.closest("[data-testid='solution-card']");
  if (!card) throw new Error(`no card for ${name}`);
  return card as HTMLElement;
};

describe("CatalogPage", () => {
  it("draws one card per solution the route returns", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Publish a daily video" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Collect the money" })).toBeInTheDocument();
    expect(screen.getAllByTestId("solution-card")).toHaveLength(2);
  });

  /** Another agent is writing twelve more solutions. The screen counts nothing and names no key. */
  it("draws a card for a solution this test invented", async () => {
    render({
      summaries: [summary({ key: "answer-support-tickets", name: "Answer support tickets", category: "support" })],
      solutions: [videoSolution({ key: "answer-support-tickets" })],
    });
    expect(await screen.findByRole("heading", { name: "Answer support tickets" })).toBeInTheDocument();
    expect(screen.getAllByTestId("solution-card")).toHaveLength(1);
  });

  /**
   * The row says what the entry is, what the team measures and how many agents run it. Nothing else.
   *
   * It used to carry a cadence, a monthly output and a deliverable name. Nobody had chosen any of those: how
   * often the team publishes is the person's call after they build it, so the row no longer asserts it. The
   * category is the heading over the rows, so no row repeats it.
   */
  it("gives the name, the one line, what the team measures and the agent count", async () => {
    render();
    const card = await cardNamed("Publish a daily video");
    expect(within(card).getByText("Makes a short video every day and reports how it did.")).toBeInTheDocument();
    expect(within(card).getByText("Video views · Engaged views")).toBeInTheDocument();
    expect(within(card).getByText("3 agents")).toBeInTheDocument();
    expect(within(card).queryByText("Marketing")).toBeNull();
  });

  it("draws no measures line for an entry that reports nothing", async () => {
    render({ summaries: [summary({ measures: [] })] });
    const card = await cardNamed("Publish a daily video");
    expect(within(card).queryByText("Measures")).toBeNull();
  });

  /** An older server sends no measures. The list still draws. */
  it("draws a row when the list has no measures field", async () => {
    const { measures: _measures, ...older } = summary();
    render({ summaries: [older as ReturnType<typeof summary>] });
    const card = await cardNamed("Publish a daily video");
    expect(within(card).queryByText("Measures")).toBeNull();
  });

  it("puts each entry under a heading for its category", async () => {
    render();
    expect(await screen.findByRole("heading", { level: 2, name: "Marketing" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Finance" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Pick the work a team will run." })).toBeInTheDocument();
  });

  /** The featured entries come first, in a block of their own, and only on the whole catalog. */
  const featuredSummaries = () => [
    summary({ key: FEATURED_SOLUTION_KEYS[0]!, name: "Featured one" }),
    summary({ key: FEATURED_SOLUTION_KEYS[1]!, name: "Featured two" }),
    invoiceSummary(),
  ];

  it("shows the featured entries first, and not again in the list", async () => {
    render({ summaries: featuredSummaries() });
    const block = (await screen.findByRole("heading", { level: 2, name: "Start with one of these" })).closest("section")!;
    expect(within(block).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Featured one", "Featured two"]);
    expect(screen.getAllByRole("heading", { name: "Featured one" })).toHaveLength(1);
    expect(screen.queryByRole("heading", { level: 2, name: "Marketing" })).toBeNull();
  });

  it("shows no featured block with a category on", async () => {
    globalThis.__hosTestSearch = "category=marketing";
    render({ summaries: featuredSummaries() });
    expect(await screen.findByRole("heading", { level: 2, name: "Marketing" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Start with one of these" })).toBeNull();
  });

  it("reads the search from the URL and writes it back", async () => {
    globalThis.__hosTestSearch = "q=money";
    render();
    expect(await screen.findByRole("heading", { name: "Collect the money" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Publish a daily video" })).toBeNull();
    expect(screen.getByRole("searchbox")).toHaveValue("money");
    await userEvent.type(screen.getByRole("searchbox"), "s");
    expect(useRouter().replace).toHaveBeenLastCalledWith("/catalog/acme?q=moneys", { scroll: false });
  });

  it("claims no cadence and no monthly output", async () => {
    render();
    const card = await cardNamed("Publish a daily video");
    expect(within(card).queryByText(/slots a day/)).toBeNull();
    expect(within(card).queryByText(/a month/)).toBeNull();
  });

  it("opens the solution inside the organization in the path", async () => {
    render();
    const card = await cardNamed("Publish a daily video");
    expect(within(card).getByRole("link", { name: "Publish a daily video" })).toHaveAttribute("href", "/catalog/acme/publish-a-daily-video");
  });

  it("filters on the category in the URL", async () => {
    globalThis.__hosTestSearch = "category=finance";
    render();
    expect(await screen.findByRole("heading", { name: "Collect the money" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Publish a daily video" })).not.toBeInTheDocument();
  });

  /** Part 6: the mock's "Build your own" card. It is drawn as every other card is. */
  const blankSummary = () => summary({ key: "start-from-nothing", name: "Build your own", oneLine: "One agent and an empty mission.", category: "general", roleCount: 1, routineCount: 0 });
  const blankSolution = () =>
    videoSolution({
      key: "start-from-nothing",
      identity: { name: "Build your own", functionName: "New team", oneLine: "One agent and an empty mission.", forWho: "Anybody", category: "general", icon: "plus", variables: [] },
      tracks: null,
      produces: [],
      steps: [],
      startingWork: { asks: [{ key: "first-task", title: "What do you want this team to do first?", detail: "", ask: { verb: "do", instruction: "Say it.", confirmLabel: "Give the team this task", inWords: true }, blocks: true }], connections: [], begins: [] },
    });

  /** "Build your own" is one quiet row after the list, with its own heading. */
  it("draws the entry for any work as one row at the end", async () => {
    render({ summaries: [blankSummary(), summary()], solutions: [videoSolution(), blankSolution()] });
    const card = await cardNamed("Build your own");
    expect(screen.getByRole("heading", { level: 2, name: "Build your own" })).toBeInTheDocument();
    const cards = screen.getAllByTestId("solution-card");
    expect(cards.at(-1)).toBe(card);
    expect(within(card).getByRole("link", { name: "Build your own" })).toHaveAttribute("href", "/catalog/acme/start-from-nothing");
    expect(within(card).queryByText(/What do you want this team to do first\?/)).not.toBeInTheDocument();
  });

  it("shows the card for any work under every category", async () => {
    globalThis.__hosTestSearch = "category=finance";
    render({ summaries: [summary(), invoiceSummary(), blankSummary()], solutions: [videoSolution(), blankSolution()] });
    expect(await screen.findByRole("heading", { name: "Build your own" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Publish a daily video" })).not.toBeInTheDocument();
  });

  it("shows every card for a category nothing declares", async () => {
    globalThis.__hosTestSearch = "category=logistics";
    render();
    expect(await screen.findByRole("heading", { name: "Publish a daily video" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Collect the money" })).toBeInTheDocument();
  });

  it("gives each chip a link, so a person can send one category", async () => {
    render();
    expect(await screen.findByRole("link", { name: /Finance/ })).toHaveAttribute("href", "/catalog/acme?category=finance");
    expect(screen.getByRole("link", { name: /All/ })).toHaveAttribute("href", "/catalog/acme");
  });

  /**
   * A second team from the same solution is allowed, so the card offers the same way in either way.
   *
   * It used to say "This company already runs it" and refuse. A person who runs two YouTube channels needs two
   * teams, and the slug is made free on the server rather than banned here.
   */
  it("offers the same card for a solution the company already runs", async () => {
    render({ functions: [runningFunction()] });
    const card = await cardNamed("Publish a daily video");
    expect(within(card).queryByText(/already runs/)).toBeNull();
    expect(within(card).getByRole("link", { name: "Publish a daily video" })).toHaveAttribute("href", "/catalog/acme/publish-a-daily-video");
  });

  /** The person can see which process already runs here, and reach its team, before building it twice. */
  it("marks a solution that runs here and links to the team that runs it", async () => {
    const team = { id: teamId, companyId: company().id, name: "Media Network", slug: "media-network", leadAgentId: null, leadAgentName: null, agentIds: [], createdAt: "2026-10-28T09:00:00.000Z", updatedAt: "2026-10-28T09:00:00.000Z" };
    render({ functions: [runningFunction()], teams: [team] });
    const card = await cardNamed("Publish a daily video");
    expect(await within(card).findByRole("link", { name: "Running here" })).toHaveAttribute("href", "/c/acme/teams/media-network");
    expect(within(await cardNamed("Collect the money")).queryByText("Running here")).toBeNull();
  });

  /** The catalog has no rail, so the bar says which organization the team is built into, and the way back. */
  it("names the organization the team is built into, and the way back to it", async () => {
    render();
    expect(await screen.findByText("Building in Acme Video")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Acme Video" })).toHaveAttribute("href", "/c/acme");
  });

  /** A person types "competitive" and the card says "competitors". The search finds the word they meant. */
  it("finds a card from a word with a different ending", async () => {
    render({ summaries: [summary({ key: "watch-competitors", name: "Watch competitors", oneLine: "Keeps one card per competitor." }), invoiceSummary()] });
    await screen.findByRole("heading", { name: "Watch competitors" });
    await userEvent.type(screen.getByRole("searchbox"), "competitive");
    expect(screen.getByRole("heading", { name: "Watch competitors" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Collect the money" })).not.toBeInTheDocument();
  });

  it("offers a way out of a search that matches nothing", async () => {
    globalThis.__hosTestSearch = "category=finance";
    render();
    await screen.findByRole("heading", { name: "Collect the money" });
    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    expect(screen.getByText("Nothing matches zzz.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear search" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "See every entry" }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(useRouter().push).toHaveBeenCalledWith("/catalog/acme");
  });

  /** An empty box over an empty category read "Nothing matches .", and offered to clear a box with nothing in it. */
  it("says a category is empty without naming a search", async () => {
    globalThis.__hosTestSearch = "category=research";
    render();
    expect(await screen.findByText("Nothing in this category yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    expect(screen.getByRole("button", { name: "See every entry" })).toBeInTheDocument();
  });

  it("clears only the box on Clear search", async () => {
    render();
    await screen.findByRole("heading", { name: "Collect the money" });
    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("heading", { name: "Collect the money" })).toBeInTheDocument();
    expect(useRouter().push).not.toHaveBeenCalled();
  });

  it("says the catalog is empty when the route returns nothing", async () => {
    render({ summaries: [], solutions: [] });
    expect(await screen.findByText("The catalog has no entry yet")).toBeInTheDocument();
  });
});
