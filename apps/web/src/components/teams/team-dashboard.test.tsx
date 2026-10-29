import { screen, within } from "@testing-library/react";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, deliverable, sreFunction, teamRoutes, workProduct } from "@/components/teams/test-fixtures";
import { TeamDashboard } from "./team-dashboard";

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/me"), body: me() },
  { path: api(`/companies/${ids.company}/routines`), body: { items: [] } },
  ...teamRoutes(extra),
];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
};

describe("TeamDashboard", () => {
  it("counts work items in the three team tiles and says so", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(screen.getByText("Published this week").parentElement).toHaveTextContent("1");
    expect(screen.getByText("Waiting on a person").parentElement).toHaveTextContent("1");
    expect(screen.getByText("Functions running").parentElement).toHaveTextContent("1 of 1");
    expect(screen.getByText(/This row counts work items/)).toBeInTheDocument();
  });

  /** The work product is in the same company and never counts as published. */
  it("counts a deliverable as published and leaves the work product out", async () => {
    render({ cases: [deliverable(), workProduct({ status: "resolved", resolvedAt: "2026-10-28T09:00:00.000Z" })] });
    expect((await screen.findByText("Published this week")).parentElement).toHaveTextContent("1");
  });

  it("gives each business function its own card, with its deliverable, its approver and its numbers", async () => {
    render();
    const card = await screen.findByTestId("function-card");
    expect(within(card).getByText("Generated Genius AI")).toBeInTheDocument();
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
    expect(within(card).getByText("Short video")).toBeInTheDocument();
    expect(within(card).getByText("Local Operator")).toBeInTheDocument();
    // Spec section 6.2 rule 1: no number, and the line says what would fill it.
    expect(within(card).getByText("Video views")).toBeInTheDocument();
    expect(within(card).getAllByText("Read from YouTube Studio at 07:00. Nothing read yet.")).toHaveLength(2);
  });

  it("shows what waits on the person, mixed across functions", async () => {
    render();
    const cards = await screen.findAllByTestId("waiting-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/review/${deliverable().id}`);
    expect(within(cards[0]!).getByTestId("approval-chain")).toHaveTextContent("Reviewer signed off");
  });

  it("raises a cause bar while a function is paused, and links to it", async () => {
    render({ functions: [businessFunction({ status: "paused" })] });
    const bar = await screen.findByTestId("cause-bar");
    expect(bar).toHaveTextContent("1 function is not running");
    expect(within(bar).getByRole("link")).toHaveAttribute("href", "/c/acme/f/generated-genius-ai");
  });

  it("puts a platform chip on every published card", async () => {
    render();
    const card = await screen.findByTestId("deliverable-card");
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
  });

  /** Spec section 3: do not render a gallery for a team that was never going to fill one. */
  it("leaves the gallery out when no function declares a deliverable type", async () => {
    render({ functions: [sreFunction()], cases: [] });
    expect(await screen.findByText("Keep the site up")).toBeInTheDocument();
    expect(screen.queryByText("Published work")).toBeNull();
  });
});
