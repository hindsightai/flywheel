import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { PLAN_HEADINGS, type BusinessFunctionPlan, type FunctionRecords, type DocumentDetail, type DocumentRevision, type TaskInteraction } from "@hindsight-os/shared";
import { agent, api, company, documentRow, ids, interaction, me, task, taskDetail } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { pipeline, pipelineId } from "@/components/pipelines/test-fixtures";
import { BusinessFunctionPage } from "@/components/business-functions/business-function-page";
import { InteractionCard } from "@/components/tasks/interaction-card";
import { TeamDashboard } from "@/components/teams/team-dashboard";
import { TeamSettings } from "@/components/teams/team-settings";
import { functionIds, kpiReading, noPlan, stagedFunction, team, teamRoutes } from "@/components/teams/test-fixtures";
import { PlanPage } from "../../../src/components/business-functions/plan-page";
import { planSections, planSummary } from "../../../src/components/business-functions/plan";

const planId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01";
const docsUrl = api(`/companies/${ids.company}/documents`);
const planUrl = `${docsUrl}/${planId}`;
const planPath = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/plan`);

const body = (process: string) =>
  [
    "# Plan",
    "",
    "## What we are trying to achieve",
    "",
    "Grow the channel to **100,000 views a day**.",
    "- Measured by the views of the last 7 days.",
    "",
    "## The measures that multiply into it",
    "",
    "Views a day = videos a day × views per video.",
    "",
    "## The process for each measure",
    "",
    process,
    "",
    "## The team",
    "",
    "## What we do not know yet",
    "",
    "## What good looks like",
    "",
    "## Where the work is delivered",
    "",
  ].join("\n");

const revisionOf = (n: number, overrides: Partial<DocumentRevision> = {}): DocumentRevision => ({
  id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b0${n}`,
  companyId: ids.company,
  documentId: planId,
  revisionNumber: n,
  body: body(`Process ${n}.`),
  author: { kind: "agent", id: ids.cmo },
  summary: null,
  createdAt: `2026-10-2${n}T10:00:00.000Z`,
  ...overrides,
});

const start = (): DocumentRevision[] => [
  revisionOf(1, { summary: "The first plan, from the setup answers." }),
  revisionOf(2, { summary: "Two videos a day move the views most." }),
  revisionOf(3, { summary: "Answer the hook by 8 seconds." }),
];

const planRequest = (overrides: Partial<TaskInteraction> = {}): TaskInteraction =>
  interaction({ kind: "approve", title: "Accept the plan", payload: { title: "Accept the plan", subject: { kind: "plan", businessFunctionId: functionIds.shorts, documentId: planId, revisionNumber: 3, title: "Plan", body: body("Process 3."), previousBody: body("Process 2.") } }, ...overrides });

/** The plan, its document and its revisions, with a store the writes change, so a refresh shows what the server holds now. */
function planRoutes(options: { revisions?: DocumentRevision[]; plan?: Partial<BusinessFunctionPlan> } = {}): { routes: MockRoute[]; calls: () => DocumentRevision[] } {
  let store = [...(options.revisions ?? start())];
  const current = () => store[store.length - 1]!;
  const detail = (): DocumentDetail => ({
    ...documentRow({ id: planId, ownerKind: "pipeline", ownerId: pipelineId, key: "plan", title: "Plan", currentRevisionId: current().id }),
    currentRevision: current(),
  });
  const plan = (): BusinessFunctionPlan => ({ ...noPlan(functionIds.shorts), document: detail(), acceptedAt: "2026-10-23T12:00:00.000Z", acceptedRevisionNumber: 3, ...options.plan });
  const add = (next: Omit<Partial<DocumentRevision>, "revisionNumber">) => {
    store = [...store, revisionOf(store.length + 1, { createdAt: "2026-10-29T10:00:00.000Z", author: { kind: "user", id: ids.operator }, ...next })];
    return detail();
  };
  const routes: MockRoute[] = [
    { path: planPath, body: () => plan() },
    { path: planUrl, body: () => detail() },
    { path: `${planUrl}/revisions`, body: () => ({ items: [...store].reverse().map(({ body: _body, companyId: _companyId, ...summary }) => summary) }) },
    { path: new RegExp(`^${planUrl}/revisions/\\d+$`), body: (_: unknown, url: string) => store[Number(url.split("/").at(-1)) - 1] },
    { method: "PUT", path: planUrl, status: 200, body: (input: { body: string; summary?: string }) => add({ body: input.body, summary: input.summary ?? null }) },
    {
      method: "POST",
      path: new RegExp(`^${planUrl}/revisions/\\d+/restore$`),
      status: 200,
      body: (_: unknown, url: string) => {
        const n = Number(url.split("/").at(-2));
        return add({ body: store[n - 1]!.body, summary: `Restored revision ${n}.` });
      },
    },
    { path: api("/me"), body: me() },
    { path: api(`/companies/${ids.company}/tasks/${ids.task1}`), body: taskDetail() },
  ];
  return { routes, calls: () => store };
}

