import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { agent, api, company, ids, me } from "@test/fixtures";
import { queryKeys } from "@/lib/api/keys";
import { mockFetch } from "@test/mock-fetch";
import { connectionWorkTitle, type FunctionProgress, type ProgressMeasure } from "@hindsightai/shared";
import { renderWithProviders } from "@test/render";
import { pipeline, pipelineId, stage } from "@/components/pipelines/test-fixtures";
import { businessFunction, rule, commitmentSlot, commitmentSlotDay, deliverable, functionIds, improvement, solution, sreFunction, stagedFunction, team, teamRoutes, withTrait, workProduct } from "@/components/teams/test-fixtures";
import { aHypothesis, aNorthStar } from "@/components/teams/outcome-fixtures";
import { BusinessFunctionPage } from "../../../src/components/business-functions/business-function-page";

jest.mock("react-markdown", () => jest.requireActual("react-markdown/actual"));
jest.mock("remark-gfm", () => jest.requireActual("remark-gfm/actual"));

/** The video entry's required slot, and a recommended slot for Search Console. */
const youtubeSlot = solution().startingWork.connections[0]!;
const searchConsoleSlot = { key: "search-console", label: "Search Console", level: "recommended" as const, unlocks: "Real positions and clicks for each query.", fallback: "The team builds the baseline from web search.", purpose: "Queries and positions", kind: "search-performance" as const, suggested: "googlesearchconsole" };

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/me"), body: me() },
  ...teamRoutes(extra),
];

const render = (slug: string, extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch([...routes(extra), { path: api(`/companies/${ids.company}/pipelines/${pipelineId}`), body: (extra.pipelines ?? [pipeline()])[0] }]);
  return renderWithProviders(<BusinessFunctionPage functionSlug={slug} />, { company: company() });
};

const openOperating = async () => {
  await userEvent.click(await screen.findByRole("tab", { name: "How it runs" }));
  return screen.findByRole("tabpanel", { name: "How it runs" });
};

const openTools = async () => {
  const operating = await openOperating();
  await userEvent.click(within(operating).getByText("Tools and memory settings"));
};

