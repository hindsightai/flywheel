import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@/test/fixtures";
import { useRouter } from "@/i18n/navigation";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { catalogRoutes, detectedHarness, runningFunction, teamId, videoSolution } from "@/components/catalog/test-fixtures";
import { SolutionDetail } from "./solution-detail";

const made = {
  teamId,
  businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac02",
  // The response carries the slugs, so the screen routes without refetching a list. The organization slug is
  // here because `start` makes one when the install has none.
  organizationSlug: "acme",
  teamSlug: "video-production",
  businessFunctionSlug: "generated-genius-ai",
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

/**
 * Two ways the same process can run, as `catalog.html#d1` draws them.
 *
 * They share the producer, so switching one off drops only the editor it alone wanted. A sum per strategy
 * would say four agents for a team of three.
 */
const STRATEGIES = [
  { key: "shorts", name: "Shorts", description: "Four a day.", roles: ["producer"], routines: [], output: "4 a day", items: [], on: true, required: false, producesPerMonth: 120 },
  { key: "long-form", name: "Long form", description: "One a week.", roles: ["producer", "editor"], routines: [], output: "1 a week", items: [], on: true, required: false, producesPerMonth: 4 },
];

describe("SolutionDetail", () => {
  /**
   * `specs/mocks/catalog.html#d1`, the discovery screen.
   *
   * It reports the numbers, lists the strategies with a switch on each, says what it hands over in a month,
   * then what it costs. The old screen listed roles, skills and starting work; the mock has none of that.
   */
  it("names the solution and the numbers it will report", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Publish a daily video" })).toBeInTheDocument();
    expect(screen.getByText("Makes a short video every day and reports how it did.")).toBeInTheDocument();
    expect(screen.getAllByTestId("solution-number")).toHaveLength(2);
    expect(screen.getByText("Video views")).toBeInTheDocument();
    expect(screen.getByText("Never read. The team reads the the studio page to fill it.")).toBeInTheDocument();
  });

  /** The roles a solution declares, counted once each, times the number of each. One producer and two editors. */
  it("says what it costs for the team it will hire", async () => {
    render();
    expect(await screen.findByText("3 agents, $60 per month.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set up this process" })).toBeEnabled();
  });

  /**
   * The switches are the point of this screen.
   *
   * A person shapes the team here and the pick hires exactly that, so the figure on the button is the figure
   * they get. Switching one off drops the roles only that strategy wanted.
   */
  it("counts the agents again when a strategy is switched off", async () => {
    render("publish-a-daily-video", { solutions: [videoSolution({ strategies: STRATEGIES })] });
    expect(await screen.findByTestId("strategy-tally")).toHaveTextContent("2 of 2 strategies · 3 agents");
    await userEvent.click(screen.getByRole("switch", { name: "Include Long form" }));
    expect(screen.getByTestId("strategy-tally")).toHaveTextContent("1 of 2 strategies · 1 agent");
    expect(screen.getByText("1 agent, $20 per month.")).toBeInTheDocument();
  });

  /** A function with no line of output has nothing to make, so the last switch on cannot be switched off. */
  it("refuses to switch the last strategy off", async () => {
    render("publish-a-daily-video", { solutions: [videoSolution({ strategies: STRATEGIES })] });
    await userEvent.click(await screen.findByRole("switch", { name: "Include Long form" }));
    expect(screen.getByRole("switch", { name: "Include Shorts" })).toBeDisabled();
    expect(screen.getByText("Keep at least one")).toBeInTheDocument();
  });

  it("lists what it hands over in a month", async () => {
    render("publish-a-daily-video", { solutions: [videoSolution({ outputs: [{ label: "short videos", detail: "Four a day, every day.", countsAssets: true }], firstOutputWithin: "within 24 hours" })] });
    expect(await screen.findByText("Monthly output")).toBeInTheDocument();
    expect(screen.getByText("Four a day, every day.")).toBeInTheDocument();
    expect(screen.getByText("First one published within 24 hours.")).toBeInTheDocument();
  });

  it("picks the solution and goes to the new function's setup queue", async () => {
    const { calls } = render(
      "publish-a-daily-video",
      {},
      [
        { method: "POST" as const, path: api("/solutions/publish-a-daily-video/start"), body: made },
        { path: api(`/companies/${ids.company}/teams`), body: { items: [team] } },
      ],
    );
    await userEvent.click(await screen.findByRole("button", { name: "Set up this process" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/teams/video-production/waiting"));
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/solutions/publish-a-daily-video/start"))).toBe(true);
  });

  /** The pick carries the chosen set, so the server hires what the figure on the button promised. */
  it("sends the strategies that are on", async () => {
    const { calls } = render(
      "publish-a-daily-video",
      { solutions: [videoSolution({ strategies: STRATEGIES })] },
      [
        { method: "POST" as const, path: api("/solutions/publish-a-daily-video/start"), body: made },
        { path: api(`/companies/${ids.company}/teams`), body: { items: [team] } },
      ],
    );
    await userEvent.click(await screen.findByRole("switch", { name: "Include Long form" }));
    await userEvent.click(screen.getByRole("button", { name: "Set up this process" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/start"));
    expect(pick?.body).toEqual({ name: "", strategies: ["shorts"], harness: null });
  });


  /**
   * What the team will run on, read from the machine.
   *
   * The install already detected every harness. The pick took the recommendation without saying so, so a person
   * with two installed never learned there was a choice and never saw which one the team got.
   */
  it("names the harness the hires will run on, and leaves the model to each role", async () => {
    render();
    expect(await screen.findByTestId("runs-on")).toBeInTheDocument();
    expect(screen.getByLabelText("Harness")).toHaveTextContent("Claude Code");
    expect(screen.getByLabelText("Model")).toHaveTextContent("The model each role asks for");
    expect(screen.getByText("2.1.269 · signed in as claude.ai")).toBeInTheDocument();
  });

  /** A harness that is signed out would hire a team that cannot work, so it is not on offer. */
  it("offers no harness that cannot run, and says why", async () => {
    render("publish-a-daily-video", { harnesses: [detectedHarness({ status: "needs_login" })], recommended: null });
    expect(await screen.findByTestId("runs-on-none")).toHaveTextContent("Claude Code is installed but signed out.");
    expect(screen.queryByTestId("runs-on")).not.toBeInTheDocument();
  });

  it("sends the harness the person chose, and the one model they named for the whole team", async () => {
    const { calls } = render(
      "publish-a-daily-video",
      {},
      [
        { method: "POST" as const, path: api("/solutions/publish-a-daily-video/start"), body: made },
        { path: api(`/companies/${ids.company}/teams`), body: { items: [team] } },
      ],
    );
    await userEvent.click(await screen.findByLabelText("Model"));
    await userEvent.click(await screen.findByRole("option", { name: "opus" }));
    await userEvent.click(screen.getByRole("button", { name: "Set up this process" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/start"));
    expect(pick?.body).toMatchObject({ harness: { kind: "claude_local", model: "opus" } });
  });

  /** Untouched means the machine's recommendation and each role's own model, which is what the pick did before. */
  it("sends no harness when nobody touches it", async () => {
    const { calls } = render(
      "publish-a-daily-video",
      {},
      [
        { method: "POST" as const, path: api("/solutions/publish-a-daily-video/start"), body: made },
        { path: api(`/companies/${ids.company}/teams`), body: { items: [team] } },
      ],
    );
    await userEvent.click(await screen.findByRole("button", { name: "Set up this process" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/start"))?.body).toMatchObject({ harness: null });
  });

  it("offers no pick for a solution this company already runs", async () => {
    render("publish-a-daily-video", { functions: [runningFunction()] });
    expect(await screen.findByRole("link", { name: "Open Generated Genius AI" })).toHaveAttribute("href", "/c/acme/f/generated-genius-ai");
    expect(screen.queryByRole("button", { name: "Set up this process" })).not.toBeInTheDocument();
  });
});