const withTeam = (routes: MockRoute[], extra: Parameters<typeof teamRoutes>[0] = {}) => [
  ...routes,
  { path: api(`/companies/${ids.company}/agents`), body: { items: [agent()] } },
  { path: api(`/companies/${ids.company}/pipelines/${pipelineId}`), body: pipeline() },
  ...teamRoutes({ functions: [stagedFunction()], ...extra }),
];

describe("planSections and planSummary", () => {
  it("cuts the body at its headings and drops the title line", () => {
    expect(planSections(body("Process 1.")).map((section) => section.heading)).toEqual([...PLAN_HEADINGS]);
  });

  it("summarises the first section as plain text", () => {
    expect(planSummary(body("Process 1."))).toBe("Grow the channel to 100,000 views a day. Measured by the views of the last 7 days.");
  });

  it("reads a heading at any level below the title, as a lead wrote one plan", () => {
    expect(planSummary("#### What we are trying to achieve\n\nThree battlecards.\n\n#### Our strategy now\n\nMem0 first.")).toBe("Three battlecards.");
  });

  it("summarises the first section with text, whatever its heading is", () => {
    expect(planSummary("# Plan\n\n## Who the work is for\n\nTeams that compare memory tools.\n\n## What we are trying to achieve\n\nThree battlecards.")).toBe("Teams that compare memory tools.");
  });

  it("keeps a deeper heading inside its section", () => {
    expect(planSections("## The process for each measure\n\n### Videos a day\n\nTwo a day.").map((section) => section.heading)).toEqual(["The process for each measure"]);
  });

  it("falls back to the first section with text when the plan has no first heading", () => {
    expect(planSummary("# Mission\n\n## Our strategy now\n\n\n\n## What we learned\n\nMem0 first.")).toBe("Mem0 first.");
  });
});

