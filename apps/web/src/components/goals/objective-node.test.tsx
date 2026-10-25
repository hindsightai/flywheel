import { screen, within } from "@testing-library/react";
import { api, cmo, ids, me, objectiveStructure, structureProject, writer } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import type { StructureNode } from "@/lib/api/structure";
import { ObjectiveNode } from "./objective-node";

const routes = () => [
  { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

const firstNode = (): StructureNode => objectiveStructure().nodes[0] as StructureNode;

const renderNode = (node: StructureNode) => renderWithProviders(<ObjectiveNode node={node} companyId={ids.company} slug="acme" />);

describe("ObjectiveNode", () => {
  /**
   * §8.1 part 4. A sub-objective has to say why it is on the tree, or the Boss cannot argue with it — and the
   * numbers and the work have to be in one section, because "and what is anybody doing about this number" was
   * the question the walk could not answer.
   */
  it("gives the sub-objective its reason, its numbers and its work together", () => {
    mockFetch(routes());
    renderNode(firstNode());
    const node = screen.getByTestId("objective-node");
    expect(within(node).getByRole("heading", { name: "Earn a place in the Partner Programme" })).toBeInTheDocument();
    expect(node).toHaveTextContent("The channel cannot pay for itself until the platform lets it");
    expect(within(node).getAllByTestId("objective-key-result")).toHaveLength(2);
    expect(within(node).getAllByTestId("objective-project")).toHaveLength(1);
  });

  /**
   * A number with nothing behind it is the most useful thing this page can show, so an empty section says it in
   * words rather than rendering as a gap the eye skips.
   */
  it("says in words when a sub-objective has numbers but no work on them", () => {
    mockFetch(routes());
    renderNode({ ...firstNode(), projects: [] });
    expect(screen.getByText("No project is pointed at this sub-objective yet.")).toBeInTheDocument();
  });

  it("says in words when a sub-objective has work but no number to prove it", () => {
    mockFetch(routes());
    renderNode({ ...firstNode(), keyResults: [], projects: [structureProject()] });
    expect(screen.getByText("No key results on this objective.")).toBeInTheDocument();
    expect(screen.getAllByTestId("objective-project")).toHaveLength(1);
  });
});
