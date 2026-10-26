import { screen, within } from "@testing-library/react";
import { api, company, goalDetail, ids, measuredKeyResult, objectiveStructure, objectiveStructureRoutes } from "@/test/fixtures";
import { apiError, mockFetch } from "@/test/mock-fetch";
import { expectNoHorizontalOverflow } from "@/test/helpers";
import { renderWithProviders } from "@/test/render";
import { ObjectivePage } from "./objective-page";

const renderPage = (slug = "video-1") => renderWithProviders(<ObjectivePage goalSlug={slug} />, { company: company() });

describe("ObjectivePage", () => {
  /**
   * R33, §8.1. One page answers "how will we achieve this objective". On the walk the Boss could not answer it
   * without opening the tree, then each sub-objective, then each project — so the test is that all five parts are
   * on one page at once, in the order the spec sets, and that he opens nothing else to see the structure.
   */
  it("draws the objective, the work that serves it, every sub-objective, and the rail, in that order", async () => {
    mockFetch(objectiveStructureRoutes());
    renderPage();
    expect(await screen.findByTestId("objective-header")).toHaveTextContent("Launch video 1");
    const nodes = screen.getAllByTestId("objective-node");
    expect(nodes).toHaveLength(2);
    // R26: depth first, siblings in the order they were recorded. The page preserves the response's order.
    expect(nodes[0]).toHaveTextContent("Earn a place in the Partner Programme");
    expect(nodes[1]).toHaveTextContent("Keep a week of videos in hand");
    expect(nodes[0]).toHaveTextContent("The channel cannot pay for itself until the platform lets it");
    expect(screen.getByTestId("objective-open-with-you")).toBeInTheDocument();
    expect(screen.getByTestId("objective-in-flight")).toBeInTheDocument();
  });

  /**
   * R28. A project that serves the objective itself and carries no number has nowhere to live under a
   * sub-objective, and on the walk those were the ones that disappeared. It is listed once, at the top, and
   * nowhere else.
   */
  it("lists a project that points at no number once, above the sub-objectives", async () => {
    mockFetch(objectiveStructureRoutes());
    renderPage();
    const section = await screen.findByTestId("objective-own-projects");
    expect(within(section).getAllByRole("listitem")).toHaveLength(1);
    expect(section).toHaveTextContent("What it takes to monetise this channel");
    for (const node of screen.getAllByTestId("objective-node")) expect(node).not.toHaveTextContent("What it takes to monetise this channel");
  });

  /** Each number sits under the sub-objective that owns it (R27), so a number and the work on it are read together. */
  it("puts each number under its own sub-objective", async () => {
    mockFetch(objectiveStructureRoutes());
    renderPage();
    const nodes = await screen.findAllByTestId("objective-node");
    expect(within(nodes[0] as HTMLElement).getAllByTestId("objective-key-result")).toHaveLength(2);
    expect(within(nodes[1] as HTMLElement).getAllByTestId("objective-key-result")).toHaveLength(1);
    expect(nodes[0]).toHaveTextContent("Launch the channel");
    expect(nodes[1]).toHaveTextContent("Pitch the ten brands");
  });

  /** A company whose Chief has not drafted the tree yet says what happens next, rather than drawing empty sections. */
  it("says what to do next when the objective has no sub-objectives yet", async () => {
    mockFetch(objectiveStructureRoutes(objectiveStructure({ nodes: [], objectiveProjects: [], counts: { subObjectives: 0, keyResults: 0, keyResultsOnFindings: 0, projectsByStatus: { planned: 0, active: 0, completed: 0, cancelled: 0 }, openWithBoss: 0 } })));
    renderPage();
    expect(await screen.findByText("No sub-objectives yet")).toBeInTheDocument();
    expect(screen.queryByTestId("objective-node")).toBeNull();
  });

  /**
   * The page counted the objective's own numbers in the header and never showed them. A number hangs off a
   * leaf, and an objective with no sub-objectives is a leaf, so every one-level objective lost all of its.
   */
  it("shows the objective's own numbers, not just a count of them", async () => {
    const own = measuredKeyResult({ goalId: ids.goal, metric: "Assets with verified reuse rights" });
    mockFetch(
      objectiveStructureRoutes(
        objectiveStructure({
          objective: goalDetail({ title: "Make the guide legal and reusable", keyResults: [own] }),
          nodes: [],
          objectiveProjects: [],
        }),
      ),
    );
    renderPage(goalDetail().slug);
    const section = await screen.findByTestId("objective-own-key-results");
    expect(within(section).getByText("Assets with verified reuse rights")).toBeInTheDocument();
  });

  /** The Boss reads this on a phone in a lift. Nothing on it may be wider than the screen (DESIGN.md). */
  it("fits a phone", async () => {
    mockFetch(objectiveStructureRoutes());
    await expectNoHorizontalOverflow(<ObjectivePage goalSlug="video-1" />, { company: company(), settled: "Earn a place in the Partner Programme" });
  });

  it("says the objective does not exist rather than failing silently", async () => {
    mockFetch([{ path: api(`/companies/${ids.company}/goals/by-slug/ghost`), status: 404, body: apiError("not_found", "Goal not found") }]);
    renderPage("ghost");
    expect(await screen.findByText("Objective not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to objectives" })).toHaveAttribute("href", "/c/acme/goals");
  });
});
