import { screen } from "@testing-library/react";
import { agentTrust, api, company, ids, toolCatalogEntry, toolConnection } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ToolsTab } from "./tools-tab";

const co = company();
const base = api(`/companies/${co.id}`);

const routes = (entries: unknown[], trust = agentTrust()): MockRoute[] => [
  { path: `${base}/tool-profiles/effective/agents/${ids.writer}`, body: { items: entries } },
  { path: `${base}/agents/${ids.writer}/trust`, body: trust },
  { path: `${base}/tool-connections`, body: { items: [toolConnection()] } },
];

const open = () => renderWithProviders(<ToolsTab companyId={co.id} agentId={ids.writer} />, { company: co });

describe("the agent's Tools tab", () => {
  it("lists what this agent can reach right now, grouped by the connection it comes from", async () => {
    mockFetch(routes([toolCatalogEntry({ name: "notion__search_pages", riskLevel: "read" })]));
    open();
    expect(await screen.findByText("Notion (team)")).toBeInTheDocument();
    expect(screen.getByText("notion__search_pages")).toBeInTheDocument();
    expect(screen.getByText("Reads")).toBeInTheDocument();
  });

  it("an agent under review says plainly what it may not do, and the sentence is the product's, not a code", async () => {
    mockFetch(routes([], agentTrust({ preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } })));
    open();
    expect(await screen.findByText("While this agent's work is being reviewed, it cannot use connected tools.")).toBeInTheDocument();
  });

  it("an empty list says why it is empty rather than showing nothing", async () => {
    mockFetch(routes([]));
    open();
    expect(await screen.findByText("This agent has no tools yet. Give it access from a connection on the Apps page.")).toBeInTheDocument();
  });
});