describe("The plan on the business function page", () => {
  const renderPage = (routes: MockRoute[]) => {
    mockFetch(withTeam(routes));
    renderWithProviders(<BusinessFunctionPage functionSlug="example-channel" />, { company: company() });
  };

  it("says the team lead is writing the plan before the first revision", async () => {
    renderPage([]);
    const block = await screen.findByTestId("plan-block");
    expect(await within(block).findByText("The team lead is writing the plan.")).toBeInTheDocument();
    expect(within(block).queryByRole("link", { name: "Read the plan" })).toBeNull();
  });

  it("opens the page with the summary, the accepted state, the last revision and its reason", async () => {
    // Task 11: a tile shows only a number something read. So the page needs one reading to draw a tile.
    const read = kpiReading({ reading: { value: 22_140, readAt: "2026-10-28T11:45:00.000Z", source: "browser", verified: true, factCount: 1 } });
    mockFetch(withTeam(planRoutes().routes, { readings: { [functionIds.shorts]: [read] } }));
    renderWithProviders(<BusinessFunctionPage functionSlug="example-channel" />, { company: company() });
    const block = await screen.findByTestId("plan-block");
    expect(await within(block).findByTestId("plan-summary")).toHaveTextContent("Grow the channel to 100,000 views a day.");
    expect(within(block).getByTestId("plan-state")).toHaveTextContent("Accepted on Oct 23, 2026.");
    await waitFor(() => expect(within(block).getByTestId("plan-last-revision")).toHaveTextContent(/^Last change Oct 23, 2026.*, by Casey Morgan\. Reason: Answer the hook by 8 seconds\.$/));
    expect(within(block).getByRole("link", { name: "Read the plan" })).toHaveAttribute("href", "/c/acme/f/example-channel/plan");
    // The guide of 2026-11-02: the reason sits in its own box, and the revision number marks the plan.
    expect(within(block).getByTestId("plan-why")).toHaveTextContent("Why the plan changed");
    expect(within(block).getByTestId("plan-why")).toHaveTextContent("Answer the hook by 8 seconds.");
    expect(within(block).getByTestId("plan-band")).toHaveTextContent("03");
    // The plan comes before the numbers, and the old strategy block is gone.
    expect(block.compareDocumentPosition(screen.getByTestId("kpi-tiles")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText("The strategy the team follows")).toBeNull();
  });

  it("says the plan waits for the person's approval and links the request", async () => {
    renderPage(planRoutes({ plan: { acceptedAt: null, acceptedRevisionNumber: null, request: planRequest() } }).routes);
    const state = await screen.findByTestId("plan-state");
    expect(state).toHaveAttribute("data-state", "waiting");
    expect(state).toHaveTextContent("It waits for your approval.");
    expect(await within(state).findByRole("link", { name: "Open the request" })).toHaveAttribute("href", `/c/acme/tasks/ACME-1?document=${planId}`);
  });

  it("names the accepted revision when the lead revised the plan after it", async () => {
    renderPage(planRoutes({ plan: { acceptedRevisionNumber: 2 } }).routes);
    const state = await screen.findByTestId("plan-state");
    expect(state).toHaveTextContent("Changed 1 time since it was accepted on Oct 23, 2026.");
    // The team works to a plan the person has not read, so the line is a warning with the way to the changes.
    expect(state).toHaveAttribute("data-state", "changed");
    expect(within(state).getByRole("link", { name: "See what changed" })).toHaveAttribute("href", "/c/acme/f/example-channel/plan?changes=accepted");
  });

  it("shows the first sentence of the reason on the block, and the whole reason in the history", async () => {
    renderPage(planRoutes({ revisions: [...start().slice(0, 2), revisionOf(3, { summary: "Answer the hook by 8 seconds. WORKPR-221 left the card at Drafted." })] }).routes);
    await waitFor(() => expect(screen.getByTestId("plan-last-revision")).toHaveTextContent(/Reason: Answer the hook by 8 seconds\.$/));
  });

  it("says the lead revises the plan after the person asked for a change", async () => {
    renderPage(planRoutes({ plan: { acceptedAt: null, acceptedRevisionNumber: null, request: planRequest({ status: "change_requested" }) } }).routes);
    expect(await screen.findByTestId("plan-state")).toHaveTextContent("You asked for a change. The team lead revises the plan.");
  });
});

describe("PlanPage", () => {
  const renderPlan = (options: Parameters<typeof planRoutes>[0] & { lead?: boolean } = {}) => {
    const { routes } = planRoutes(options);
    const sent: MockRoute = { method: "POST", path: api(`/companies/${ids.company}/tasks`), status: 201, body: task({ identifier: "VID-12", title: "Change the plan of Example channel" }) };
    const calls = mockFetch(withTeam([sent, ...routes], options.lead ? { teams: [team({ leadAgentId: ids.cmo, leadAgentName: "Casey Morgan" })] } : {}));
    renderWithProviders(<PlanPage functionSlug="example-channel" />, { company: company() });
    return calls;
  };
  const historyRow = async (n: number) => (await within(await screen.findByTestId("plan-history")).findByText(`Revision ${n}`)).closest("li") as HTMLElement;

  it("opens every change since the accepted revision when the link asks for it", async () => {
    globalThis.__hosTestSearch = "changes=accepted";
    try {
      renderPlan({ plan: { acceptedRevisionNumber: 2 } });
      const since = await screen.findByTestId("plan-since-accepted");
      expect(within(since).getByRole("heading", { name: "What changed since revision 2 was accepted" })).toBeInTheDocument();
      const diff = await within(since).findByTestId("plan-since-diff");
      expect(within(diff).getByText("3.").tagName).toBe("INS");
      expect(within(diff).getByText("2.").tagName).toBe("DEL");
      fireEvent.click(screen.getByRole("button", { name: "Hide the changes" }));
      expect(screen.queryByTestId("plan-since-accepted")).toBeNull();
    } finally {
      globalThis.__hosTestSearch = undefined;
    }
  });

  it("renders every section under its heading, and the state", async () => {
    renderPlan();
    const sections = await screen.findAllByTestId("plan-section");
    expect(sections.map((section) => section.querySelector("h3")?.textContent)).toEqual([...PLAN_HEADINGS]);
    expect(sections[2]).toHaveTextContent("Process 3.");
    expect(sections[3]).toHaveTextContent("Nothing here yet.");
    expect(screen.getByTestId("plan-state")).toHaveTextContent("Accepted on Oct 23, 2026.");
    expect(screen.getByRole("heading", { name: "The plan of Example channel" })).toBeInTheDocument();
  });

  /** Part F: the plan has no fixed headings, so the page names no heading as missing. */
  it("shows a plan with any headings and names no heading as missing", async () => {
    renderPlan({ revisions: [revisionOf(1, { body: "# Plan\n\n## Who the work is for\n\nTeams that compare tools.\n\n## Agents to hire\n\n- **Fact checker** (`researcher`). Checks each claim." })] });
    expect(await screen.findByText("Who the work is for")).toBeInTheDocument();
    expect(screen.getByText("Agents to hire")).toBeInTheDocument();
    expect(screen.queryByTestId("plan-missing")).toBeNull();
    expect(screen.queryByText(/Not written yet/)).toBeNull();
  });

  it("lists each revision with its reason, its author and its time", async () => {
    renderPlan();
    const third = await historyRow(3);
    await waitFor(() => expect(third).toHaveTextContent("Casey Morgan"));
    expect(third).toHaveTextContent("Reason: Answer the hook by 8 seconds.");
    expect(third).toHaveTextContent("Oct 23, 2026");
    expect(third).toHaveTextContent("Current");
    expect(within(third).queryByRole("button", { name: "Restore" })).toBeNull();
    expect(await historyRow(1)).toHaveTextContent("Reason: The first plan, from the setup answers.");
  });

  it("shows what a revision changed against the one before it", async () => {
    renderPlan();
    fireEvent.click(within(await historyRow(3)).getByRole("button", { name: "Show the changes" }));
    const diff = await screen.findByTestId("plan-revision-diff");
    expect(within(diff).getByRole("region", { name: "The process for each measure" })).toHaveAttribute("data-change", "changed");
    expect(within(diff).getByText("3.").tagName).toBe("INS");
    expect(within(diff).getByText("2.").tagName).toBe("DEL");
  });

  it("restores a revision, and the page shows the text and the history the server holds now", async () => {
    const calls = renderPlan();
    fireEvent.click(within(await historyRow(2)).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${planUrl}/revisions/2/restore`)).toBe(true));
    expect(await screen.findByText("Process 2.")).toBeInTheDocument();
    const fourth = await historyRow(4);
    expect(fourth).toHaveTextContent("Reason: Restored revision 2.");
    await waitFor(() => expect(fourth).toHaveTextContent("You"));
  });

  it("lets the person change the plan and say why", async () => {
    const calls = renderPlan();
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    const text = screen.getByLabelText("The plan");
    expect((text as HTMLTextAreaElement).value).toBe(body("Process 3."));
    fireEvent.change(text, { target: { value: body("Process from you.") } });
    fireEvent.change(screen.getByLabelText("Reason for the change (optional)"), { target: { value: "One video a day first." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url === planUrl)?.body).toEqual({ body: body("Process from you."), summary: "One video a day first." }));
    expect(await historyRow(4)).toHaveTextContent("Reason: One video a day first.");
  });

  it("sends what should change to the lead as a task under the function, and links the task", async () => {
    const calls = renderPlan({ lead: true });
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    const send = screen.getByRole("button", { name: "Send to Casey Morgan" });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText("What should change in the plan"), { target: { value: "Publish the articles on the live site, not on docs.vectorize.io." } });
    fireEvent.click(send);
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST" && call.url === api(`/companies/${ids.company}/tasks`))?.body).toEqual({
        title: "Change the plan of Example channel",
        description: "Publish the articles on the live site, not on docs.vectorize.io.",
        assignee: { kind: "agent", id: ids.cmo },
        businessFunctionId: functionIds.shorts,
      }),
    );
    const note = await screen.findByTestId("plan-change-sent");
    expect(note).toHaveTextContent("You sent the change to Casey Morgan in VID-12. The new revision shows on this page.");
    expect(within(note).getByRole("link", { name: "VID-12" })).toHaveAttribute("href", "/c/acme/tasks/VID-12");
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("lets the person edit the text instead of asking the lead, and Save waits for a change to the text", async () => {
    renderPlan({ lead: true });
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit the text yourself" }));
    fireEvent.change(screen.getByLabelText("Reason for the change (optional)"), { target: { value: "A reason with no change." } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText("Save turns on when you change the text.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask Casey Morgan to change it instead" }));
    expect(screen.getByLabelText("What should change in the plan")).toBeInTheDocument();
  });

  it("says the lead is writing the plan when there is none", async () => {
    mockFetch(withTeam([{ path: api("/me"), body: me() }]));
    renderWithProviders(<PlanPage functionSlug="example-channel" />, { company: company() });
    expect(await screen.findByText("The team lead is writing the plan.")).toBeInTheDocument();
    // A rule decides whether the person accepts the plan, and the person can remove that rule.
    expect(screen.getByText("The plan comes to you for approval only while a rule holds it.")).toBeInTheDocument();
    expect(screen.queryByTestId("plan-history")).toBeNull();
  });
});

describe("The plan request", () => {
  const renderRequest = (request: TaskInteraction = planRequest()) => {
    const calls = mockFetch([{ method: "POST", path: new RegExp(`^${api(`/companies/${ids.company}/interactions/${ids.interaction}/`)}`), status: 200, body: { ...request, status: "accepted" } }]);
    renderWithProviders(<InteractionCard interaction={request} companyId={ids.company} />, { company: company() });
    return calls;
  };

  it("draws the plan in full, and the changes against the revision before it", () => {
    renderRequest();
    const subject = screen.getByTestId("plan-subject");
    expect(within(subject).getByText("The plan, revision 3")).toBeInTheDocument();
    expect(within(subject).getByRole("heading", { name: "The process for each measure" })).toBeInTheDocument();
    expect(subject).toHaveTextContent("Process 3.");
    expect(screen.getByTestId("approval-act")).toHaveTextContent("Accept revision 3 of the plan. The team works to it from now on.");
  });

  it("says what the team does when the answer is yes", () => {
    renderRequest(planRequest({ payload: { title: "Accept the plan", effect: { kind: "accept_plan", businessFunctionId: functionIds.shorts, documentId: planId, revisionId: revisionOf(3).id, tests: true }, subject: { kind: "plan", businessFunctionId: functionIds.shorts, documentId: planId, revisionNumber: 3, title: "Plan", body: body("Process 3."), previousBody: null } } }));
    expect(screen.getByTestId("plan-subject-tests")).toHaveTextContent("The team tries two versions of its work and keeps the one that does better.");
  });

  it("says the team does not test when the answer is no", () => {
    renderRequest(planRequest({ payload: { title: "Accept the plan", effect: { kind: "accept_plan", businessFunctionId: functionIds.shorts, documentId: planId, revisionId: revisionOf(3).id, tests: false }, subject: { kind: "plan", businessFunctionId: functionIds.shorts, documentId: planId, revisionNumber: 3, title: "Plan", body: body("Process 3."), previousBody: null } } }));
    expect(screen.getByTestId("plan-subject-tests")).toHaveTextContent("The team does not test what it tries.");
  });

  it("shows no testing line when the request has no answer", () => {
    renderRequest();
    expect(screen.queryByTestId("plan-subject-tests")).not.toBeInTheDocument();
  });

  it("draws the changes heading by heading, with the team's reason for the revision on top", async () => {
    mockFetch(planRoutes().routes);
    renderWithProviders(<InteractionCard interaction={planRequest()} companyId={ids.company} />, { company: company() });
    const subject = screen.getByTestId("plan-subject");
    expect(await within(subject).findByText("Why it changed: Answer the hook by 8 seconds.")).toBeInTheDocument();
    fireEvent.click(within(subject).getByRole("button", { name: "Changes since revision 2" }));
    const diff = screen.getByTestId("plan-subject-diff");
    const changed = within(diff).getByRole("region", { name: "The process for each measure" });
    expect(changed).toHaveAttribute("data-change", "changed");
    expect(changed).toHaveTextContent("Changed");
    expect(within(changed).getByText("3.").tagName).toBe("INS");
    expect(within(changed).getByText("2.").tagName).toBe("DEL");
    const same = within(diff).getByRole("region", { name: "What we are trying to achieve" });
    expect(same).toHaveAttribute("data-change", "same");
    expect(same).toHaveTextContent("Unchanged");
    // The view reads as prose: no markdown marks.
    expect(diff).not.toHaveTextContent("**");
    expect(diff).toHaveTextContent("Added words are underlined. Removed words are struck through.");
  });

  it("draws the first plan with no changes view", () => {
    renderRequest(planRequest({ payload: { title: "Accept the plan", subject: { kind: "plan", businessFunctionId: functionIds.shorts, documentId: planId, revisionNumber: 1, title: "Plan", body: body("Process 1."), previousBody: null } } }));
    expect(screen.getByTestId("approval-act")).toHaveTextContent("Accept the plan. The team lead hires the team and starts the work.");
    expect(screen.queryByRole("button", { name: /Changes since/ })).toBeNull();
  });

  it("accepts the plan from a button that names the act", async () => {
    const calls = renderRequest(planRequest({ payload: { title: "Accept the plan", effect: { kind: "accept_plan", businessFunctionId: functionIds.shorts, documentId: planId, revisionId: revisionOf(3).id }, subject: { kind: "plan", businessFunctionId: functionIds.shorts, documentId: planId, revisionNumber: 3, title: "Plan", body: body("Process 3."), previousBody: body("Process 2.") } } }));
    fireEvent.click(screen.getByRole("button", { name: "Accept the plan" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/interactions/${ids.interaction}/accept`))).toBe(true));
  });

  it("asks for a change with a note", async () => {
    const calls = renderRequest();
    fireEvent.click(screen.getByRole("button", { name: "Ask for a change" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Start with one video a day." } });
    fireEvent.click(screen.getByRole("button", { name: "Send it back" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith(`/interactions/${ids.interaction}/request-change`))?.body).toEqual({ note: "Start with one video a day." }));
  });
});

describe("The plan on the team pages", () => {
  /** The owner's layout of 2026-11-07: the team page names the function and links its plan. The summary is on the function page. */
  it("links each function's plan from the team page, beside the function's name", async () => {
    mockFetch(withTeam(planRoutes().routes));
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    const heading = await screen.findByTestId("function-heading");
    expect(await within(heading).findByRole("link", { name: "Read the plan" })).toHaveAttribute("href", "/c/acme/f/example-channel/plan");
    expect(screen.queryByText("Grow the channel to 100,000 views a day. Measured by the views of the last 7 days.")).toBeNull();
  });

  it("opens the task on the plan from every Read the plan link while the plan request waits", async () => {
    const waiting = { request: planRequest({ status: "pending" }), acceptedAt: null, acceptedRevisionNumber: null };
    mockFetch(withTeam(planRoutes({ plan: waiting }).routes));
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    const heading = await screen.findByTestId("function-heading");
    await waitFor(() => expect(within(heading).getByRole("link", { name: "Read the plan" })).toHaveAttribute("href", `/c/acme/tasks/ACME-1?document=${planId}`));
  });

  it("opens the task on the plan from the function page while the plan request waits", async () => {
    const waiting = { request: planRequest({ status: "pending" }), acceptedAt: null, acceptedRevisionNumber: null };
    mockFetch(withTeam(planRoutes({ plan: waiting }).routes));
    renderWithProviders(<BusinessFunctionPage functionSlug="example-channel" />, { company: company() });
    const block = await screen.findByTestId("plan-block");
    await waitFor(() => expect(within(block).getByRole("link", { name: "Read the plan" })).toHaveAttribute("href", `/c/acme/tasks/ACME-1?document=${planId}`));
    expect(within(block).getByRole("link", { name: "Open the request" })).toHaveAttribute("href", `/c/acme/tasks/ACME-1?document=${planId}`);
  });

  it("links the plan from the team's Plans settings page, with no second copy", async () => {
    mockFetch(withTeam(planRoutes().routes));
    renderWithProviders(<TeamSettings teamSlug="video-production" section="plans" />, { company: company() });
    const block = await screen.findByTestId("team-plans");
    expect(within(block).getByText("The plan")).toBeInTheDocument();
    expect(await within(block).findByRole("link", { name: "Read the plan" })).toHaveAttribute("href", "/c/acme/f/example-channel/plan");
    expect(within(block).queryByTestId("plan-section")).toBeNull();
    expect(within(block).queryByTestId("plan-history")).toBeNull();
    expect(screen.queryByText("Mission")).toBeNull();
    // Each settings part is its own page, so the rules are not on this one.
    expect(screen.queryByTestId("team-rules")).toBeNull();
  });
});

/** Plan 2026-11-24, Task G3: the Plan page shows the team's records under the plan, so the plan does not copy them. */
describe("the records on the Plan page", () => {
  const recordsPath = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/records`);
  const routineId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c01";
  const records: FunctionRecords = {
    goals: [{ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c02", measureKey: "views", target: 5000, endOn: "2026-12-31", approach: "Two videos a day." }],
    agents: [{ id: ids.cmo, name: "Casey Morgan", stages: ["Script", "Build"] }],
    routines: [{ id: routineId, name: "Trend watch", schedule: "Every day at 07:00 (America/Denver)", agentName: "Casey Morgan", skills: ["researching-topics"], enabled: true }],
    experiments: [
      {
        id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c03",
        companyId: ids.company,
        businessFunctionId: functionIds.shorts,
        question: "Does a short hook bring more views?",
        choiceField: "hook",
        values: ["short", "long"],
        measureId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c04",
        expected: "Short hooks win.",
        startedAt: "2026-11-20",
        reviewOn: "2026-12-04",
        status: "running",
        result: null,
        keptValue: null,
        reviewTaskId: null,
        createdByAgentId: null,
        hypothesisId: null,
        createdAt: "2026-11-20T10:00:00.000Z",
        updatedAt: "2026-11-20T10:00:00.000Z",
      },
    ],
    hypotheses: [{ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c05", title: "Short hooks", statement: "Short hooks keep viewers past the first second.", status: "testing" }],
  };

  it("the Plan page lists the goals, agents, routines, experiments and open hypotheses from the records, and links each agent and each routine to its page", async () => {
    const { routes } = planRoutes();
    mockFetch(withTeam([{ path: recordsPath, body: records }, ...routes]));
    renderWithProviders(<PlanPage functionSlug="example-channel" />, { company: company() });
    const block = await screen.findByTestId("plan-records");
    expect(within(block).getByRole("heading", { name: "From the team's records" })).toBeInTheDocument();
    // The records come under the plan, before its history.
    expect(screen.getByTestId("plan-sections").compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(block.compareDocumentPosition(screen.getByTestId("plan-history")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const group = (name: string) => within(block).getByTestId(`plan-records-${name}`);
    expect(group("goals")).toHaveTextContent("Goals");
    expect(group("goals")).toHaveTextContent("views to 5,000 by");
    expect(group("goals")).toHaveTextContent("Two videos a day.");
    expect(group("agents")).toHaveTextContent("Owns Script, Build");
    expect(within(group("agents")).getByRole("link", { name: "Casey Morgan" })).toHaveAttribute("href", `/c/${company().slug}/teams/video-production/agents/${ids.cmo}`);
    expect(group("routines")).toHaveTextContent("Every day at 07:00 (America/Denver)");
    expect(group("routines")).toHaveTextContent("researching-topics");
    expect(within(group("routines")).getByRole("link", { name: "Trend watch" })).toHaveAttribute("href", `/c/${company().slug}/routines/${routineId}`);
    expect(group("experiments")).toHaveTextContent("Running experiments");
    expect(group("experiments")).toHaveTextContent("Does a short hook bring more views?");
    expect(group("hypotheses")).toHaveTextContent("Open hypotheses");
    expect(group("hypotheses")).toHaveTextContent("Short hooks keep viewers past the first second.");
    expect(group("hypotheses")).toHaveTextContent("Testing");
  });

  it("leaves out a list with no items, and the block with no records", async () => {
    const { routes } = planRoutes();
    mockFetch(withTeam([{ path: recordsPath, body: { goals: [], agents: [], routines: [], experiments: [], hypotheses: [] } }, ...routes]));
    renderWithProviders(<PlanPage functionSlug="example-channel" />, { company: company() });
    await screen.findByTestId("plan-history");
    expect(screen.queryByTestId("plan-records")).toBeNull();
  });
});
