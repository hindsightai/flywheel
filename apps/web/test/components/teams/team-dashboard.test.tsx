import { pipeline, pipelineId, stage } from "@/components/pipelines/test-fixtures";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { agent, api, blocked, cmo, company, ids, liveRunItem, me, retiredAgent, writer } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import {
  businessFunction,
  deliverable,
  deliverableType,
  functionIds,
  oneOfEach,
  routine,
  sreFunction,
  team,
  teamRoutes,
  videoArtifact,
  waitingGroup,
  waitingQuestion,
  workProduct,
  layoutFixture, lifecycleFixture,
} from "@/components/teams/test-fixtures";
import { inStage, workProductIds, publishedOutcome, workProductItem } from "@/components/work-products/test-fixtures";
import type { Task, TaskListItem } from "@hindsightai/shared";
import { claudePlanWait } from "@/components/teams/why-nothing-runs";
import { TeamDeliverables } from "@/components/teams/team-deliverables";
import { workProductDetail } from "@/components/work-products/test-fixtures";
import { FunctionDashboardWidgets } from "@/components/teams/function-dashboard-widgets";
import { useRouter } from "next/navigation";
import { TeamDashboard } from "../../../src/components/teams/team-dashboard";

/** The Ford video went out yesterday. The published cards show it. */
const sentFord = () => workProductItem({ stage: inStage("done"), sentOutAt: new Date(Date.now() - 86_400_000).toISOString(), outcome: publishedOutcome(new Date(Date.now() - 86_400_000).toISOString()) });
/** The LEGO video, in Working. */
const openLego = (overrides: Parameters<typeof workProductItem>[0] = {}) => workProductItem({ id: workProductIds.second, title: "LEGO in 60 seconds", ...overrides });
/** The Ford video's task, which names its work product, as the list read answers it. */
const fordTask = (): TaskListItem => ({ ...deliverable(), workProduct: { id: workProductIds.first, title: "Ford Model T in 60 seconds", typeLabel: "Short video", stageId: inStage("done").id, stageName: "Done" }, waitsOnPerson: false, goal: null });

// The dashboard draws the team's routines. A test that wants one names it. The team has one video out and one open.
const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/me"), body: me() },
  // A card reads the file its work product's newest version names, by id.
  ...(extra.artifacts ?? []).map((artifact) => ({ path: api(`/companies/${ids.company}/artifacts/${artifact.id}`), body: artifact })),
  ...teamRoutes({ routines: [], workProducts: [sentFord(), openLego()], ...extra }),
];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
};

/** One request to answer, on its own task. */
const ask = (n: number) =>
  waitingQuestion({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a0${n}`, kind: "questions", title: `Question ${n}`, taskId: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b0${n}`, taskIdentifier: `ACME-1${n}`, taskTitle: `Task ${n}` });

