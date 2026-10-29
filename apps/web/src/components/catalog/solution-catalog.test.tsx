import { screen, within } from "@testing-library/react";
import { company } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { catalogRoutes, runningFunction, summary, videoSolution } from "@/components/catalog/test-fixtures";
import { SolutionCatalog } from "./solution-catalog";

const render = (extra: Parameters<typeof catalogRoutes>[0] = {}) => {
  mockFetch(catalogRoutes(extra));
  return renderWithProviders(<SolutionCatalog />, { company: company() });
};

const cardNamed = async (name: string) => {
  const heading = await screen.findByRole("heading", { name });
  const card = heading.closest("[data-testid='solution-card']");
  if (!card) throw new Error(`no card for ${name}`);
  return card as HTMLElement;
};

describe("SolutionCatalog", () => {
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

  it("names the numbers a solution reports and shows no value for one", async () => {
    render();
    const card = await cardNamed("Publish a daily video");
    expect(await within(card).findByText("Video views, Engaged views")).toBeInTheDocument();
    expect(within(card).getByText("No function runs this yet, so these numbers have no reading.")).toBeInTheDocument();
  });

  it("gives the cadence, the agent count and the deliverable in one line", async () => {
    render();
    const card = await cardNamed("Publish a daily video");
    expect(await within(card).findByText("2 slots a day · 3 agents · Short video")).toBeInTheDocument();
  });

  /** A solution that produces nothing has no deliverable to name, so the line ends at the agent count. */
  it("leaves the deliverable out of the line for a solution that produces nothing", async () => {
    render();
    const card = await cardNamed("Collect the money");
    expect(await within(card).findByText("An answer within 2 days · 2 agents")).toBeInTheDocument();
  });

  it("filters on the category in the URL", async () => {
    globalThis.__hosTestSearch = "category=finance";
    render();
    expect(await screen.findByRole("heading", { name: "Collect the money" })).toBeInTheDocument();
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
    expect(await screen.findByRole("link", { name: /Finance/ })).toHaveAttribute("href", "/c/acme/catalog?category=finance");
    expect(screen.getByRole("link", { name: /All/ })).toHaveAttribute("href", "/c/acme/catalog");
  });

  /** A second pick is refused with 409. A card that offered one would offer a call that always fails. */
  it("says the company already runs a solution and links to that function", async () => {
    render({ functions: [runningFunction()] });
    const card = await cardNamed("Publish a daily video");
    expect(within(card).getByText("This company already runs it, as Generated Genius AI.")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Open Generated Genius AI" })).toHaveAttribute("href", "/c/acme/f/generated-genius-ai");
    expect(within(await cardNamed("Collect the money")).queryByText(/already runs/)).not.toBeInTheDocument();
  });

  it("says the catalog is empty when the route returns nothing", async () => {
    render({ summaries: [], solutions: [] });
    expect(await screen.findByText("The catalog has no solution yet")).toBeInTheDocument();
  });
});
