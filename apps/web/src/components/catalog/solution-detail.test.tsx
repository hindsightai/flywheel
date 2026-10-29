import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@/test/fixtures";
import { useRouter } from "@/i18n/navigation";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { catalogRoutes, connectorEntry, runningFunction, teamId } from "@/components/catalog/test-fixtures";
import { SolutionDetail } from "./solution-detail";

const made = {
  teamId,
  businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac02",
  pipelineId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac03",
  agentIds: [],
  skillIds: [],
  routineIds: [],
  documentIds: [],
  caseIds: [],
  measureIds: [],
  kpiIds: [],
  stopIds: [],
};

const team = {
  id: teamId,
  companyId: ids.company,
  name: "Video Production",
  slug: "video-production",
  leadAgentId: null,
  leadAgentName: null,
  agentIds: [],
  createdAt: "2026-10-28T09:00:00.000Z",
  updatedAt: "2026-10-28T09:00:00.000Z",
};

const render = (key = "publish-a-daily-video", extra: Parameters<typeof catalogRoutes>[0] = {}, more: Parameters<typeof mockFetch>[0] = []) => {
  const calls = mockFetch([...more, ...catalogRoutes(extra)]);
  return { calls, ...renderWithProviders(<SolutionDetail solutionKey={key} />, { company: company() }) };
};

describe("SolutionDetail", () => {
  it("says who it will hire, what it will install, and what it will do on day one", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Publish a daily video" })).toBeInTheDocument();
    expect(screen.getByText("Producer")).toBeInTheDocument();
    expect(screen.getByText("2 agents")).toBeInTheDocument();
    expect(screen.getByText("writing-a-hook")).toBeInTheDocument();
    expect(screen.getByText("What should this channel be about?")).toBeInTheDocument();
    expect(screen.getByText("Read the channel")).toBeInTheDocument();
  });

  it("names the numbers it reports and shows no value for one", async () => {
    render();
    expect(await screen.findByText("Video views")).toBeInTheDocument();
    expect(screen.getByText("Never read. The team reads the the studio page to fill it.")).toBeInTheDocument();
    expect(screen.getByText("No function runs this yet, so these numbers have no reading.")).toBeInTheDocument();
  });

  it("says what it will stop at, and that a person can loosen a stop later", async () => {
    render();
    expect(await screen.findByText("Publish the video")).toBeInTheDocument();
    expect(screen.getByText(/Waits on every one/)).toBeInTheDocument();
    expect(screen.getByText("You can loosen a stop later, once the function has a record of clean approvals.")).toBeInTheDocument();
  });

  /** P4.2's traits decide this: the preset says nothing is reviewed, and the solution declares no type that leaves. */
  it("offers no gallery and no review for a solution that produces nothing", async () => {
    render("collect-the-money");
    expect(await screen.findByRole("heading", { name: "Collect the money" })).toBeInTheDocument();
    expect(screen.queryByText("What leaves the company")).not.toBeInTheDocument();
    expect(screen.queryByText("You review each one before it goes out.")).not.toBeInTheDocument();
  });

  it("names what leaves the company, and who reviews it, for a solution that produces one", async () => {
    render();
    expect(await screen.findByText("What leaves the company")).toBeInTheDocument();
    expect(screen.getByText("You review each one before it goes out.")).toBeInTheDocument();
  });

  /**
   * 44 of the 1,622 catalogue entries carry a method. Counted 28 October 2026.
   *
   * The screen states how a slot connects only for those. A slot the catalogue holds nothing for gets the
   * tool's name and its purpose, and no claim about connecting it.
   */
  it("states how a slot connects only where the catalogue holds a method", async () => {
    render("publish-a-daily-video", { connectors: { airtable: [connectorEntry("airtable", [{ key: "sign_in", label: "Sign in to Airtable" }])] } });
    expect(await screen.findByText("Connects by Sign in to Airtable.")).toBeInTheDocument();
    expect(await screen.findByText("A video build tool")).toBeInTheDocument();
    expect(screen.queryByText(/Connects by.*video/)).not.toBeInTheDocument();
  });

  it("states nothing about connecting a slot the catalogue holds no method for", async () => {
    render("publish-a-daily-video", { connectors: { airtable: [connectorEntry("airtable", [])] } });
    expect(await screen.findByText("Airtable")).toBeInTheDocument();
    expect(screen.queryByText(/Connects by/)).not.toBeInTheDocument();
  });

  it("picks the solution and goes to the new function's setup queue", async () => {
    const { calls } = render(
      "publish-a-daily-video",
      {},
      [
        { method: "POST" as const, path: api(`/companies/${ids.company}/solutions/publish-a-daily-video/instantiate`), body: made },
        { path: api(`/companies/${ids.company}/teams`), body: { items: [team] } },
      ],
    );
    await userEvent.click(await screen.findByRole("button", { name: "Pick this process" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/teams/video-production/waiting"));
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/solutions/publish-a-daily-video/instantiate"))).toBe(true);
  });

  it("offers no pick for a solution this company already runs", async () => {
    render("publish-a-daily-video", { functions: [runningFunction()] });
    expect(await screen.findByText("This company already runs it, as Generated Genius AI.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pick this process" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Generated Genius AI" })).toHaveAttribute("href", "/c/acme/f/generated-genius-ai");
  });
});
