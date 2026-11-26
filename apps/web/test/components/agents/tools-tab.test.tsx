import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { agentTrust, api, company, ids, toolCatalogEntry, toolConnection } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ToolsTab } from "../../../src/components/agents/tools-tab";

const co = company();
const base = api(`/companies/${co.id}`);

const C1 = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac51";
const GMAIL = { connectionId: C1, connectionName: "Composio", identity: "gmail", name: "Gmail", on: true };
const ANALYTICS = { connectionId: C1, connectionName: "Composio", identity: "googleanalytics", name: "Google Analytics", on: true };

const routes = (entries: unknown[], trust = agentTrust(), switches: unknown[] = []): MockRoute[] => [
  { path: `${base}/agents/${ids.writer}/tool-switches`, body: { items: switches } },
  { method: "PUT", path: new RegExp(`/agents/${ids.writer}/tool-switches/[^/]+/[a-z0-9]+$`), body: (body: { on: boolean }, url: string) => ({ ...(url.endsWith("/gmail") ? GMAIL : ANALYTICS), ...body }) },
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
    expect(screen.getByText("Search pages")).toBeInTheDocument();
    expect(screen.queryByText("notion__search_pages")).toBeNull();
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

  describe("the connectors the agent can reach", () => {
    it("lists each tool the agent can reach under its connection, with a switch on by default", async () => {
      mockFetch(routes([], agentTrust(), [GMAIL, ANALYTICS]));
      open();
      expect(await screen.findByText("Composio")).toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "Gmail" })).toBeChecked();
      expect(screen.getByRole("switch", { name: "Google Analytics" })).toBeChecked();
    });

    it("turns one tool off for this agent only", async () => {
      const calls = mockFetch(routes([], agentTrust(), [GMAIL, ANALYTICS]));
      open();
      await userEvent.click(await screen.findByRole("switch", { name: "Google Analytics" }));
      await waitFor(() => expect(calls.find((call) => call.method === "PUT")).toMatchObject({ url: expect.stringContaining(`/tool-switches/${C1}/googleanalytics`), body: { on: false } }));
    });

    it("draws a tool that is off with its switch off", async () => {
      mockFetch(routes([], agentTrust(), [{ ...GMAIL, on: false }]));
      open();
      expect(await screen.findByRole("switch", { name: "Gmail" })).not.toBeChecked();
    });
  });
});
