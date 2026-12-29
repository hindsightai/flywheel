import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FEATURED_SOLUTION_KEYS } from "@hindsightai/shared";
import { company } from "@test/fixtures";
import { useRouter } from "@/i18n/navigation";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { catalogRoutes, invoiceSummary, runningFunction, summary, videoSolution } from "@/components/catalog/test-fixtures";
import { CatalogPage } from "../../../src/components/catalog/catalog-page";

const render = (extra: Parameters<typeof catalogRoutes>[0] = {}) => {
  mockFetch(catalogRoutes(extra));
  return renderWithProviders(<CatalogPage organizationSlug="acme" />, { company: company() });
};

const cardNamed = async (name: string) => {
  const heading = await screen.findByRole("heading", { name, level: 3 });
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
   * A card says what the entry is: the tools it works in, its name, its one line and the first number the team
   * moves. The category is already the filter above the grid, so the card does not repeat it. The entry page
   * carries the cadence, the other numbers and the agent count.
   */
  it("gives the name, the one line and the first number the team moves, and no category or agent count", async () => {
    render();
    const card = await cardNamed("Publish a daily video");
    expect(within(card).getByText("Makes a short video every day and reports how it did.")).toBeInTheDocument();
    expect(within(card).getByText("Video views")).toBeInTheDocument();
    expect(within(card).queryByText("Engaged views")).toBeNull();
    expect(within(card).queryByText("Marketing")).toBeNull();
    expect(within(card).queryByText("3 agents")).toBeNull();
  });

  it("shows no number chip for an entry that reports none", async () => {
    render({ summaries: [summary({ key: "quiet-entry", name: "Quiet entry", measures: [] })] });
    const card = await cardNamed("Quiet entry");
    expect(card.querySelector(".font-mono")).toBeNull();
  });

  /** Several tools of each kind, so a person sees that their own tool works. */
  it("draws a logo for every tool the entry can use", async () => {
    render({ summaries: [summary({ key: "run-a-youtube-channel", name: "Run a YouTube channel", tools: ["youtube", "vimeo", "chatgpt"] })] });
    const card = await cardNamed("Run a YouTube channel");
    expect([...card.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual(["/brands/youtube.svg", "/brands/vimeo.svg", "/brands/openai.svg"]);
  });

  it("groups teams into named category sections", async () => {
    render();
    expect(await screen.findByRole("heading", { level: 1, name: "Team catalog" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "Marketing" })).toBeInTheDocument();
    expect(screen.getByText(/Choose the work you want a team to take on/)).toBeInTheDocument();
  });

  /** The featured entries come first, and only on the whole catalog. */
  const featuredSummaries = () => [
    invoiceSummary(),
    summary({ key: FEATURED_SOLUTION_KEYS[1]!, name: "Featured two" }),
    summary({ key: FEATURED_SOLUTION_KEYS[0]!, name: "Featured one" }),
  ];
  const cardNames = () => screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);

  it("shows only featured entries in ranked order for the featured link", async () => {
    globalThis.__hosTestSearch = "category=featured";
    render({ summaries: featuredSummaries() });
    await screen.findByRole("heading", { name: "Featured one" });
    expect(cardNames()).toEqual(["Featured one", "Featured two"]);
  });

  it("keeps the category order with a category on", async () => {
    globalThis.__hosTestSearch = "category=marketing";
    render({ summaries: featuredSummaries() });
    await screen.findByRole("heading", { name: "Featured one" });
    expect(cardNames()).toEqual(["Featured two", "Featured one"]);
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
      startingWork: { asksWhatToDo: false, jobs: [], asks: [], connections: [] },
    });

  /** "Build your own" is the last card, with a dashed edge. */
  it("draws the entry for any work as the last card", async () => {
    render({ summaries: [blankSummary(), summary()], solutions: [videoSolution(), blankSolution()] });
    const card = await cardNamed("Build your own");
    const cards = screen.getAllByTestId("solution-card");
    expect(cards.at(-1)).toBe(card);
    expect(within(card).getByRole("link", { name: "Build your own" })).toHaveAttribute("href", "/catalog/acme/start-from-nothing");
    expect(within(card).queryByText(/What do you want this team to do first\?/)).not.toBeInTheDocument();
  });

  it("keeps the custom team accessible from a filtered category", async () => {
    globalThis.__hosTestSearch = "category=finance";
    render({ summaries: [summary(), invoiceSummary(), blankSummary()], solutions: [videoSolution(), blankSolution()] });
    expect(await screen.findByRole("link", { name: /Build your own/ })).toHaveAttribute("href", "/catalog/acme?category=general");
    expect(screen.queryByRole("heading", { name: "Build your own" })).toBeNull();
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

  /** The catalog has no rail, so the bar says which organization the team is built into, and the way back. */
  it("names the organization the team is built into, and the way back to it", async () => {
    render();
    expect(await screen.findByText("Acme Video")).toBeInTheDocument();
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

it("withholds desktop and mobile counts until the catalog responds", async () => {
  render();
  expect(screen.getByTestId("catalog-skeleton")).toBeInTheDocument();
  expect(screen.queryByText("0")).toBeNull();
  expect(screen.queryByText("All teams (0)")).toBeNull();
  expect(await screen.findByText("All teams (2)")).toBeInTheDocument();
});

it("finds a card by its displayed measure and keeps setup outside the category filters", async () => {
  render({ summaries: [summary({ name: "Follow up", measures: ["Invoices settled"] })] });
  const card = await cardNamed("Follow up");
  expect(within(card).getByText("Invoices settled")).toBeInTheDocument();
  await userEvent.type(screen.getByRole("searchbox"), "invoice");
  expect(screen.getByRole("heading", { name: "Follow up" })).toBeInTheDocument();
  await userEvent.type(screen.getByRole("searchbox"), "s");
  expect(screen.getByRole("heading", { name: "Follow up" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Copy setup prompt" }).closest("aside")).toBeNull();
  await userEvent.type(screen.getByRole("searchbox"), " unseen");
  expect(screen.getByRole("button", { name: "Clear search" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "See every entry" })).toBeNull();
});