describe("BusinessFunctionPage", () => {
  it("opens on Overview and lets the keyboard switch views without leaving the function", async () => {
    render("example-channel");
    const overview = await screen.findByRole("tab", { name: "Overview", selected: true });
    expect(await screen.findByRole("heading", { name: "Example channel" })).toBeVisible();
    expect(await screen.findByTestId("platform-chip")).toHaveTextContent("YouTube");
    expect(screen.getByText("Function running")).toBeVisible();
    expect(await screen.findByTestId("plan-block")).toBeVisible();
    overview.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(await screen.findByRole("tab", { name: "How it runs", selected: true })).toHaveFocus();
    expect(screen.getByRole("tabpanel", { name: "How it runs" })).toBeVisible();
    expect(screen.queryByTestId("plan-block")).toBeNull();
    await userEvent.keyboard("{ArrowLeft}");
    expect(await screen.findByRole("tabpanel", { name: "Overview" })).toBeVisible();
  });

  it.each([
    ["spending only", rule({ act: "spend" }), "No rule holds a deliverable of this function. The team sends each one out."],
    ["sampled", rule({ setting: { sampleOneIn: 5 } }), "Local Operator approves 1 deliverable in 5 that this function produces."],
    ["every deliverable", rule(), "Local Operator approves every deliverable this function produces."],
  ] as const)("explains the %s approval policy", async (_label, policy, description) => {
    render("example-channel", { rules: [policy] });
    await openOperating();
    expect(await screen.findByText(description)).toBeVisible();
  });

  it("shows the team's lead and role and links to their profile", async () => {
    render("example-channel", {
      teams: [team({ leadAgentId: ids.cmo })],
      agents: [agent({ name: "Battlecard writer", title: "Researcher" }), agent({ id: ids.writer, name: "Another team's editor" })],
    });
    await openOperating();
    const roster = await screen.findByTestId("agent-team");
    expect(within(roster).getByRole("link", { name: /Battlecard writer/ })).toHaveAttribute("href", `/c/acme/teams/video-production/agents/${ids.cmo}`);
    expect(roster).toHaveTextContent("Team lead");
    expect(roster).toHaveTextContent("Researcher");
    expect(roster).not.toHaveTextContent("Another team's editor");
  });

  it("lists a recommended tool once, as not connected, with its Connect task, one line without it and the reason behind Why", async () => {
    render("example-channel", { tasks: [deliverable()], changing: [], improvements: [improvement()], solution: { startingWork: { asksWhatToDo: false, jobs: [], asks: [], connections: [youtubeSlot, searchConsoleSlot] } } });
    await openTools();
    const block = await screen.findByTestId("function-tools");
    expect(within(block).getByRole("heading", { name: "Connections" })).toBeInTheDocument();
    const row = await within(block).findByTestId("tool-search-console");
    expect(within(row).getByTestId("tool-state")).toHaveTextContent("Not connected");
    expect(within(row).getByRole("link", { name: "Connect" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-410");
    expect(row).toHaveTextContent("Without it: The team builds the baseline from web search.");
    expect(within(row).getByText("Why").closest("details")).toHaveTextContent("Real positions and clicks for each query.");
    // The tool is listed once, and no other block lists it.
    expect(within(block).getAllByText("Search Console")).toHaveLength(1);
    expect(screen.queryByTestId("ways-to-do-better")).toBeNull();
  });

  it("links the connected service to its own team permission group", async () => {
    render("example-channel", { kindTools: { "video-hosting": { kind: "video-hosting", label: "Video hosting", tools: [{ identity: "youtube", name: "YouTube", logo: null, connected: true, ways: [{ kind: "connected", through: "direct", connectionId: ids.company }] }] } } });
    await openTools();
    const row = await screen.findByTestId("tool-youtube");
    await waitFor(() => expect(within(row).getByTestId("tool-state")).toHaveTextContent("Connected: YouTube"));
    expect(within(row).getByRole("link", { name: /Connected: YouTube/ })).toHaveAttribute("href", `/c/acme/teams/video-production/settings/tools?function=${functionIds.shorts}&connection=${ids.company}&service=youtube`);
    expect(within(row).queryByRole("link", { name: "Connect" })).toBeNull();
    expect(within(row).queryByText(/Without it/)).toBeNull();
  });

  it("says a required tool is not connected when no tool of its kind is", async () => {
    render("example-channel");
    await openTools();
    const row = await screen.findByTestId("tool-youtube");
    expect(within(row).getByTestId("tool-state")).toHaveTextContent("Not connected");
    expect(row).toHaveTextContent("Part of the work needs it. The team starts without it and asks you when a task needs it.");
    expect(within(row).getByRole("link", { name: "Connect" })).toHaveAttribute("href", "/c/acme/connectors?section=browse&q=YouTube");
  });

  /** A kind the lead raised that the entry does not name: its unlocks is the lead's reason, so the reason shows once. */
  it("gives a raised kind its own row and never prints the same sentence twice", async () => {
    const reason = "A connection to the site lets the Editor publish the approved page.";
    const raised = improvement({ taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa3", identifier: "MEDA-412", label: "Website and CMS", connectorKind: "website", unlocks: reason, why: `${reason}  `, fallback: "The team goes on without it.", cost: "Each approved page needs one manual publish." });
    render("example-channel", { improvements: [raised] });
    await openTools();
    const row = await screen.findByTestId("tool-raised-website");
    expect(row).toHaveTextContent("Without it: Each approved page needs one manual publish.");
    expect(within(row).getAllByText(reason)).toHaveLength(1);
    expect(row.textContent!.split(reason)).toHaveLength(2);
    expect(within(row).getByRole("link", { name: "Connect" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-412");
  });

  it("lists an open question that holds nothing under Ways to do better", async () => {
    const ask = improvement({ kind: "ask", connectorKind: null, label: "Which cars come first?", unlocks: "The order of the first ten videos.", fallback: "" });
    render("example-channel", { improvements: [ask, improvement()] });
    await openTools();
    const block = await screen.findByTestId("ways-to-do-better");
    expect(within(block).getAllByRole("link")).toHaveLength(1);
    expect(within(block).getByRole("link", { name: /Which cars come first/ })).toBeInTheDocument();
  });
  it("draws no ways to do better when there are none", async () => {
    render("example-channel");
    await openTools();
    expect(await screen.findByTestId("function-tools")).toBeVisible();
    expect(screen.queryByTestId("ways-to-do-better")).toBeNull();
  });

  it("uses a non-media function's measure and team destination for its analytics", async () => {
    const fn = { ...sreFunction(), solutionKey: "site-reliability" };
    const measure: ProgressMeasure = {
      better: "higher",
      measureId: ids.task1, key: "requests", name: "Requests served", unit: "count", from: "Telemetry",
      points: [{ day: "2026-10-27", value: 10_000, readings: 1 }, { day: "2026-10-28", value: 12_345, readings: 1 }], lastReadAt: "2026-10-28T09:00:00Z",
      choices: null, target: null, targetBy: null, baseline: null, baselineAt: null,
    };
    const progress: FunctionProgress = {
      businessFunctionId: fn.id, from: "2026-10-27", to: "2026-10-28", choice: null, changes: [],
      measures: [{ ...measure, measureId: ids.task2, key: "events", name: "Logged events" }, measure],
      northStar: aNorthStar({ businessFunctionId: fn.id, measureKeys: [measure.key] }),
      latestStrategyReview: { identifier: "SRE-18", assessment: {
        excerpt: "The cache held up under load.", body: "The cache held up under load.\n\n| Region | Hits |\n| --- | --- |\n| West | 10 |", at: "2026-10-28T10:00:00Z", author: { id: ids.cmo, name: "Duty manager" },
      } },
      goals: [], hypotheses: [aHypothesis({ businessFunctionId: fn.id, title: "Regional cache" })], nextStartsAt: null,
    };
    mockFetch([{ path: api(`/companies/${ids.company}/business-functions/${fn.id}/progress`), body: progress }, ...routes({ functions: [fn], teams: [team({ slug: "reliability" })] })]);
    renderWithProviders(<BusinessFunctionPage functionSlug={fn.slug} />, { company: company() });
    const analytics = await screen.findByTestId("function-analytics");
    expect(analytics).toHaveTextContent("Requests served");
    expect(analytics).toHaveTextContent("12,345");
    expect(analytics).not.toHaveTextContent("Logged events");
    expect(within(analytics).getByRole("link", { name: /analytics/i })).toHaveAttribute("href", `/c/acme/teams/reliability?function=${fn.id}#progress`);
    const plan = await screen.findByTestId("plan-block");
    const assessment = await screen.findByTestId("lead-assessment");
    expect(assessment).toHaveTextContent("The cache held up under load.");
    expect(assessment).toHaveTextContent("Duty manager");
    expect(within(assessment).getByRole("link")).toHaveAttribute("href", "/c/acme/tasks/SRE-18");
    expect(within(assessment).getByRole("table", { hidden: true })).not.toBeVisible();
    await userEvent.click(within(assessment).getByText("Read full report"));
    expect(within(assessment).getByRole("cell", { name: "West" })).toBeVisible();
    const hypothesis = await screen.findByText("Regional cache");
    const decisions = await screen.findByTestId("decisions-from-results");
    expect(analytics.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(plan.compareDocumentPosition(assessment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(assessment.compareDocumentPosition(hypothesis) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(hypothesis.compareDocumentPosition(decisions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the last experiment status visible while refreshing it", async () => {
    const fn = businessFunction();
    fn.traits.hasArms = true;
    const key = queryKeys.experiments(ids.company, fn.id);
    let finish: ((value: { items: [] }) => void) | undefined;
    let refreshing = false;
    mockFetch([
      { path: /\/experiments$/, body: () => refreshing ? new Promise(resolve => { finish = resolve; }) : { items: [] } },
      { path: /\/progress$/, body: { businessFunctionId: fn.id, from: "2026-10-01", to: "2026-10-28", choice: null, changes: [], measures: [], northStar: null, goals: [], hypotheses: [], runningHypothesisTests: [], nextStartsAt: null } },
      ...routes({ functions: [fn] }),
    ]);
    const { client } = renderWithProviders(<BusinessFunctionPage functionSlug={fn.slug} />, { company: company() });
    const status = await screen.findByText("No test is currently recorded for this function.");
    refreshing = true;
    act(() => { void client.invalidateQueries({ queryKey: key }); });
    await waitFor(() => expect(finish).toBeDefined());
    expect(status).toBeVisible();
    await act(async () => { finish!({ items: [] }); });
    expect(status).toBeVisible();
  });

  it("explains when readings and a lead review are still missing", async () => {
    render("example-channel");
    const analytics = await screen.findByTestId("function-analytics");
    expect(analytics).toHaveTextContent("No readings yet.");
    expect(within(analytics).queryByTestId("measure-figure")).toBeNull();
    const assessment = await screen.findByTestId("lead-assessment");
    expect(assessment).toHaveTextContent("No strategy review is available yet.");
    expect(within(assessment).queryByRole("link")).toBeNull();
  });

  it("shows the configured stages, owners and links to the relevant team and pipeline", async () => {
    const workflow = pipeline({ stages: [
      stage("triage", { ownerAgentName: "Duty manager", description: "Classify the incident." }), stage("working"), stage("done"),
    ] });
    render("example-channel", { functions: [stagedFunction()], pipelines: [workflow] });
    const operating = await openOperating();
    const stages = await within(operating).findAllByTestId("pipeline-stage");
    expect(stages).toHaveLength(3);
    expect(stages[0]).toHaveTextContent("Triage");
    expect(stages[0]).toHaveTextContent("Duty manager");
    const instructions = within(stages[0]!).getByText("Classify the incident.");
    expect(instructions).not.toBeVisible();
    await userEvent.click(within(stages[0]!).getByText("Stage instructions"));
    expect(instructions).toBeVisible();
    expect(stages[1]).toHaveTextContent("Working");
    expect(stages[2]).toHaveTextContent("Done");
    for (const [name, href] of [
      ["Stage settings", `/c/acme/pipelines/${pipelineId}/settings`],
      ["Open work board", "/c/acme/teams/video-production/board"],
      ["Work in progress", "/c/acme/teams/video-production/work"],
      ["View approval rules", "/c/acme/teams/video-production/settings/rules"],
      ["Published work", "/c/acme/teams/video-production/published"],
    ] as const) {
      expect(within(operating).getByRole("link", { name })).toHaveAttribute("href", href);
    }
  });

  it("omits stages and publishing cadence for a function without either", async () => {
    render("keep-the-site-up", { functions: [sreFunction()], tasks: [] });
    const operating = await openOperating();
    expect(within(operating).queryByTestId("pipeline-stages")).toBeNull();
    expect(within(operating).queryByText(/publish slots/i)).toBeNull();
  });

  it("shows today's publish slots and the record since the first slot, for a function that promises clock slots", async () => {
    const channel = businessFunction();
    const fourADay = businessFunction({ commitment: { ...channel.commitment!, times: ["09:00", "12:00", "15:00", "20:00"] } });
    render("example-channel", {
      functions: [fourADay],
      slots: {
        [functionIds.shorts]: commitmentSlotDay({
          slots: [
            commitmentSlot({ slotAt: "2026-10-28T14:00:00.000Z" }),
            commitmentSlot({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f92", slotAt: "2026-10-28T17:00:00.000Z" }),
            commitmentSlot({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f93", slotAt: "2026-10-28T20:00:00.000Z", status: "filled", taskId: deliverable().id, taskTitle: "First video", reason: "" }),
          ],
          since: "2026-10-19T13:00:00.000Z",
          totals: { skipped: 25, filled: 12 },
        }),
      },
    });
    await openOperating();
    expect(screen.getByTestId("commitment")).toHaveTextContent("9:00 AM, 12:00 PM, 3:00 PM, 8:00 PM");
    expect(screen.getByText("Daily · Central Time")).toBeVisible();
    await userEvent.click(screen.getByText("Publish slots"));
    const strips = await screen.findAllByTestId("publish-slot");
    expect(strips).toHaveLength(4);
    expect(strips[0]).toHaveTextContent("09:00");
    expect(strips[0]).toHaveTextContent("Skipped");
    expect(strips[0]).toHaveTextContent("Nothing approved");
    expect(strips[1]).toHaveTextContent("12:00");
    expect(strips[2]).toHaveTextContent("15:00");
    expect(strips[2]).toHaveTextContent("Filled");
    expect(strips[2]).toHaveTextContent("First video");
    expect(strips[3]).toHaveTextContent("20:00");
    expect(strips[3]).toHaveTextContent("Open");
    expect(screen.getByRole("heading", { name: "Publish slots: Wednesday 28 October, CT" })).toBeInTheDocument();
    expect(screen.getByText("Since 19 October, 25 of 37 slots were skipped.")).toBeInTheDocument();
  });

  it.each([
    [10_080, "1 a week"],
    [1_440, "1 a day"],
    [120, "1 every 2 hours"],
  ])("names a rate over %i minutes as %s", async (periodMinutes, line) => {
    const fn = businessFunction();
    render("example-channel", { functions: [businessFunction({ commitment: { ...fn.commitment!, kind: "rate", times: [], count: 1, periodMinutes } })] });
    await openOperating();
    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  it("names the team, then the function, in the breadcrumb", async () => {
    render("example-channel");
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(await within(crumbs).findByRole("link", { name: "Video Production" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    expect(crumbs).toHaveTextContent(/^Video Production\s*Example channel$/);
  });

  /** A team named after its one function names it once. */
  it("names a function once when its team has the same name", async () => {
    render("example-channel", { teams: [team({ name: "Example channel" })] });
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(await within(crumbs).findAllByText("Example channel")).toHaveLength(1);
  });

  it("dates the skipped connection in the tools disclosure", async () => {
    const slot = solution().startingWork.connections[0]!;
    const skipped = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", identifier: "MEDA-392", title: connectionWorkTitle(slot), setupSlotKey: slot.key, status: "done", completedAt: "2026-10-28T09:00:00.000Z", resolution: "Skipped." });
    render("example-channel", { tasks: [deliverable(), skipped] });
    await openTools();
    expect(await screen.findByText("Not connected. You skipped it on Oct 28, 2026.")).toBeVisible();
    expect(screen.queryByTestId("platform-chip")).toBeNull();
  });

  it("deletes the function from the foot of the page and goes to its team", async () => {
    const fnPath = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}`);
    const preview = { name: "Example channel", agents: 1, openTasks: 0, closedTasks: 2, routines: 0, measures: 0, rules: 0, documents: 0, toolsToOrganization: [] };
    const calls = mockFetch([
      ...routes(),
      { path: api(`/companies/${ids.company}/pipelines/${pipelineId}`), body: pipeline() },
      { path: `${fnPath}/removal`, body: preview },
      { method: "DELETE", path: fnPath },
    ]);
    renderWithProviders(<BusinessFunctionPage functionSlug="example-channel" />, { company: company() });
    await openOperating();
    await userEvent.click(screen.getByText("Remove this function"));
    const section = await screen.findByTestId("delete-section");
    await userEvent.click(within(section).getByRole("button", { name: "Delete this function" }));
    expect(await screen.findByText("2 closed tasks and the run history stay.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Type Example channel to confirm"), "Example channel");
    await userEvent.click(screen.getByRole("button", { name: "Delete Example channel" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/teams/video-production"));
    expect(calls.filter((call) => call.method === "DELETE").map((call) => call.url)).toEqual([fnPath]);
  });

  it("shows unlinked experiments on the Overview of a function that tests", async () => {
    const fn = withTrait(businessFunction(), "hasArms", true);
    mockFetch([
      ...routes({ functions: [fn] }),
      { path: api(`/companies/${ids.company}/pipelines/${pipelineId}`), body: pipeline() },
      {
        path: api(`/companies/${ids.company}/business-functions/${fn.id}/experiments`),
        body: {
          items: [
            {
              id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a01", companyId: ids.company, businessFunctionId: fn.id, question: "Does a question in the title bring more clicks?", choiceField: "titleStyle",
              values: ["question", "statement"], measureId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a02", expected: "The question wins.", startedAt: "2026-11-01", reviewOn: "2026-11-29", status: "running",
              result: null, keptValue: null, reviewTaskId: null, hypothesisId: null, createdByAgentId: null, createdAt: "2026-11-01T09:00:00.000Z", updatedAt: "2026-11-01T09:00:00.000Z", measureKey: "clicks",
              readout: [{ value: "question", median: 120, sampleSize: 6 }, { value: "statement", median: null, sampleSize: 0 }],
            },
          ],
        },
      },
    ]);
    renderWithProviders(<BusinessFunctionPage functionSlug="example-channel" />, { company: company() });
    const list = await screen.findByTestId("experiments");
    expect(within(list).getByText("Does a question in the title bring more clicks?")).toBeInTheDocument();
  });

  it("draws no test list for a function that does not test", async () => {
    render("example-channel");
    await screen.findByRole("heading", { name: "Example channel" });
    expect(screen.queryByTestId("experiments")).toBeNull();
  });

  it("lists the getting-started steps, each done, open with its task, or not started", async () => {
    const at = "2026-11-30T09:00:00.000Z";
    const fn = businessFunction({
      gettingStarted: [
        { key: "discovery", goal: "Agree what the channel is for", status: "done", taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01", taskIdentifier: "FW-1", taskTitle: "Agree what the channel is for", doneAt: at },
        { key: "plan", goal: "Write the plan", status: "open", taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a02", taskIdentifier: "FW-2", taskTitle: "Write the first plan", doneAt: null },
        { key: "pilot", goal: "Make the pilot", status: "not_started", taskId: null, taskIdentifier: null, taskTitle: null, doneAt: null },
      ],
    });
    render("example-channel", { functions: [fn] });
    const list = await screen.findByTestId("getting-started");
    expect(within(list).getByText("1 of 3 done")).toBeInTheDocument();
    const steps = within(list).getAllByTestId("getting-started-step");
    expect(steps.map((step) => step.getAttribute("data-status"))).toEqual(["done", "open", "not_started"]);
    expect(within(steps[0]!).getByText("Agree what the channel is for")).toBeInTheDocument();
    expect(within(steps[0]!).getByText("Done")).toBeInTheDocument();
    expect(within(steps[0]!).queryByRole("link")).toBeNull();
    expect(within(steps[1]!).getByText("In progress")).toBeInTheDocument();
    expect(within(steps[1]!).getByRole("link", { name: "Open task FW-2" })).toHaveAttribute("href", "/c/acme/tasks/FW-2");
    expect(within(steps[2]!).getByText("Make the pilot")).toBeInTheDocument();
    expect(within(steps[2]!).getByText("Not started")).toBeInTheDocument();
    expect(within(steps[2]!).queryByRole("link")).toBeNull();
  });

  it("draws no getting-started list when the entry declares no steps", async () => {
    render("example-channel");
    await screen.findByRole("heading", { name: "Example channel" });
    expect(screen.queryByTestId("getting-started")).toBeNull();
  });

  it("hides the getting-started list once every step is done", async () => {
    const at = "2026-11-30T09:00:00.000Z";
    const fn = businessFunction({ gettingStarted: [{ key: "pilot", goal: "Make the pilot", status: "done", taskId: null, taskIdentifier: null, taskTitle: null, doneAt: at }] });
    render("example-channel", { functions: [fn] });
    await screen.findByRole("heading", { name: "Example channel" });
    expect(screen.queryByTestId("getting-started")).toBeNull();
  });
});