describe("TeamDashboard", () => {
  it("keeps the reviewed decision on the team home after the assignment closes", async () => {
    const summary = "Compare two routes on Friday and keep the faster one.";
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/dashboard-lifecycle`), body: {
        ...lifecycleFixture(), reviewedDecision: { summary, documentId: ids.task1, revisionId: ids.task2, revisionNumber: 3 },
      } }, ...routes(),
    ]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    expect(await screen.findByText(summary)).toBeVisible();
    expect(screen.getByText("Read reviewed version 3")).toBeVisible();
  });

  it("shows the actual live assignment between plan approval and the first item", async () => {
    const fn = sreFunction();
    const live = liveRunItem();
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
        businessFunctionId: fn.id, phase: "kickoff", lead: { id: ids.writer, name: "Wren" }, firstDelivery: "Report",
        steps: [], currentTask: live.task, findings: [],
        plan: { documentId: ids.task2, taskIdentifier: null, status: "accepted", acceptedAt: "2026-05-20T12:00:00Z" }, requests: [], startedWork: null,
      } }, {path: api(`/companies/${ids.company}/runs/live`), body:{items:[live]}},
      ...routes({ functions: [fn], teams: [team({ agentIds: [ids.cmo, ids.writer] })], groups: [], workProducts: [] }),
    ]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    expect(await screen.findByRole("link", {name:"Wren Ito · "+live.task!.title})).toBeVisible();
  });

  it("opens the assignment without promising a plan", async () => {
    const fn = { ...sreFunction(), deliverableTypes: [deliverableType({ label: "Report" })] };
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
        businessFunctionId: fn.id, phase: "kickoff", lead: { id: ids.writer, name: "Wren" }, firstDelivery: "Report",
        assignment: {identifier: "ACME-1", title: "Prepare the briefing", status:"todo"}, leadQueued: true, steps: [], currentTask: { id: ids.task1, identifier: "ACME-1", title: "Prepare a plan" }, findings: [],
        plan: { documentId: null, taskIdentifier: null, status: "preparing", acceptedAt: null }, requests: [], startedWork: null,
      } }, ...routes({ functions: [fn], groups: [], workProducts: [] }),
    ]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    expect(await screen.findByRole("link", {name:"Prepare the briefing"})).toHaveAttribute("href", expect.stringContaining("/tasks/ACME-1"));
    expect(screen.queryByText(/prepare your plan/i)).toBeNull();
  });

  it("uses the function as context when the first delivery is just a type", async () => {
    const fn = { ...sreFunction(), deliverableTypes: [deliverableType({ label: "Report" })] };
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
        businessFunctionId: fn.id, phase: "kickoff", lead: { id: ids.writer, name: "Wren" }, firstDelivery: "Report",
        leadQueued: true, steps: [], currentTask: { id: ids.task1, identifier: "ACME-1", title: "Prepare a plan" }, findings: [],
        plan: { documentId: null, taskIdentifier: null, status: "preparing", acceptedAt: null }, requests: [], startedWork: null,
      } }, ...routes({ functions: [fn], groups: [], workProducts: [] }),
    ]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    expect(await screen.findByRole("heading", { name: fn.name })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Report" })).toBeNull();
    expect(screen.getByText("Wren is queued to prepare your plan.")).toBeVisible();
  });

  it("points a new user to the welcome conversation while the lead prepares the plan", async () => {
    const fn = sreFunction();
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
        businessFunctionId: fn.id, phase: "kickoff", lead: { id: ids.writer, name: "Wren" }, firstDelivery: "Reliability plan",
        introductionTaskId: ids.task1, leadQueued: true, steps: [], currentTask: { id: ids.task1, identifier: "ACME-1", title: "Prepare a plan" }, findings: [],
        plan: { documentId: null, taskIdentifier: null, status: "preparing", acceptedAt: null }, requests: [], startedWork: null,
      } },
      ...routes({ functions: [fn], groups: [], workProducts: [] }),
    ]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    expect(await screen.findByRole("link", { name: "Read the team lead’s message" })).toHaveAttribute("href", expect.stringContaining(`inbox?view=messages&item=${ids.task1}`));
    expect(screen.queryByTestId("team-state")).toBeNull();
    expect(screen.getByText("Wren is queued to prepare your plan.")).toBeVisible();
    expect(screen.getByRole("link", { name: "View task" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(screen.getByRole("heading", { name: "Reliability plan" })).toBeVisible();
    expect(screen.getAllByText("Reliability plan")).toHaveLength(1);
    expect(screen.queryByTestId("nothing-waits")).toBeNull();
    expect(screen.queryByText(/is preparing your plan/)).toBeNull();
  });

  it.each([true, false])("keeps the plan link unless the matching review is actionable (matching %s)", async matching => {
    const fn = sreFunction();
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
        businessFunctionId: fn.id, phase: "kickoff", lead: null, firstDelivery: null,
        steps: [], currentTask: null, findings: [], startedWork: null,
        plan: { documentId: ids.task1, taskIdentifier: "ACME-1", status: "awaiting_approval", acceptedAt: null },
        requests: [{ id: ids.task1, title: "Confirm the proposal", verb: "approve", inboxItem: ids.task1,
          taskIdentifier: matching ? "ACME-1" : "ACME-2" }],
      } },
      ...routes({ functions: [fn], groups: [], workProducts: [] }),
    ]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    expect(await screen.findByRole("link", { name: "Review" })).toBeVisible();
    expect(!!screen.queryByRole("link", { name: "Read the plan" })).toBe(!matching);
  });

  it("opens the selected function's live kickoff request without repeating the team attention row", async () => {
    const fn = sreFunction();
    globalThis.__hosTestSearch = `function=${fn.id}`;
    const req = ask(1);
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
        businessFunctionId: fn.id, phase: "kickoff", lead: { id: ids.writer, name: "Wren" }, firstDelivery: "Reliability plan",
        steps: [], currentTask: { id: ids.task1, identifier: "ACME-1", title: "Prepare a plan" }, findings: [], plan: { documentId: null, taskIdentifier: null, status: "preparing", acceptedAt: null },
        requests: [{ id: req.id, title: req.title, taskIdentifier: req.taskIdentifier, verb: "answer", inboxItem: `question:${req.id}` }], startedWork: null,
      } },
      ...routes({functions: [businessFunction(), fn], groups: [waitingGroup({questions: [req]})]}),
    ]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, {company: company()});
    await screen.findByText("Reliability plan", {exact:false});
    expect(screen.getByRole("heading", { name: "Wren needs your input" })).toBeVisible();
    expect(screen.queryByText("Team lead · Wren")).toBeNull();
    expect(screen.getByRole("link", { name: "Answer" }).compareDocumentPosition(screen.getByText("View task")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("team-state")).toBeNull();
    expect(screen.queryByText("Ask the lead for an update")).toBeNull();
    expect(screen.getByRole("link", {name: "Answer"})).toHaveAttribute("href", expect.stringContaining(encodeURIComponent(`question:${req.id}`)));
    expect(screen.getByRole("tab", {name: fn.name})).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("next-action")).toBeNull();
    expect(screen.queryByTestId("team-progress")).toBeNull();
  });

  it("switches between installed functions by URL and uses the available function after removal", async () => {
    const fn = sreFunction();
    const first = businessFunction();
    const other = {...lifecycleFixture(fn.id), phase:"kickoff", firstDelivery:"Reliability plan", startedWork:null};
    globalThis.__hosTestSearch = `function=${first.id}&view=home`;
    mockFetch([
      {path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body:other},
      ...routes({functions:[first,fn]}),
    ]);
    const tree = renderWithProviders(<TeamDashboard teamSlug="video-production" />, {company:company()});
    expect(await screen.findByRole("heading", {name:"Team outcome"})).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", {name:fn.name}), {button:0});
    expect(useRouter().replace).toHaveBeenCalledWith(expect.stringContaining(`function=${fn.id}&view=home`), {scroll:false});
    globalThis.__hosTestSearch = `function=${fn.id}&view=home`;
    tree.rerender(<TeamDashboard teamSlug="video-production" />);
    expect(screen.queryByRole("heading", {name:"Team outcome"})).toBeNull();
    expect(await screen.findByText("Reliability plan", {exact:false})).toBeVisible();
    globalThis.__hosTestSearch = "function=removed";
    tree.rerender(<TeamDashboard teamSlug="video-production" />);
    expect(await screen.findByRole("tab", {name:first.name})).toHaveAttribute("aria-selected","true");
  });

  it("shows the empty team directly when there are no installed functions", async () => {
    render({functions:[]});
    expect(await screen.findByText("This team has no business function")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByTestId("team-progress")).toBeNull();
  });

  it("shows a lifecycle read failure with retry and keeps the weekly report off screen", async () => {
    mockFetch([{path:api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/dashboard-lifecycle`),status:503,
      body:{error:{code:"internal",message:"Unavailable",requestId:"r"}}}, ...routes()]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, {company:company()});
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByTestId("team-progress")).toBeNull();
    expect(screen.queryByTestId("team-work")).toBeNull();
  });

  /** The rail, the board chip and the overview all say 2 for this queue. The band names one and counts the other. */
  it("counts a held deliverable and a question as 2, and leaves out the sent-back deliverable", async () => {
    render(oneOfEach());
    const next = await screen.findByTestId("next-action");
    expect(within(next).getByRole("link", { name: "1 more waits on you" })).toBeInTheDocument();
  });

  /** The dashboard names the one thing to do next, and the queue holds the rest. The tile counts every one. */
  it("names how many more wait, and links to the queue", async () => {
    render({ groups: [waitingGroup({ questions: [1, 2, 3, 4, 5].map(ask) })] });
    const next = await screen.findByTestId("next-action");
    expect(within(next).getByRole("link", { name: "4 more wait on you" })).toHaveAttribute("href", "/c/acme/teams/video-production/waiting");
    expect(screen.queryByTestId("waiting-grid")).toBeNull();
    // The band is the one place that counts the queue on the page.
    expect(screen.queryByText(/wait for you|to approve\./)).toBeNull();
  });

  /** Run six: the tile said 1 and the panel said nothing waits, because the panel left out the proposed rule. */
  it("names a proposed rule as the next thing to do when it waited longest", async () => {
    const rule = { id: "01a19270-0000-7000-8000-0000000000a1", kind: "rule" as const, text: "Never name a customer in a card.", reason: "The person said so in the setup answers.", agentId: ids.writer, agentName: "Wren Ito", businessFunctionId: null, teamSlug: "video-production", cleanInARow: 0, offers: [], since: "2026-10-01T03:08:00.000Z" };
    render({ groups: [waitingGroup({ questions: [ask(1)], rules: [rule] })] });
    const next = await screen.findByTestId("next-action");
    expect(next).toHaveTextContent("Never name a customer in a card.");
    expect(within(next).getByRole("link", { name: "Decide" })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=rule:01a19270-0000-7000-8000-0000000000a1");
    expect(within(next).getByRole("link", { name: "1 more waits on you" })).toBeInTheDocument();
  });

  /** The first run of a real lead, 2026-11-30: the lead asked for a sign-in, and Home said "Waits on you" above "Nothing waits on you". */
  it("names a sign-in an agent asked for as the next thing to do, and does not say that nothing waits", async () => {
    const signIn = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01", kind: "sign_in" as const, account: "YouTube channel @example", purpose: "The team uploads to the channel.", seenInBrowser: null, agentId: ids.cmo, agentName: "Producer", since: "2026-11-18T20:08:17.617Z" };
    render({ groups: [waitingGroup({ questions: [], signIns: [signIn] })] });
    const next = await screen.findByTestId("next-action");
    expect(next).toHaveTextContent("Sign in to YouTube channel @example");
    expect(next).toHaveTextContent("The team uploads to the channel.");
    expect(within(next).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/c/acme/inbox?view=browser&item=access_request:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01");
    expect(screen.queryByTestId("nothing-waits")).toBeNull();
    expect(screen.queryByText("Nothing waits on you")).toBeNull();
  });

  /** When nothing waits, the first block says so in one plain line. */
  it("says that nothing waits on you when the queue is empty", async () => {
    render({ groups: [] });
    const empty = await screen.findByTestId("nothing-waits");
    expect(empty).toHaveTextContent("Nothing waits on you");
    expect(empty).toHaveTextContent(/^Nothing waits on you$/);
    expect(screen.queryByTestId("next-action")).toBeNull();
    expect(screen.getAllByText("Nothing waits on you")).toHaveLength(1);
  });

  /** PRD 4.4: the person can tell a quiet team from a stalled one. */
  it("keeps detailed strategy behind a disclosure after current work", async () => {
    render();
    const outcome = await screen.findByTestId("team-outcome");
    const progress = await screen.findByTestId("team-progress");
    expect(progress.compareDocumentPosition(outcome) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(outcome.closest("details")).not.toHaveAttribute("open");
    screen.getByText("Goals, experiments and decisions").click();
    // The function has no north star yet. The tile links to the function's settings.
    expect(await within(outcome).findByRole("link", { name: "Set it yourself" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/functions");
    expect(within(outcome).getByTestId("hypotheses")).toHaveTextContent("No hypothesis yet.");
    // PRD 4.11: the decisions follow the numbers.
    const decisions = await screen.findByTestId("decisions-from-results");
    expect(progress.compareDocumentPosition(decisions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await within(decisions).findByText("No decision from results yet.")).toBeInTheDocument();
  });

  it("does not promise a start date before the linked goal is approved", async () => {
    const task = workProduct({ status:"scheduled", startsAt:"2026-11-21T09:00:00.000Z" });
    const scheduled = { ...task, goal:{id:ids.task1,measureKey:"views",target:40,endOn:"2026-12-01",proposed:true} };
    render({ groups: [], tasks: [scheduled] });
    expect(await screen.findByText("Work starts after goal approval.")).toBeVisible();
    expect(screen.queryByTestId("next-work-starts")).toBeNull();
  });

  it("says when the next work starts when work waits on the schedule and none is in progress, and does not call the team stalled", async () => {
    const planned = [
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f47", status: "scheduled", startsAt: "2026-11-28T09:00:00.000Z" }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f48", status: "scheduled", startsAt: "2026-11-21T09:00:00.000Z" }),
    ];
    mockFetch([...routes({ groups: [], tasks: planned }), { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } }]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    expect(await screen.findByTestId("next-work-starts")).toHaveTextContent("Next work starts Nov 21, 2026, 9:00 AM.");
    expect(screen.queryByTestId("nothing-waits")).toBeNull();
    expect(screen.queryByTestId("why-nothing-runs")).toBeNull();
  });

  it("does not say when the next work starts while work is in progress", async () => {
    render({ groups: [], tasks: [workProduct({ status: "in_progress" }), workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f47", status: "scheduled", startsAt: "2026-11-21T09:00:00.000Z" })] });
    await screen.findByTestId("nothing-waits");
    expect(screen.queryByTestId("next-work-starts")).toBeNull();
  });

  /** The oldest request is the next thing to do. */
  it("names the oldest request as the next thing to do", async () => {
    const newer = { ...ask(1), since: "2026-10-30T09:00:00.000Z" };
    const older = { ...ask(2), since: "2026-10-21T09:00:00.000Z" };
    render({ groups: [waitingGroup({ questions: [newer, older] })] });
    const next = await screen.findByTestId("next-action");
    expect(next).toHaveTextContent("Task 2");
    expect(next).not.toHaveTextContent("Task 1");
    expect(within(next).getByRole("link", { name: "Answer" })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=question:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a02");
  });

  /** The agent's name is its role, so nothing else says which agent leads the team. */
  it("marks the team's lead in the list of agents and in its accessible name", async () => {
    render({ agents: [cmo(), writer()], teams: [team({ leadAgentId: ids.cmo, agentIds: [ids.cmo, ids.writer] })] });
    const list = await screen.findByTestId("team-agents");
    expect(await within(list).findByRole("link", { name: `${cmo().name}, lead` })).toHaveTextContent("Lead");
    expect(within(list).getByRole("link", { name: writer().name })).not.toHaveTextContent("Lead");
  });

  /** The card leads with what the person must do. The task's name is secondary. The button says what it does. */
  it("leads with the request's title, and opens a plan on its task with the plan expanded", async () => {
    const documentId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f71";
    render({ groups: [waitingGroup({ questions: [waitingQuestion({ kind: "approve", reads: "plan", readFirst: true, documentId, title: "Accept the plan of SEO content", taskIdentifier: "MYORGA-3", taskTitle: "Write the plan" })] })] });
    const next = await screen.findByTestId("next-action");
    expect(within(next).getByText("Accept the plan of SEO content")).toBeInTheDocument();
    expect(next).toHaveTextContent(/Write the plan\. Example channel\. It has waited/);
    expect(within(next).getByRole("link", { name: "Read the plan" })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=question:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b71");
  });

  /** WORKPR-46: a held tool call reads from its payload. The stored title "Approve <tool> for <team>" said nothing. */
  it("names a held tool call by who wants what, with the agent's reason under it", async () => {
    const question = waitingQuestion({ kind: "approve", reads: "action", title: "Approve Composio remote workbench for Marketing team", taskIdentifier: "WORKPR-46", taskTitle: "Approve Composio remote workbench for Marketing team", agentName: "Editor", held: { kind: "tool_call" as const, agentId: null, connectionName: "Composio", tool: "Composio remote workbench", riskLevel: "destructive" as const, runsCode: true, reason: "Compare pages by clicks and read the window with the routine's exact page filter.", ruleAct: "delete_outside" as const, ruleText: "Ask me before you delete or overwrite anything outside Flywheel.", remembers: false } });
    render({ groups: [waitingGroup({ questions: [question] })] });
    const next = await screen.findByTestId("next-action");
    expect(within(next).getByText("Editor wants to run code in Composio")).toBeInTheDocument();
    expect(next).toHaveTextContent(/Compare pages by clicks and read the window with the routine's exact page filter\. Example channel\. It has waited/);
    expect(next).not.toHaveTextContent("Approve Composio remote workbench");
  });

  /** A deliverable keeps its review page, with the decision in view. */
  it("opens a deliverable on its review page", async () => {
    const question = waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f72", kind: "approve", reads: "deliverable", title: "Send out the Ford video", taskIdentifier: "MEDA-387", taskTitle: "Ford Model T" });
    render({ groups: [waitingGroup({ questions: [question] })] });
    const next = await screen.findByTestId("next-action");
    expect(within(next).getByRole("link", { name: "Review the deliverable" })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=question:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f72");
    expect(screen.queryByTestId("cause-bar")).toBeNull();
  });

  /** A request with nothing to read opens its task, and the task page opens on the form. */
  it("opens a request with nothing to read on its task", async () => {
    render({ groups: [waitingGroup({ questions: [waitingQuestion({ kind: "approve", title: "Approve it", taskIdentifier: "MEDA-387" })] })] });
    const next = await screen.findByTestId("next-action");
    expect(within(next).getByRole("link", { name: "Approve or send back" })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=question:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b71");
  });

  /**
   * `day-zero.html#team`: "Setting up the YouTube channel: 2 of 8 settled", then the four states as a row.
   *
   * The four states come from the setup tasks: settled is done; waits on you is a task with a request the
   * queue holds; an agent is doing it when an agent moves its task; blocked when its task is blocked for a reason
   * that needs action.
   */
  describe("why nothing is running", () => {
    it("says the function is still setting up, and counts what waits on the person", async () => {
      render({ functions: [businessFunction({ status: "setting_up" })], groups: [waitingGroup()] });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("Example channel is still setting up. 1 thing waits on you before it starts.");
      expect(within(why).getByRole("link", { name: "Open the queue" })).toHaveAttribute("href", "/c/acme/teams/video-production/waiting");
      // The one reason. The bar for work that waits on a person stays out.
      expect(screen.queryByTestId("cause-bar")).toBeNull();
    });

    it("counts only what waits under the function that is setting up", async () => {
      render({
        functions: [businessFunction({ status: "setting_up" }), businessFunction({ id: functionIds.sre, name: "SEO content", slug: "seo-content" })],
        groups: [waitingGroup({ questions: [ask(1)] }), waitingGroup({ businessFunctionId: functionIds.sre, businessFunctionName: "SEO content", businessFunctionSlug: "seo-content", questions: [ask(2), ask(3)] })],
      });
      expect(await screen.findByTestId("why-nothing-runs")).toHaveTextContent("Example channel is still setting up. 1 thing waits on you before it starts.");
    });

    it("names how many functions are setting up when there are several", async () => {
      render({
        functions: [businessFunction({ status: "setting_up" }), businessFunction({ id: functionIds.sre, name: "SEO content", slug: "seo-content", status: "setting_up" })],
        groups: [waitingGroup({ questions: [ask(1)] }), waitingGroup({ businessFunctionId: functionIds.sre, businessFunctionName: "SEO content", businessFunctionSlug: "seo-content", questions: [ask(2), ask(3)] })],
      });
      expect(await screen.findByTestId("why-nothing-runs")).toHaveTextContent("2 functions are still setting up. 3 things wait on you before they start.");
    });

    /** The run failed at setup. Nothing on the team's screens said so. The agent is the first reason, by name. */
    it("says an agent on the team is stopped, with its sentence, before any other reason", async () => {
      const stopped = agent({ name: "Wren Ito", runtime: { ...agent().runtime, blockedReason: blocked("setup_invalid", { agent: "Wren Ito", detail: "The 'sonnet' model is not supported" }) } });
      render({ functions: [businessFunction({ status: "setting_up" })], groups: [waitingGroup()], agents: [stopped] });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("Wren Ito is stopped. Wren Ito's coding tool refused its setup: The 'sonnet' model is not supported. Change its setup on the agent page, then start it again.");
      expect(within(why).getByRole("link", { name: "Open the agent" })).toHaveAttribute("href", `/c/acme/agents/${stopped.id}`);
    });

    /** The live run showed "3 agents stopped" for three agents that had only checked in and found nothing to do. */
    it("does not call an agent stopped when its sentence asks nothing of the person", async () => {
      const idle = agent({ name: "Wren Ito", runtime: { ...agent().runtime, blockedReason: blocked("nothing_actionable", { agent: "Wren Ito" }) } });
      render({ functions: [businessFunction()], groups: [], agents: [idle] });
      expect(await screen.findByTestId("team-progress")).toBeInTheDocument();
      expect(screen.queryByText(/is stopped/)).toBeNull();
    });

    it("says every agent on the team is paused, and links to the agents", async () => {
      render({ functions: [businessFunction()], groups: [], agents: [agent({ status: "paused" })] });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("Every agent on this team is paused. Nothing runs until one is resumed.");
      expect(within(why).getByRole("link", { name: "Open the agents" })).toHaveAttribute("href", "/c/acme/agents");
    });

    /** A paused agent that is not on this team says nothing about this team. */
    it("counts only the agents on the team", async () => {
      render({ functions: [businessFunction()], groups: [], agents: [agent(), agent({ id: ids.writer, status: "paused" })] });
      expect(await screen.findByTestId("team-state")).toBeInTheDocument();
      expect(screen.queryByTestId("why-nothing-runs")).toBeNull();
    });

    /** A team that finished its work is not broken. "Open the routines" told the person nothing they needed. */
    it("draws no bar when the team finished its work and no routine is on", async () => {
      render({ functions: [businessFunction()], groups: [], tasks: [], routines: [] });
      expect(await screen.findByTestId("nothing-waits")).toBeInTheDocument();
      expect(screen.queryByTestId("why-nothing-runs")).toBeNull();
      expect(screen.queryByText(/The team has nothing to do/)).toBeNull();
    });

    it("says the function is paused, and links to it", async () => {
      render({ functions: [businessFunction({ status: "paused" })] });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("Example channel is paused.");
      expect(within(why).getByRole("link", { name: "Open the function" })).toHaveAttribute("href", "/c/acme/f/example-channel");
    });

    /**
     * The speed check of 2026-11-02, F1. Open work, no run queued or running, and nothing waits on the person.
     * The dashboard said "Nothing waits on you" and gave no cause. The person waited until they pressed Wake.
     */
    it("does not present an API rate limit as a plan limit or an elapsed retry as upcoming", () => {
      const retryAt = "2099-12-07T15:00:00Z";
      const at = Date.parse(retryAt);
      const lead = agent({ id: ids.cmo, harness: { kind: "claude_local", config: {} } });
      const task = workProduct({ status: "in_progress", assignee: { kind: "agent", id: lead.id } });
      expect(claudePlanWait({ ...task, blockedReason: blocked("provider_quota", { detail: "API rate limit", retryAt }) }, [lead], at - 1000)).toBeNull();
      expect(claudePlanWait({ ...task, blockedReason: blocked("provider_quota", { providerPlan: "claude", retryAt }) }, [lead], at)).toBeNull();
    });

    it.each([true, false])("shows the local day and time of the Claude plan retry (legacy blocker: %s)", async legacy => {
      const retryAt = "2099-12-07T15:00:00.000Z";
      const lead = agent({ id: ids.cmo, harness: { kind: "claude_local", config: {} } });
      const task = workProduct({ status: "in_progress", assignee: { kind: "agent", id: lead.id },
        blockedReason: blocked("provider_quota", { detail: "You've hit your weekly limit · resets 3pm (UTC)", retryAt,
          ...(!legacy && { providerPlan: "claude", resetAt: retryAt }) }) });
      const retryUrl = api(`/companies/${ids.company}/teams/${team().id}/retry-plan-limit`);
      const calls = mockFetch([...routes({ tasks: [task], groups: [], agents: [lead] }),
        { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } },
        { method: "POST", path: retryUrl, status: 204 }]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
      const notice = (await screen.findByText("Claude’s weekly plan limit has been reached")).closest('[role="status"]')!;
      expect(notice).toHaveTextContent(/Monday, Dec 7.*3:00 PM UTC/);
      expect(notice).toHaveTextContent(/automatic retry/i);
      fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
      await waitFor(() => expect(calls.some(call => call.method === "POST" && call.url === retryUrl)).toBe(true));
      if (legacy) expect(notice).not.toHaveTextContent("Expected reset");
      else expect(notice).toHaveTextContent("Expected reset");
      expect(screen.queryByTestId("why-nothing-runs")).toBeNull();
    });

    it("says the team has stalled when work is open, nothing runs and nothing waits on you", async () => {
      const lead = agent({ id: ids.cmo, name: "Team lead" });
      const calls = mockFetch([
        ...routes({ groups: [], agents: [lead], teams: [team({ leadAgentId: ids.cmo, leadAgentName: "Team lead" })] }),
        { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } },
      ]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveAttribute("role", "status");
      expect(why).not.toHaveClass("bg-danger/10");
      expect(why).toHaveTextContent("1 task is open. The team is idle. Nothing needs your attention.");
      expect(within(why).getByRole("link", { name: "Ask for an update" })).toHaveAttribute("href", `/c/acme/inbox?team=video-production&item=compose&updateFrom=${ids.cmo}`);
      expect(calls.some(call => call.method === "POST")).toBe(false);
    });

    /**
     * Functional teams, section 4.3. A team holds several functions, and each function has its own lead.
     *
     * The bar named the team's lead. The team's lead was active, and the lead whose work did not run was another.
     */
    it("names the lead of the function whose work does not run, when that is not the team's lead", async () => {
      const teamLead = agent({ id: ids.cmo, name: "Team lead" });
      const longFormLead = agent({ id: ids.writer, name: "Wren Ito", status: "paused" });
      const longForm = businessFunction({ id: functionIds.sre, name: "Long form", slug: "long-form", leadAgentId: ids.writer });
      const longFormTask = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", businessFunctionId: functionIds.sre });
      mockFetch([
        ...routes({
          groups: [],
          agents: [teamLead, longFormLead],
          teams: [team({ leadAgentId: ids.cmo, leadAgentName: "Team lead", agentIds: [ids.cmo, ids.writer] })],
          functions: [businessFunction({ leadAgentId: ids.cmo }), longForm],
          tasks: [deliverable(), workProduct(), longFormTask],
        }),
        { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } },
      ]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("2 tasks are open.");
      // A paused lead runs nothing when woken, so the bar opens its page to resume it.
      expect(within(why).getByRole("link", { name: "Open Wren Ito" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
    });

    const verification = (nextCheckAt: string | null): NonNullable<TaskListItem["finalStageWait"]> => ({
      policyId: ids.writer, evidenceType: "delivery", revisionId: ids.cmo, observationId: ids.writer, ownerId: ids.writer, waitsOnBoss: false, nextCheckAt,
    });
    const futureRelease = "2099-12-04T17:00:00Z";
    const upload = { ...workProduct({ status: "in_progress" }), finalStageWait: verification(futureRelease) };
    const dependent = (id: string, identifier: string, blocker: string) =>
      workProduct({ id, identifier, status: "blocked", blockedReason: blocked("dependency", { blocker }) });
    const first = dependent(ids.writer, "MEDA-389", upload.identifier);
    const second = dependent(ids.cmo, "MEDA-390", first.identifier);
    const capTask = workProduct({ id: ids.writer, identifier: "MEDA-389", status: "todo", blockedReason: blocked("wip_cap", { capacityFunctionId: functionIds.shorts, waiting: 3, cap: 2 }) });
    const quietDashboard = (tasks: (Task & Pick<TaskListItem, "finalStageWait">)[]) => {
      mockFetch([...routes({ groups: [], tasks, functions: [businessFunction(), sreFunction()] }), { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } }]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    };

    it("distinguishes booked checks from missing evidence and preserves the stalled count", async () => {
      quietDashboard(Array.from({ length: 6 }, (_, index) => ({
        ...workProduct({ status: "in_progress", id: crypto.randomUUID(), identifier: `MEDA-${500 + index}` }),
        finalStageWait: verification(index < 4 ? futureRelease : null),
      })));
      expect(await screen.findByTestId("capacity-wait")).toHaveTextContent("The team will check delivery");
      expect(screen.getByTestId("why-nothing-runs")).toHaveTextContent("2 tasks are open.");
    });

    it("follows every dependency to a scheduled release without guessing a cap", async () => {
      quietDashboard([{ ...second, status: "todo" }, first, upload]);
      const wait = await screen.findByTestId("capacity-wait");
      expect(wait).toHaveTextContent("2 tasks waiting for work to go out. The team will check delivery at Dec 4, 2099, 5:00 PM.");
      expect(wait).not.toHaveTextContent("limit");
      expect(screen.queryByTestId("why-nothing-runs")).toBeNull();
    });

    it("shows the recorded count and limit with only the function's own release time", async () => {
      const other = { ...upload, businessFunctionId: functionIds.sre, id: ids.cmo, identifier: "MEDA-390", finalStageWait: verification("2099-12-03T10:00:00Z") };
      quietDashboard([other, capTask, upload]);
      expect(await screen.findByTestId("capacity-wait")).toHaveTextContent("3 finished work products are waiting to go out (limit 2). The team will check delivery at Dec 4, 2099, 5:00 PM.");
    });

    it("keeps runnable work visible alongside the capacity wait", async () => {
      quietDashboard([capTask, upload, workProduct({ id: ids.cmo, identifier: "MEDA-390" })]);
      expect(await screen.findByTestId("why-nothing-runs")).toHaveTextContent("1 task is open.");
      expect(screen.getByTestId("capacity-wait")).toHaveTextContent("limit 2");
    });

    it("recognizes a scheduled capacity hold with no known release time", async () => {
      quietDashboard([{ ...capTask, status: "scheduled", startsAt: "2020-01-01T00:00:00Z" }]);
      const wait = await screen.findByTestId("capacity-wait");
      expect(wait).toHaveTextContent("limit 2");
      expect(wait).not.toHaveTextContent("check delivery at");
      expect(screen.queryByTestId("next-work-starts")).toBeNull();
    });

    it("keeps a dependency with a missing blocker and its dependents in the stalled count", async () => {
      quietDashboard([second, { ...first, blockedReason: blocked("dependency", { blocker: `${upload.identifier}, MEDA-999` }) }, upload]);
      expect(await screen.findByTestId("why-nothing-runs")).toHaveTextContent("2 tasks are open.");
    });

    it("shows the team is on track after release while a publication check is booked", async () => {
      quietDashboard([second, first, { ...upload, finalStageWait: verification(futureRelease) }]);
      expect(await screen.findByTestId("capacity-wait")).toHaveTextContent("The team is on track");
      expect(screen.queryByTestId("why-nothing-runs")).toBeNull();
    });

    it("keeps an overdue release and its dependency chain in the stalled count", async () => {
      quietDashboard([second, first, { ...upload, finalStageWait: verification("2020-12-04T17:00:00Z") }]);
      expect(await screen.findByTestId("why-nothing-runs")).toHaveTextContent("3 tasks are open.");
    });

    it("excludes a task waiting for browser capacity from the stalled task count", async () => {
      const waiting = workProduct({ status: "blocked", blockedReason: blocked("browser_capacity", {}) });
      mockFetch([
        ...routes({ groups: [], tasks: [waiting, workProduct({ id: ids.writer, title: "Edit the next video" })] }),
        { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } },
      ]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
      expect(await screen.findByTestId("why-nothing-runs")).toHaveTextContent("1 task is open.");
    });

    it("counts only work that can move now when the team is also awaiting a release", async () => {
      const upload = { ...workProduct({ status: "in_progress" }), finalStageWait: verification(futureRelease) };
      mockFetch([
        ...routes({ groups: [], tasks: [upload, workProduct({ id: ids.writer, title: "Verify the previous release" })] }),
        { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } },
      ]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
      expect(await screen.findByTestId("why-nothing-runs")).toHaveTextContent("1 task is open.");
    });

    it("does not say the team has stalled while an agent on the team has a run queued or running", async () => {
      mockFetch([...routes({ groups: [] }), { path: api(`/companies/${ids.company}/runs/live`), body: { items: [liveRunItem({ agent: { id: ids.cmo, name: "Team lead", slug: "team-lead" } })] } }]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
      expect(await screen.findByTestId("team-state")).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByTestId("why-nothing-runs")).toBeNull());
    });

    it("shows the next action, and no red bar, when only a person's answer holds the team", async () => {
      render();
      expect(await screen.findByTestId("next-action")).toBeInTheDocument();
      expect(screen.queryByTestId("why-nothing-runs")).toBeNull();
    });
  });

});

describe("TeamDashboard and the team settings page", () => {
  it("leaves the plan block and the rules to the team settings page", async () => {
    render();
    expect(await screen.findByTestId("team-progress")).toBeInTheDocument();
    expect(screen.queryByTestId("team-plans")).toBeNull();
    expect(screen.queryByTestId("team-rules")).toBeNull();
  });
});

describe("TeamDashboard routines", () => {
  /** The owner removed the routines from the dashboard. The function pages and the team settings list them. */
  it("lists no routine, and does not read the routines", async () => {
    mockFetch(routes({ routines: [routine()] }));
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    await screen.findByTestId("team-progress");
    expect(screen.queryByTestId("team-routines")).toBeNull();
    expect(screen.queryByText("Daily start")).toBeNull();
    expect((global.fetch as jest.Mock).mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith("/routines"))).toEqual([]);
  });
});

describe("TeamDashboard agents and settings", () => {
  const renderWith = (agents: ReturnType<typeof agent>[], live: { items: ReturnType<typeof liveRunItem>[] }) => {
    mockFetch([...routes({ groups: [], agents, teams: [team({ agentIds: agents.map((one) => one.id) })] }), { path: api(`/companies/${ids.company}/runs/live`), body: live }]);
    return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
  };

  it("links each agent of the team inside the team, and leaves out a retired one", async () => {
    renderWith([agent(), writer(), retiredAgent()], { items: [] });
    const agents = await screen.findByTestId("team-agents");
    expect(await within(agents).findByRole("link", { name: "Wren Ito" })).toHaveAttribute("href", `/c/acme/teams/video-production/agents/${ids.writer}/overview`);
    expect(within(agents).getByRole("link", { name: "Casey Morgan" })).toBeInTheDocument();
    expect(within(agents).queryByRole("link", { name: /Old Hand/ })).toBeNull();
  });

  it("marks an agent with a running run", async () => {
    renderWith([agent(), writer()], { items: [liveRunItem({ agent: { id: ids.writer, name: "Wren Ito", slug: "wren-ito" } })] });
    expect(await screen.findByRole("link", { name: "Wren Ito, working now" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Casey Morgan" })).toBeInTheDocument();
  });

  /** The rail's Team settings row is on every team page. The header does not repeat it. */
  it("leaves Team settings out of the page header", async () => {
    render();
    expect(await screen.findByTestId("page-header")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Team settings" })).toBeNull();
  });
});

describe("TeamDashboard header", () => {
  const renderLive = (live: { items: ReturnType<typeof liveRunItem>[] }, extra: Parameters<typeof teamRoutes>[0] = {}) => {
    mockFetch([...routes({ agents: [agent(), writer()], teams: [team({ agentIds: [ids.cmo, ids.writer] })], ...extra }), { path: api(`/companies/${ids.company}/runs/live`), body: live }]);
    return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
  };

  /** DESIGN.md, the vocabulary, rule 3: the breadcrumb names the team, so the body does not repeat it. */
  it("names the team in the breadcrumb only, with no line that counts functions and agents", async () => {
    render();
    await screen.findByTestId("team-progress");
    expect(within(screen.getByTestId("page-header")).getByText("Video Production")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Video Production" })).toBeNull();
    expect(screen.queryByText(/business function\. .* agents?\./)).toBeNull();
  });

  /** The rail's rule: green only while an agent of the team runs now. The words carry the state, so a screen reader reads it. */
  it("keeps distinct assignments visible when several agents run", async () => {
    const first = liveRunItem();
    const second = liveRunItem({agent: {id: ids.cmo, name: "Lee", slug: "lead"},
      task: {...first.task!, id: ids.task2, title: "Check source coverage", identifier: "ACME-81"} });
    renderLive({items: [first,second]}, {groups: []});
    expect(await screen.findByRole("link", {name:"Lee · Check source coverage"})).toHaveAttribute("href", "/c/acme/tasks/ACME-81");
    expect(screen.getByRole("link", {name: "Wren Ito · "+first.task!.title})).toBeVisible();
  });

  it("shows the active work and owner instead of an empty queue message and update prompt", async () => {
    const item = liveRunItem();
    renderLive({ items: [item] }, { groups: [] });
    await waitFor(() => expect(screen.getByTestId("team-state")).toHaveAttribute("data-state", "working"));
    expect(await screen.findByRole("link", { name: `Wren Ito · ${item.task!.title}` })).toHaveAttribute("href", `/c/acme/tasks/${item.task!.identifier}`);
    expect(screen.queryByTestId("nothing-waits")).toBeNull();
    expect(screen.queryByText("Ask the lead for an update")).toBeNull();
  });

  it("says Working now while an agent of the team runs", async () => {
    renderLive({ items: [liveRunItem()] });
    const state = await screen.findByTestId("team-state");
    await waitFor(() => expect(state).toHaveAttribute("data-state", "working"));
    expect(state).toHaveTextContent("Working now");
  });

  /** Next for you already says what waits. The state line does not say it a second time. */
  it("says nothing in the state line when no agent runs and Next for you names what waits", async () => {
    renderLive({ items: [liveRunItem({ run: { ...liveRunItem().run, status: "queued" } })] });
    await screen.findByTestId("next-action");
    await screen.findByTestId("team-agents");
    expect(screen.queryByTestId("team-state")).toBeNull();
  });

  it("says Idle when no agent runs and nothing waits", async () => {
    renderLive({ items: [] }, { groups: [] });
    const state = await screen.findByTestId("team-state");
    expect(state).toHaveAttribute("data-state", "idle");
    expect(state).toHaveTextContent("Idle");
  });
});

describe("TeamDashboard words", () => {
  /** Principle 6: a person reads the name of the work, never a task key. The title and the button say the same verb. */
  it("names the work product in Next for you, and the button says the same verb", async () => {
    const review = waitingQuestion({ kind: "approve", reads: "deliverable", title: "Send out the short video: MEDA-387", taskId: deliverable().id, taskIdentifier: "MEDA-387", taskTitle: "Ford Model T (Review)" });
    render({ tasks: [fordTask()], groups: [waitingGroup({ questions: [review] })] });
    const next = await screen.findByTestId("next-action");
    expect(within(next).getByText("Ford Model T in 60 seconds")).toBeInTheDocument();
    expect(within(next).getByRole("link", { name: "Review the short video" })).toBeInTheDocument();
    expect(next).not.toHaveTextContent("MEDA-387");
  });
});

describe("TeamDashboard with a gallery in the saved layout", () => {
  const gallery = (extra: Parameters<typeof teamRoutes>[0] = {}) => render({richLayout:true, ...extra});
  /** The newest version of the Ford video names its file. The card plays that file (MYORGA-818). */
  const naming = (id: string) => ({ title: null, text: "", by: null, mediaArtifactId: id });
  const withVideo = () => ({ workProducts: [{ ...sentFord(), preview: naming(videoArtifact().id) }, openLego()], artifacts: [videoArtifact({ workProductId: workProductIds.first })] });

  it("draws Next for you, analytics, What the team made and All activity, and none of the text blocks", async () => {
    gallery(withVideo());
    const next = await screen.findByTestId("next-action");
    const made = await screen.findByTestId("team-deliverables");
    const progress = await screen.findByTestId("team-progress");
    const activity = screen.getByRole("link", { name: "All activity" });
    const order = [next, progress, made, activity];
    for (const [index, element] of order.slice(1).entries()) expect(order[index]!.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("team-work")).toBeNull();
    expect(screen.queryByTestId("hypotheses")).toBeNull();
    expect(screen.queryByTestId("decisions-from-results")).toBeNull();
    // The goal is a line on the chart, so the north star and goal tiles are gone too.
    expect(screen.queryByTestId("team-outcome")).toBeNull();
  });

  it("plays the video of each work product in its card, and says the stage of one with nothing to watch", async () => {
    gallery(withVideo());
    const made = await screen.findByTestId("team-deliverables");
    const cards = await within(made).findAllByTestId("deliverable-card");
    const ford = cards.find((card) => card.textContent?.includes("Ford Model T"))!;
    expect(within(ford).getByTestId("deliverable-video")).toHaveAttribute("src", expect.stringContaining("/content"));
    expect(ford).toHaveTextContent("Published");
    const lego = cards.find((card) => card.textContent?.includes("LEGO in 60 seconds"))!;
    expect(within(lego).queryByTestId("deliverable-video")).toBeNull();
    expect(lego).toHaveTextContent("Nothing to watch yet.");
  });

  it("links a script awaiting approval to the visible review of its exact revision", async () => {
    const item = openLego({ flags: { waitingOnYou: true, blocked: false, blockedReason: null },
      preview: { title: "Deliverable", by: null, mediaArtifactId: null, text: "# Tower crane script v12\n\n" + "Internal revision notes. ".repeat(120) } });
    const review = { taskId: ids.task1, threadId: ids.task2, revisionId: ids.task3, revisionNumber: 18 };
    mockFetch([{ path: api(`/companies/${ids.company}/work-products/${item.id}`), body: workProductDetail({ id: item.id, pendingDocumentReview: review }) }]);
    renderWithProviders(<TeamDeliverables companyId={ids.company} slug="acme" items={[item]} allHref="/all" />, { company: company() });
    const link = await screen.findByRole("link", { name: /Tower crane script v12.*Review this version/ });
    expect(link).toHaveAttribute("href", `/c/acme/inbox?view=all&item=${review.threadId}`);
    expect(screen.getByText("Awaiting your approval · Version 18")).toBeVisible();
    expect(screen.queryByText(/Internal revision notes/)).toBeNull();
  });

  it.each([
    ["article", "published", "https://example.substack.com/p/first", true],
    ["report", "published", "https://research.example.org/report", true],
    ["report", "draft_uploaded", "https://research.example.org/draft", false],
    ["report", "published", "javascript:alert(1)", false],
    ["report", "published", null, false],
  ] as const)("links a %s card for %s with reference %s to its available destination", (type, status, reference, external) => {
    const item = workProductItem({ title: "Issue one", type: { ...openLego().type, key: type, label: type, deliverableMedia: null },
      outcome: { ...sentFord().outcome!, status, externalReference: reference },
      preview: { title: "Read issue one", text: "", mediaArtifactId: null, by: null } });
    renderWithProviders(<TeamDeliverables cardLink="published_work" companyId={ids.company} slug="acme" items={[item]} allHref="/all" />, { company: company() });
    const card = within(screen.getByTestId("deliverable-card"));
    const internal = `/c/acme/work/${item.id}`;
    expect(card.getByRole("link", { name: "Issue one" })).toHaveAttribute("href", external ? reference : internal);
    expect(card.getByTestId("deliverable-sheet-title")).toHaveTextContent("Issue one");
    if (external) expect(card.getByRole("link", { name: "Work details" })).toHaveAttribute("href", internal);
  });

  it("shows a custom team's current document before it has a cover or a review", () => {
    const item = workProductItem({ title: "Quarterly report", function: { id: functionIds.shorts, slug: "research", name: "Research" },
      type: { ...openLego().type, key: "report", label: "Report", deliverableMedia: "file" },
      preview: { title: "Forecast draft", text: "These are the opening words of the forecast.", mediaArtifactId: null, by: null } });
    renderWithProviders(<TeamDeliverables companyId={ids.company} slug="acme" items={[item]} allHref="/all" />, { company: company() });
    expect(screen.getByTestId("deliverable-sheet")).toBeVisible();
    expect(screen.getByTestId("deliverable-summary")).toHaveTextContent("opening words");
    expect(screen.getByRole("link", { name: "Quarterly report" })).toHaveAttribute("href", `/c/acme/work/${item.id}`);
    expect(screen.queryByText("Review this version")).toBeNull();
  });

  /** 2026-11-22, Short 6, MYORGA-818: a 10 s working clip, attached after the final, played as the work. */
  it("plays the file the newest version names, not a newer clip", async () => {
    const clip = videoArtifact({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9abd", workProductId: workProductIds.first, createdAt: new Date().toISOString(), asset: { ...videoArtifact().asset!, id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9abe", url: "/api/v1/assets/clip/content" } });
    gallery({ workProducts: [{ ...sentFord(), preview: naming(videoArtifact().id) }, openLego()], artifacts: [clip, videoArtifact({ workProductId: workProductIds.first })] });
    const cards = await within(await screen.findByTestId("team-deliverables")).findAllByTestId("deliverable-card");
    const ford = cards.find((card) => card.textContent?.includes("Ford Model T"))!;
    expect(await within(ford).findByTestId("deliverable-video")).toHaveAttribute("src", videoArtifact().asset!.url);
  });

  it("shows no video for a work product whose newest version names none, whatever is attached", async () => {
    gallery({ artifacts: [videoArtifact({ workProductId: workProductIds.first })] });
    expect(await screen.findByTestId("team-progress")).toBeInTheDocument();
    expect(screen.queryByTestId("deliverable-video")).toBeNull();
  });

  /** 2026-11-21: the person killed a Short on MYORGA-614. Its old draft still played on the team page. */
  it("leaves out a work product that was stopped, even with a video", async () => {
    const killed = workProductItem({ id: workProductIds.second, title: "LEGO in 60 seconds", closedAt: new Date().toISOString(), stopReason: "The person killed this video." });
    gallery({ workProducts: [{ ...sentFord(), preview: naming(videoArtifact().id) }, { ...killed, preview: naming("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9abc") }], artifacts: [videoArtifact({ workProductId: workProductIds.first }), videoArtifact({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9abc", workProductId: workProductIds.second })] });
    const cards = await within(await screen.findByTestId("team-deliverables")).findAllByTestId("deliverable-card");
    expect(cards.map((card) => card.textContent?.includes("LEGO in 60 seconds"))).toEqual([false]);
  });

  it("keeps the terminal stage and distinct evidence in default rows without repeating the title", async () => {
    const fn = businessFunction();
    const sample = sentFord();
    fn.deliverableTypes = [deliverableType({ id: sample.type.id, isDeliverable: false, fields: [
      { name: "method", label: "Method", kind: "text", choice: true, required: false, identity: false },
      { name: "unpaid", label: "Outstanding", kind: "number", choice: false, required: false, identity: false },
    ] })];
    const item = { ...sample, fields: { method: "Wire", unpaid: 0, notes: "hidden text" }, stage: {...sample.stage!, name: "Reconciled", isTerminal: true},
      outcome: {...sample.outcome!, status: "completed" as const, publicationExpected: false, completedAt: sample.createdAt},
      preview: {title:"Transfer matched", text:"Transfer matched", by:null, mediaArtifactId:null} };
    const layout = layoutFixture();
    layout.revision = 0;
    layout.definition.widgets=[{id:"activity",kind:"inventory",title:"Recent work",typeId:item.type.id,view:"table",filter:"all",columns:[],pageSize:10,showPreview:true}];
    layout.definition.sections=[{id:"dashboard",kind:"widgets",widgetIds:["activity"]}];
    mockFetch(routes({functions:[fn],workProducts:[item]}));
    renderWithProviders(<FunctionDashboardWidgets fn={fn} layout={layout} teamSlug="operations" />, {company:company()});
    expect(await screen.findByRole("link", {name:"Transfer matched"})).toBeVisible();
    expect(screen.getAllByText("Transfer matched")).toHaveLength(1);
    expect(screen.getByText("Wire")).toBeVisible();
    expect(screen.getByText("0")).toBeVisible();
    expect(screen.queryByText("hidden text")).toBeNull();
    expect(screen.getByText("Reconciled")).toBeVisible();
    expect(screen.getByText(/Completed/)).toBeVisible();
  });

  it("offers the completed attachment directly when it has no visual preview", async () => {
    const attachment = videoArtifact();
    attachment.asset = { ...attachment.asset!, contentType: "application/pdf" };
    const sample = sentFord();
    const fn = businessFunction({ deliverableTypes: [deliverableType({ id: sample.type.id, completedBy: "internal_assignment" })] });
    const item = { ...sample, outcome: { ...sample.outcome!, status: "completed" as const, completedAt: sample.createdAt },
      preview: { title: "Final report", text: "", by: null, mediaArtifactId: attachment.id } };
    const layout = layoutFixture();
    layout.revision = 0;
    layout.definition.widgets = [{ id: "results", kind: "inventory", title: "Results", typeId: item.type.id, view: "table", filter: "all", columns: [], pageSize: 10, showPreview: true }];
    layout.definition.sections = [{ id: "work", kind: "widgets", widgetIds: ["results"] }];
    mockFetch(routes({ functions: [fn], workProducts: [item], artifacts: [attachment] }));
    renderWithProviders(<FunctionDashboardWidgets fn={fn} layout={layout} teamSlug="operations" />, { company: company() });
    expect(await screen.findByRole("link", { name: attachment.title })).toHaveAttribute("href", attachment.asset.url);
  });

  it("updates an issue preview inside its table when its latest revision gains a cover image", async () => {
    const fn = businessFunction({solutionKey:"", name:"Newsletter"});
    const issue = openLego({title:"Collect newsletter sources",preview:{title:"December issue",text:"A December update",by:null,mediaArtifactId:null}});
    const other = sentFord();
    const cover = videoArtifact();
    cover.asset = {...cover.asset!,contentType:"image/png"};
    const layout = layoutFixture();
    layout.definition.widgets=[{id:"issues",kind:"inventory",title:"Issues",typeId:issue.type.id,view:"table",filter:"all",columns:[],pageSize:10,showPreview:true}];
    layout.definition.sections=[{id:"work",kind:"widgets",widgetIds:["issues"]}];
    mockFetch([...routes({functions:[fn],workProducts:[issue,other],artifacts:[cover]})]);
    const tree=renderWithProviders(<FunctionDashboardWidgets fn={fn} layout={layout} teamSlug="newsletter" />, {company:company()});
    const table=await screen.findByRole("table");
    const row=await within(table).findByRole("rowheader",{name:/December issue/});
    expect(within(row).getByText("A December update")).toBeVisible();
    expect(row.querySelector("img")).toBeNull();
    mockFetch(routes({functions:[fn],workProducts:[{...issue,preview:{...issue.preview!,mediaArtifactId:cover.id}},other],artifacts:[cover]}));
    await tree.client.invalidateQueries({queryKey:["company",ids.company,"work-products"]});
    await waitFor(() => expect(row.querySelector("img")).toHaveAttribute("src",cover.asset!.url));
    expect(screen.getByRole("table")).toBe(table);
    expect(within(table).getByRole("rowheader",{name:/Ford Model T/}).querySelector("img")).toBeNull();
    expect(screen.queryByTestId("team-deliverables")).toBeNull();
  });
});

it("leads with the expected work once the plan is accepted and keeps supporting research available", async () => {
  const fn = sreFunction();
  mockFetch([
    { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
      businessFunctionId: fn.id, phase: "kickoff", lead: { id: ids.writer, name: "Wren" }, firstDelivery: "Uptime report",
      steps: [], currentTask: { id: ids.task1, identifier: "ACME-1", title: "Prepare a plan" },
      findings: [{documentId:ids.task2,title:"Incident analysis",taskIdentifier:"ACME-1"}],
      plan: { documentId: ids.task2, taskIdentifier: null, status: "accepted", acceptedAt: "2026-05-20T12:00:00Z" },
      requests: [], startedWork: null,
    } }, ...routes({ functions: [fn], groups: [], workProducts: [] }),
  ]);
  renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
  expect(await screen.findByRole("heading", { name: "Uptime report" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Read the plan" })).toBeVisible();
  expect(screen.queryByText("Prepare a plan")).toBeNull();
  expect(screen.queryByText("Ask the lead for an update")).toBeNull();
  expect(screen.getByText("Incident analysis").closest("details")).not.toHaveAttribute("open");
});

it("states progress once while a new function has no declared output", async () => {
  const { FunctionKickoff } = await import("@/components/teams/function-kickoff");
  const dashboard = {
    ...lifecycleFixture(), firstDelivery: null, lead: { id: ids.writer, name: "Wren" },
    currentTask: { id: ids.task1, identifier: "ACME-1", title: "Write the plan" },
    plan: { documentId: null, taskIdentifier: null, status: "preparing" as const, acceptedAt: null },
    requests: [], findings: [], steps: [],
  };
  renderWithProviders(<FunctionKickoff fn={businessFunction()} dashboard={dashboard} leadRunning showTaskState />, { company: company() });
  expect(screen.getAllByText("Wren is preparing your plan.")).toHaveLength(1);
  expect(screen.getByText("Requests for your input will appear in Inbox.")).toBeVisible();
  expect(screen.getByRole("link", { name: "View task" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
});

it("offers a direct blank message to the lead during an idle approved handoff", async () => {
  const fn = sreFunction();
  mockFetch([
    { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
      businessFunctionId: fn.id, phase: "kickoff", lead: { id: ids.writer, name: "Wren" }, firstDelivery: "Uptime report",
      steps: [], currentTask: null,
      findings: [{documentId:ids.task2,title:"Incident analysis",taskIdentifier:"ACME-1"}],
      plan: { documentId: ids.task2, taskIdentifier: null, status: "accepted", excerpt: "Send the data in Inbox.", acceptedAt: "2026-05-20T12:00:00Z" },
      requests: [], startedWork: null,
    } }, ...routes({ functions: [fn], groups: [], workProducts: [] }),
  ]);
  renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
  expect(await screen.findByRole("heading", { name: "Uptime report" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Read the plan" })).toBeVisible();
  expect(screen.queryByText("Prepare a plan")).toBeNull();
  expect(screen.queryByText("Ask the lead for an update")).toBeNull();
  expect(screen.getByText("Incident analysis").closest("details")).not.toHaveAttribute("open");
  expect(screen.getByRole("link", { name: "Message Wren" })).toHaveAttribute("href", expect.stringContaining("toAgent=" + ids.writer));
});

it("distinguishes successive records for the same subject without comparing other subjects", async () => {
  const fn = businessFunction();
  const item = sentFord();
  fn.deliverableTypes = [deliverableType({ id: item.type.id, fields: [
    { name: "machine", kind: "text", identity: true, required: true, choice: false },
    { name: "faults", kind: "number", label: "Open faults", identity: false, required: true, choice: false },
  ] })];
  const row = (id: string, machine: string, faults: number, title: string) => ({
    ...item, id, fields: { machine, faults }, preview: { title, text: "Routine inspection of the entire production line at the start of the shift.", by: null, mediaArtifactId: null },
  });
  const layout = layoutFixture();
  layout.revision = 0;
  layout.definition.widgets = [{ id: "reports", kind: "inventory", title: "Inspections", typeId: item.type.id, view: "table", filter: "all", columns: [], pageSize: 10, showPreview: true }];
  layout.definition.sections = [{ id: "dashboard", kind: "widgets", widgetIds: ["reports"] }];
  mockFetch(routes({ functions: [fn], workProducts: [
    row(workProductIds.first, "M1", 0, "Follow-up"),
    row(workProductIds.second, "M1", 3, "Original"),
    row("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9abc", "M2", 9, "Other machine"),
  ] }));
  renderWithProviders(<FunctionDashboardWidgets fn={fn} layout={layout} teamSlug="operations" />, { company: company() });
  expect(await screen.findAllByText("Open faults")).toHaveLength(2);
  expect(screen.getByText("0")).toBeVisible();
  expect(screen.getByText("3")).toBeVisible();
  expect(screen.queryByText("9")).toBeNull();
});

it("orients the owner before the first external input even when the declared work is internal", async () => {
  const fn = businessFunction({ name: "Warehouse checks", deliverableTypes: [deliverableType({ label: "Stock check", isDeliverable: false, pipelineId })] });
  mockFetch([
    { path: api(`/companies/${ids.company}/pipelines/${pipelineId}`), body: pipeline({ stages: [
      stage("triage", { name: "Count boxes", ownerAgentName: "Counter", openCount: 0 }),
      stage("working", { name: "Verify count", ownerAgentName: "Verifier", openCount: 0 }), stage("done"),
    ] }) },
    { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
      businessFunctionId: fn.id, phase: "kickoff", lead: { id: ids.writer, name: "Wren" }, firstDelivery: null,
      steps: [], currentTask: null, findings: [],
      plan: { documentId: ids.task2, taskIdentifier: null, status: "accepted", excerpt: "Send a warehouse scan through Inbox. We check the shipment against the manifest.", acceptedAt: "2026-05-20T12:00:00Z" },
      requests: [], startedWork: null,
    } }, ...routes({ functions: [fn], groups: [], workProducts: [] }),
  ]);
  renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
  expect(await screen.findByRole("heading", { name: "Warehouse checks" })).toBeVisible();
  expect(await screen.findByText("Count boxes")).toBeVisible();
  expect(screen.getByText("Verifier")).toBeVisible();
  expect(screen.getByText("From the approved plan")).toBeVisible();
  expect(screen.getByText("Stock check")).toBeVisible();
  expect(screen.getByText("Send a warehouse scan through Inbox.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Message Wren" })).toHaveAttribute("href", expect.stringContaining("toAgent=" + ids.writer));
  expect(screen.queryByText("Plan approved.")).toBeNull();
  expect(screen.queryByText("Idle")).toBeNull();
});

it("shows intake in progress before a work record exists without reviving the plan task", async () => {
  const fn = businessFunction();
  const job = liveRunItem({ agent: { id: ids.cmo, name: "Lee", slug: "lead" } });
  mockFetch([
    { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: {
      businessFunctionId: fn.id, phase: "kickoff", lead: { id: ids.cmo, name: "Lee" }, firstDelivery: null,
      steps: [], currentTask: null, findings: [],
      setupTaskId: ids.task2, plan: { documentId: ids.task2, taskIdentifier: null, status: "accepted", acceptedAt: "2026-05-20T12:00:00Z" },
      requests: [], startedWork: null,
    } }, ...routes({ functions: [fn], groups: [], workProducts: [] }),
    { path: api(`/companies/${ids.company}/runs/live`), body: { items: [job, liveRunItem({task: {...job.task!, id: ids.task2, title: "Write plan", identifier: "ACME-81"}, agent: job.agent})] } },
  ]);
  renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
  expect(await screen.findByRole("link", {name: "Lee · " + job.task!.title})).toBeVisible();
  expect(screen.queryByRole("link", {name: "Lee · Write plan"})).toBeNull();
});
