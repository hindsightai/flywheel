import { screen, waitFor, within } from "@testing-library/react";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { functionIds, improvement } from "@/components/teams/test-fixtures";
import { WaysToDoBetter } from "./ways-to-do-better";

const ofFunction = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/improvements`);
const ofOrganization = api(`/companies/${ids.company}/improvements`);

const raised = improvement({
  taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa2",
  identifier: "MEDA-411",
  label: "Keyword research",
  connectorKind: "keyword-research",
  unlocks: "Real search volumes for each term.",
  fallback: "",
  why: "I estimated the volume of 40 terms from web search.",
  cost: "40 terms have no real volume.",
});

describe("WaysToDoBetter", () => {
  it("shows one row per improvement: the label, what it unlocks and the fallback in use now", async () => {
    mockFetch([{ path: ofFunction, body: { items: [improvement()] } }]);
    renderWithProviders(<WaysToDoBetter functionId={functionIds.shorts} />, { company: company() });
    const block = await screen.findByTestId("ways-to-do-better");
    expect(within(block).getByRole("heading", { name: "Ways to do better" })).toBeInTheDocument();
    const row = within(block).getByRole("link", { name: /Search Console/ });
    expect(row).toHaveTextContent("Unlocks: Real positions and clicks for each query.");
    expect(row).toHaveTextContent("Until then: The team builds the baseline from web search.");
  });

  it("opens the task page of the row", async () => {
    mockFetch([{ path: ofFunction, body: { items: [improvement()] } }]);
    renderWithProviders(<WaysToDoBetter functionId={functionIds.shorts} />, { company: company() });
    expect(await screen.findByRole("link", { name: /Search Console/ })).toHaveAttribute("href", "/c/acme/tasks/MEDA-410");
  });

  it("shows the lead's reason and cost when the lead raised it, and no fallback line when the entry names none", async () => {
    mockFetch([{ path: ofFunction, body: { items: [raised] } }]);
    renderWithProviders(<WaysToDoBetter functionId={functionIds.shorts} />, { company: company() });
    const row = await screen.findByRole("link", { name: /Keyword research/ });
    expect(row).toHaveTextContent("Why: I estimated the volume of 40 terms from web search.");
    expect(row).toHaveTextContent("Without it: 40 terms have no real volume.");
    expect(row).not.toHaveTextContent("Until then:");
  });

  it("reads the list of the organization when no function is named", async () => {
    mockFetch([{ path: ofOrganization, body: { items: [improvement(), raised] } }]);
    renderWithProviders(<WaysToDoBetter />, { company: company() });
    const block = await screen.findByTestId("ways-to-do-better");
    expect(within(block).getAllByRole("link")).toHaveLength(2);
  });

  it("draws nothing when the list is empty", async () => {
    const calls = mockFetch([{ path: ofFunction, body: { items: [] } }]);
    const { client } = renderWithProviders(<WaysToDoBetter functionId={functionIds.shorts} />, { company: company() });
    await waitFor(() => expect(client.getQueryState(["company", ids.company, "business-functions", "one", functionIds.shorts, "improvements"])?.status).toBe("success"));
    expect(calls.some((call) => call.url === ofFunction)).toBe(true);
    expect(screen.queryByTestId("ways-to-do-better")).toBeNull();
  });
});
