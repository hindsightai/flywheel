import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { agent, api, blocked, cmo, company, ids, liveRunItem, me, overview, overviewTeam, retiredAgent, writer } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import {
  businessFunction,
  deliverable,
  deliverableType,
  functionIds,
  improvement,
  measureIds,
  oneOfEach,
  routine,
  sreFunction,
  stagedFunction,
  team,
  teamRoutes,
  videoArtifact,
  waitingGroup,
  waitingQuestion,
  workProduct,
} from "@/components/teams/test-fixtures";
import { pipeline, stage } from "@/components/pipelines/test-fixtures";
import { inStage, workProductIds, workProductItem } from "@/components/work-products/test-fixtures";
import type { FunctionProgress, Task, TaskListItem } from "@hindsight-os/shared";
import { claudePlanWait } from "@/components/teams/why-nothing-runs";
import { aGoal } from "@/components/teams/outcome-fixtures";
import { TeamDashboard } from "../../../src/components/teams/team-dashboard";

/** The Ford video went out yesterday. The published cards show it. */
const sentFord = () => workProductItem({ stage: inStage("done"), sentOutAt: new Date(Date.now() - 86_400_000).toISOString() });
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

/** The rows of the work list that are hand-overs, as links. The list waits for the published work, so it can leave a published document out. */
const handedLinks = async () => {
  const list = await screen.findByTestId("handed-list");
  const links = () =>
    within(list)
      .getAllByRole("listitem")
      .filter((row) => row.firstElementChild?.textContent === "Handed over")
      .map((row) => within(row).getByRole("link"));
  await waitFor(() => expect(links().length).toBeGreaterThan(0));
  return links();
};

/** One request to answer, on its own task. */
const ask = (n: number) =>
  waitingQuestion({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a0${n}`, kind: "questions", title: `Question ${n}`, taskId: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b0${n}`, taskIdentifier: `ACME-1${n}`, taskTitle: `Task ${n}` });

describe("TeamDashboard", () => {
  /** The owner's layout of 2026-11-07: four blocks in one column, and no count tiles. */
  it("leads with the work delivered, then the request and the outcome", async () => {
    render();
    const next = await screen.findByTestId("next-action");
    const progress = await screen.findByTestId("team-progress");
    const work = screen.getByTestId("team-work");
    const activity = screen.getByRole("link", { name: "All activity" });
    expect(activity).toHaveAttribute("href", "/c/acme/audit");
    const order = [work, next, progress, activity];
    for (const [index, element] of order.slice(1).entries()) expect(order[index]!.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(work).getByRole("heading", { name: "This week" })).toBeInTheDocument();
    // The count tiles and the function card are gone. Each number shows once.
    expect(screen.queryByText("Delivered this week")).toBeNull();
    expect(screen.queryByText("In flight")).toBeNull();
    expect(screen.queryByTestId("function-card")).toBeNull();
    expect(screen.queryByTestId("goal-line")).toBeNull();
    expect(screen.queryByText(/published of \d+ started/)).toBeNull();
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
    expect(screen.getByTestId("team-work").compareDocumentPosition(outcome) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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

  it("says when the next work starts when work waits on the schedule and none is in progress, and does not call the team stalled", async () => {
    const planned = [
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f47", status: "scheduled", startsAt: "2026-11-28T09:00:00.000Z" }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f48", status: "scheduled", startsAt: "2026-11-21T09:00:00.000Z" }),
    ];
    mockFetch([...routes({ groups: [], tasks: planned }), { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } }]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    expect(await screen.findByTestId("next-work-starts")).toHaveTextContent("Next work starts Nov 21, 2026.");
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
    const question = waitingQuestion({ kind: "approve", reads: "action", title: "Approve Composio remote workbench for Marketing team", taskIdentifier: "WORKPR-46", taskTitle: "Approve Composio remote workbench for Marketing team", agentName: "Editor", held: { kind: "tool_call" as const, agentId: null, connectionName: "Composio", tool: "Composio remote workbench", riskLevel: "destructive" as const, runsCode: true, reason: "Compare pages by clicks and read the window with the routine's exact page filter.", ruleAct: "delete_outside" as const, ruleText: "Ask me before you delete or overwrite anything outside Hindsight OS.", remembers: false } });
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
  describe("setup progress", () => {
    const asked = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f41";
    const setupItems = () => [
      workProduct({ id: asked, identifier: "MEDA-401", title: "Connect YouTube" }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f42", identifier: "MEDA-402", status: "in_progress", assignee: { kind: "agent", id: ids.cmo } }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43", identifier: "MEDA-403", status: "blocked", blockedReason: { code: "agent_blocked", params: {}, since: "2026-10-30T02:00:00.000Z" } }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f44", identifier: "MEDA-404", status: "done", completedAt: "2026-10-30T02:00:00.000Z" }),
    ];
    /** The setup request on the first task, as the queue answers it. */
    const setupQueue = () => [waitingGroup({ questions: [waitingQuestion({ kind: "confirmation", title: "Connect YouTube", taskId: asked, taskIdentifier: "MEDA-401", taskTitle: "Connect YouTube", agentId: null, agentName: null })] })];

    it("counts the four states of setup while a function is still setting up", async () => {
      render({ functions: [stagedFunction({ status: "setting_up" })], tasks: setupItems(), groups: setupQueue() });
      const panel = await screen.findByTestId("setup-progress");
      expect(panel).toHaveTextContent("Setting up Example channel");
      expect(panel).toHaveTextContent("1 of 4 settled");
      expect(panel).toHaveTextContent("1 settled");
      expect(panel).toHaveTextContent("1 waits on you");
      expect(panel).toHaveTextContent("1 an agent is doing now");
      expect(panel).toHaveTextContent("1 blocked");
      expect(panel).toHaveTextContent("The team starts producing on its own as soon as everything that waits on you is settled.");
    });

    /** The panel counts the function's own tasks. Another function's tasks are not its setup. */
    it("counts only the tasks of the function that is setting up", async () => {
      render({
        functions: [stagedFunction({ status: "setting_up" }), sreFunction()],
        tasks: [...setupItems(), workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f45", businessFunctionId: functionIds.sre, status: "done", completedAt: "2026-10-30T02:00:00.000Z" })],
        groups: setupQueue(),
      });
      expect(await screen.findByTestId("setup-progress")).toHaveTextContent("1 of 4 settled");
    });

    /** A cancelled task is not setup any more. It is in no state and not in the total. */
    it("leaves a cancelled task out of every count", async () => {
      render({
        functions: [stagedFunction({ status: "setting_up" })],
        tasks: [...setupItems(), workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f46", status: "cancelled" })],
        groups: setupQueue(),
      });
      const panel = await screen.findByTestId("setup-progress");
      expect(panel).toHaveTextContent("1 of 4 settled");
      expect(panel).toHaveTextContent("1 waits on you");
    });

    /** Part 1: the site is answered and Search Console is open. Search Console holds nothing, so no card counts it. */
    it("draws no setup panel when only optional setup tasks are open", async () => {
      const site = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f47", identifier: "MEDA-405", status: "done", completedAt: "2026-10-30T02:00:00.000Z" });
      const searchConsole = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f48", identifier: "MEDA-406", setupSlotKey: "search-console", setupOptional: true });
      render({ functions: [stagedFunction({ status: "setting_up" })], tasks: [site, searchConsole], groups: [] });
      expect(await screen.findByTestId("team-state")).toBeInTheDocument();
      expect(screen.queryByTestId("setup-progress")).toBeNull();
    });

    /** Part 1: a task made before migration 0042 reads `setupOptional` false. The list of ways to do better names it. */
    it("counts a task the list of ways to do better names as optional", async () => {
      render({ functions: [stagedFunction({ status: "setting_up" })], tasks: setupItems(), groups: [], improvements: [improvement({ taskId: asked, identifier: "MEDA-401" })] });
      const panel = await screen.findByTestId("setup-progress");
      await waitFor(() => expect(panel).toHaveTextContent("1 of 3 settled"));
      expect(panel).toHaveTextContent("0 wait on you");
    });

    it("draws no setup panel for a function that is running", async () => {
      render({ functions: [stagedFunction()], tasks: setupItems() });
      expect(await screen.findByTestId("team-work")).toBeInTheDocument();
      expect(screen.queryByTestId("setup-progress")).toBeNull();
    });
  });

  /**
   * One true reason, and one fix.
   *
   * The dashboard says the first reason that holds, in the order a person would check them, and nothing else.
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
      expect(await screen.findByTestId("team-work")).toBeInTheDocument();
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

  /**
   * The owner's choice of 2026-11-07: block 3 says whether the team delivers what the plan promised this week. One
   * sentence, then one card per promised work product: published, in progress, or Not started.
   */
  describe("this week", () => {
    const rate = (count: number) => ({ ...businessFunction().commitment!, kind: "rate" as const, times: [], count, periodMinutes: 7 * 24 * 60 });
    const weekly = (count: number) => [businessFunction({ deliverableTypes: [deliverableType({ pipelineId: pipeline().id })], commitment: rate(count) })];
    const writerNow = { agent: { id: ids.writer, name: "Wren Ito" }, task: { id: deliverable().id, identifier: "MEDA-9", title: "Draft" }, since: "2026-10-28T09:00:00.000Z" };
    const owned = pipeline({ stages: [stage("triage", { ownerAgentName: "Maya Chen" }), stage("working"), stage("done")] });
    const open = (n: number, overrides: Parameters<typeof workProductItem>[0]) => workProductItem({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b1${n}`, title: `Open ${n}`, ...overrides });
    const sent = (n: number, days: number) => workProductItem({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a0${n}`, title: `Video ${n}`, stage: inStage("done"), sentOutAt: new Date(Date.now() - days * 86_400_000).toISOString() });
    const kinds = async () => (await screen.findAllByRole("listitem")).filter((item) => item.dataset.kind).map((item) => item.dataset.kind);

    it("says how many work products went out, and draws one slot per promised one", async () => {
      render({ functions: weekly(3), pipelines: [owned], workProducts: [sent(1, 1), open(1, { stage: inStage("working"), flags: { waitingOnYou: true, blocked: false, blockedReason: null } })] });
      const work = await screen.findByTestId("team-work");
      expect(within(work).getByRole("heading", { name: "This week" })).toBeInTheDocument();
      await waitFor(() => expect(within(work).getByTestId("week-sentence")).toHaveTextContent("1 short video published this week. 1 in progress. It waits on you."));
      expect(await kinds()).toEqual(["published", "progress"]);
      expect(within(work).queryByText("Not started")).toBeNull();
      // No separate sub-headings and no stage dots.
      expect(within(work).queryByText("In progress")).toBeNull();
      expect(within(work).queryByText("Published this week")).toBeNull();
      expect(screen.queryByTestId("stage-dots")).toBeNull();
    });

    it("puts the published work first, newest first, then the work in progress, and leaves out work older than a week", async () => {
      render({ functions: weekly(3), workProducts: [sent(2, 3), sent(1, 1), sent(3, 12), open(1, {})] });
      const cards = await screen.findByTestId("week-cards");
      await waitFor(() => expect(within(cards).getAllByRole("listitem").map((item) => within(item).queryByRole("link")?.textContent)).toEqual(["Video 1", "Video 2", "Open 1"]));
      expect(screen.getByTestId("week-sentence")).toHaveTextContent("2 short videos published this week.");
      // The published card opens its work product and says when it went out.
      const card = within(cards).getAllByTestId("sent-out-card")[0]!;
      expect(within(card).getByRole("link")).toHaveAttribute("href", "/c/acme/work/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01");
      expect(card).toHaveTextContent(/Out 1d ago/);
    });

    it("names the stage of the work in progress and who has it", async () => {
      render({
        functions: weekly(4),
        pipelines: [owned],
        workProducts: [
          open(1, { title: "Picked in triage", stage: inStage("triage") }),
          open(2, { title: "Being written", stage: inStage("working"), workingNow: writerNow }),
          open(3, { title: "Stuck in working", stage: inStage("working"), flags: { waitingOnYou: false, blocked: true, blockedReason: null } }),
          open(4, { title: "Waits in triage", stage: inStage("triage"), flags: { waitingOnYou: true, blocked: false, blockedReason: null } }),
        ],
      });
      const rows = await screen.findAllByTestId("in-progress-row");
      expect(rows.map((row) => within(row).getAllByRole("link")[0]!.textContent)).toEqual(["Waits in triage", "Being written", "Stuck in working", "Picked in triage"]);
      expect(within(rows[0]!).getByRole("link")).toHaveAttribute("href", "/c/acme/work/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b14");
      expect(within(rows[0]!).getByTestId("in-progress-stage")).toHaveTextContent("Stage 1 of 3: Triage·Waits on you");
      expect(within(rows[0]!).getByText("Waits on you")).not.toHaveClass("text-warning-text");
      expect(within(rows[1]!).getByRole("link", { name: "Draft" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-9");
      expect(within(rows[1]!).getByTestId("in-progress-stage")).toHaveTextContent("Wren Ito, working now");
      expect(within(rows[2]!).getByText("Blocked")).toHaveClass("text-danger-text");
      expect(within(rows[3]!).getByTestId("in-progress-stage")).toHaveTextContent("Maya Chen");
      // A card in progress has a dashed edge, so it does not read as published.
      expect(rows[0]).toHaveClass("border-dashed");
      expect(screen.getByTestId("week-sentence")).toHaveTextContent("No short videos published this week. 4 in progress. 1 waits on you.");
    });

    /**
     * Fault: "2 of 1 battlecard published" when the team went past the promise. At or above the promise the
     * sentence gives the number and then the promise.
     */
    it("gives the number and not the promise when the team passes the promise", async () => {
      render({ functions: weekly(1), workProducts: [sent(1, 1), sent(2, 2)] });
      await waitFor(() => expect(screen.getByTestId("week-sentence")).toHaveTextContent("2 short videos published this week. Nothing in progress."));
    });

    it("says one in the singular", async () => {
      render({ functions: weekly(1), workProducts: [sent(1, 1)] });
      await waitFor(() => expect(screen.getByTestId("week-sentence")).toHaveTextContent("1 short video published this week."));
    });

    it("says No when nothing went out", async () => {
      render({ functions: weekly(1), workProducts: [] });
      await waitFor(() => expect(screen.getByTestId("week-sentence")).toHaveTextContent("No short videos published this week. Nothing in progress."));
    });

    it("links to the rest of the work in progress when it does not fit in the slots", async () => {
      render({ functions: weekly(2), workProducts: [1, 2, 3, 4].map((n) => open(n, {})) });
      expect(await screen.findAllByTestId("in-progress-row")).toHaveLength(2);
      expect(screen.getByRole("link", { name: "2 more in progress" })).toHaveAttribute("href", "/c/acme/teams/video-production/work");
      expect(screen.queryByTestId("empty-slot")).toBeNull();
    });

    /** With no weekly promise there are no slots: the newest published work and the work in progress, three cards at most. */
    it("shows the newest published work and the work in progress when the function makes no weekly promise", async () => {
      render({ workProducts: [sent(1, 1), sent(2, 12), sent(3, 14), sent(4, 20), openLego()] });
      const cards = await screen.findByTestId("week-cards");
      await waitFor(() => expect(within(cards).getAllByRole("listitem").map((item) => within(item).getByRole("link").textContent)).toEqual(["Video 1", "Video 2", "Video 3"]));
      expect(screen.getByTestId("week-sentence")).toHaveTextContent("1 short video published this week. 1 in progress.");
      expect(screen.queryByTestId("empty-slot")).toBeNull();
      expect(screen.getByRole("link", { name: "See all published work" })).toHaveAttribute("href", "/c/acme/teams/video-production/published");
      expect(screen.getByRole("link", { name: "1 more in progress" })).toBeInTheDocument();
    });

    it("says the count in the plural with no weekly promise", async () => {
      render({ workProducts: [sent(1, 1), sent(3, 2), openLego()] });
      await waitFor(() => expect(screen.getByTestId("week-sentence")).toHaveTextContent("2 short videos published this week. 1 in progress."));
    });

    it("says nothing went out this week with no weekly promise", async () => {
      render({ workProducts: [sent(1, 12)] });
      await waitFor(() => expect(screen.getByTestId("week-sentence")).toHaveTextContent("No short videos published this week. Nothing in progress."));
    });

    it("opens the delivered page and shows the subject the team targeted", async () => {
      const product = sent(1, 1);
      const type = deliverableType({ id: product.type.id, fields: [
        { name: "search-term", kind: "text", required: true, identity: true, choice: false },
        { name: "url", kind: "text", required: false, identity: false, choice: false },
      ] });
      render({ functions: [businessFunction({ deliverableTypes: [type] })], workProducts: [
        { ...product, fields: { "search-term": "memory for agents", url: "https://example.com/articles/memory" } },
      ] });
      const card = await screen.findByTestId("sent-out-card");
      expect(card).toHaveTextContent("memory for agents");
      expect(within(card).getByRole("link", { name: "Open on example.com" })).toHaveAttribute("href", "https://example.com/articles/memory");
      expect(within(card).getByRole("link", { name: product.title })).toHaveAttribute("href", `/c/acme/work/${product.id}`);
    });

    it("names each function in its sentence when the team has several", async () => {
      render({ functions: [businessFunction({ commitment: rate(2) }), sreFunction()], workProducts: [sentFord()] });
      const sentences = await screen.findAllByTestId("week-sentence");
      await waitFor(() => expect(sentences[0]).toHaveTextContent("Example channel: 1 short video published this week. Nothing in progress."));
      expect(sentences).toHaveLength(2);
    });
  });

  it("lists nothing for a function that has published nothing", async () => {
    render({ functions: [sreFunction()], tasks: [], workProducts: [], artifacts: [] });
    expect(await screen.findByTestId("team-work")).toBeInTheDocument();
    expect(screen.queryByTestId("work-list")).toBeNull();
    expect(screen.queryByTestId("week-cards")).toBeNull();
  });
});

const handedDocument = (n: number, overrides: Parameters<typeof videoArtifact>[0] = {}) =>
  videoArtifact({
    id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f9${n}`,
    kind: "document",
    asset: null,
    title: `Brief ${n}`,
    taskId: null,
    taskIdentifier: `ACME-${20 + n}`,
    producedByAgentId: ids.cmo,
    producedByAgentName: "Cleo",
    createdAt: `2026-10-2${n}T09:00:00.000Z`,
    ...overrides,
  });

describe("TeamDashboard hand-overs", () => {
  it("lists what the team handed over, newest first, and leaves out other teams", async () => {
    render({ artifacts: [handedDocument(1), handedDocument(3), handedDocument(2), handedDocument(4, { title: "Not ours", producedByAgentId: ids.writer })] });
    const links = await handedLinks();
    expect(links.map((link) => link.textContent)).toEqual(["Brief 3", "Brief 2", "Brief 1"]);
    expect(links[0]).toHaveAttribute("href", "/c/acme/tasks/ACME-23");
    expect(screen.queryByText("Not ours")).toBeNull();
  });

  /** Friction item 5: the dashboard never repeats itself. A published deliverable shows once, under Published work. */
  it("leaves out a hand-over of a task whose work product is published", async () => {
    render({ tasks: [fordTask()], artifacts: [handedDocument(1), handedDocument(2, { title: "The published card", taskId: deliverable().id })] });
    expect((await handedLinks()).map((link) => link.textContent)).toEqual(["Brief 1"]);
    expect(screen.queryByText("The published card")).toBeNull();
  });

  it("lists no hand-over when every hand-over is a published deliverable", async () => {
    render({ tasks: [fordTask()], artifacts: [handedDocument(1, { taskId: deliverable().id })] });
    expect(await screen.findByRole("link", { name: "Ford Model T in 60 seconds" })).toBeInTheDocument();
    expect(screen.queryByText("Handed over")).toBeNull();
  });

  it("lists no hand-over when the team handed nothing over", async () => {
    render({ artifacts: [] });
    await screen.findByTestId("team-work");
    expect(screen.queryByText("Handed over")).toBeNull();
  });
});

describe("TeamDashboard and the team settings page", () => {
  it("leaves the plan block and the rules to the team settings page", async () => {
    render();
    expect(await screen.findByTestId("team-work")).toBeInTheDocument();
    expect(screen.queryByTestId("team-plans")).toBeNull();
    expect(screen.queryByTestId("team-rules")).toBeNull();
  });
});

describe("TeamDashboard routines", () => {
  /** The owner removed the routines from the dashboard. The function pages and the team settings list them. */
  it("lists no routine, and does not read the routines", async () => {
    mockFetch(routes({ routines: [routine()] }));
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    await screen.findByTestId("team-work");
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
    await screen.findByTestId("team-work");
    expect(within(screen.getByTestId("page-header")).getByText("Video Production")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Video Production" })).toBeNull();
    expect(screen.queryByText(/business function\. .* agents?\./)).toBeNull();
  });

  /** The rail's rule: green only while an agent of the team runs now. The words carry the state, so a screen reader reads it. */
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

describe("TeamDashboard main measure", () => {
  const main = (overrides: Partial<NonNullable<ReturnType<typeof overviewTeam>["mainMeasure"]>> = {}) => ({
    ...overviewTeam().mainMeasure!,
    id: measureIds.views,
    businessFunctionId: functionIds.shorts,
    businessFunctionName: "YouTube Shorts",
    name: "Video views",
    ...overrides,
  });
  /** The progress of the video function: views on two days, and the engagement with no reading. */
  const progress: FunctionProgress = {
    businessFunctionId: functionIds.shorts,
    from: "2026-10-17",
    to: "2026-10-18",
    choice: null,
    measures: [
      { measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement", unit: "count" as const, from: "video rows", points: [{ day: "2026-10-17", value: null, readings: 0 }, { day: "2026-10-18", value: null, readings: 0 }], lastReadAt: null, choices: null, target: null, targetBy: null, baseline: null, baselineAt: null },
      { measureId: measureIds.views, key: "video-views", name: "Video views", unit: "count" as const, from: "YouTube Studio", points: [{ day: "2026-10-17", value: 1_190, readings: 1 }, { day: "2026-10-18", value: 1_412, readings: 1 }], lastReadAt: "2026-10-18T23:59:59.000Z", choices: null, target: null, targetBy: null, baseline: null, baselineAt: null },
    ],
    changes: [],
    northStar: null,
    goals: [],
    hypotheses: [],
    nextStartsAt: null,
  };
  const renderMain = (mainMeasure: ReturnType<typeof main> | null, extra: Parameters<typeof teamRoutes>[0] = {}) => {
    mockFetch([
      { path: api(`/companies/${ids.company}/overview`), body: overview({ teams: [overviewTeam({ id: team().id, slug: team().slug, name: team().name, mainMeasure })] }) },
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress },
      ...routes(extra),
    ]);
    return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
  };

  it("shows a new team's starting value separately from a reading and keeps the empty charts folded", async () => {
    const goal = aGoal({ measureKey: "video-engagement", startValue: 378, target: 500, current: null, latestReading: null });
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: { ...progress, goals: [goal] } },
      ...routes(),
    ]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    const section = await screen.findByTestId("team-progress");
    expect(await within(section).findByText("Starting value 378 · Awaiting first reading")).toBeVisible();
    expect(within(section).getByText("Explore metrics").closest("details")).not.toHaveAttribute("open");
    expect(within(section).getByText(/Goal 500 by/)).toBeVisible();
  });

  /** The owner's choice: lead with the main measure, the one the organization overview shows, over its chart. */
  it("leads the panel with the main measure, the latest reading, the change over the period and Better", async () => {
    renderMain(main());
    const tab = await screen.findByRole("tab", { name: /Video views/ });
    await waitFor(() => expect(tab).toHaveAttribute("aria-selected", "true"));
    expect(tab).toHaveTextContent("1,412");
    expect(tab).toHaveTextContent("Up 222 since 17 Oct");
    expect(within(tab).getByText("Better")).toHaveClass("text-success-text");
    expect(screen.queryByTestId("lower-is-better")).toBeNull();
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    // The main measure leads the tabs. The other measure follows, and says it has no reading.
    const tabs = screen.getAllByRole("tab");
    expect(tabs[0]).toBe(tab);
    expect(tabs[1]).toHaveTextContent("Video engagementNo reading yet");
    // The main value is on the page once, outside the closed table of numbers.
    expect(screen.getAllByText("1,412").filter((element) => element.closest("details") === null)).toHaveLength(1);
  });

  it("says Worse when a measure where lower is better goes up, and says that lower is better", async () => {
    const reports = [{ name: "Video views", does: "", source: "connector" as const, from: "YouTube Studio", origin: null, readAt: "07:00", unit: "count" as const, better: "lower" as const }];
    renderMain(main(), { solution: { reports } });
    const tab = await screen.findByRole("tab", { name: /Video views/ });
    expect(await within(tab).findByText("Worse")).toHaveClass("text-danger-text");
    expect(screen.getByTestId("lower-is-better")).toHaveTextContent("Lower is better");
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-axis", "inverted");
  });

  it("says No measure yet for a team with no measure", async () => {
    mockFetch([{ path: api(`/companies/${ids.company}/overview`), body: overview({ teams: [overviewTeam({ id: team().id, slug: team().slug, name: team().name, mainMeasure: null })] }) }, ...routes()]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    expect(await within(await screen.findByTestId("team-progress")).findByText("No measure yet")).toBeInTheDocument();
  });
});

describe("TeamDashboard words", () => {
  /** Principle 6: a person reads the name of the work, never a task key. The title and the button say the same verb. */
  it("names the work product in Next for you, and the button says the same verb", async () => {
    const review = waitingQuestion({ kind: "approve", reads: "deliverable", title: "Send out the short video: MEDA-387", taskId: deliverable().id, taskIdentifier: "MEDA-387", taskTitle: "Ford Model T (Review)" });
    render({ tasks: [fordTask()], groups: [waitingGroup({ questions: [review] })] });
    const next = await screen.findByTestId("next-action");
    expect(within(next).getByText("Review the short video: Ford Model T in 60 seconds")).toBeInTheDocument();
    expect(within(next).getByRole("link", { name: "Review the short video" })).toBeInTheDocument();
    expect(next).not.toHaveTextContent("MEDA-387");
  });
});

describe("TeamDashboard hand-overs of a work product", () => {
  it("leaves out a document of a published work product, though its task is the plan task", async () => {
    render({ artifacts: [handedDocument(1), handedDocument(2, { title: "Ford Model T, ready to publish", taskId: null, workProductId: workProductIds.first })] });
    expect((await handedLinks()).map((link) => link.textContent)).toEqual(["Brief 1"]);
    expect(screen.queryByText("Ford Model T, ready to publish")).toBeNull();
  });

  it("opens a hand-over of a work product on its work product page", async () => {
    render({ artifacts: [handedDocument(1, { title: "LEGO draft", workProductId: workProductIds.second })] });
    expect((await handedLinks()).find((link) => link.textContent === "LEGO draft")).toHaveAttribute("href", `/c/acme/work/${workProductIds.second}`);
  });
});

/**
 * At 400px a grid with no column template once sized its column to the widest line, and a truncated line is that
 * wide. jsdom draws no layout, so the test guards the classes that hold the page to the screen. The look at 400px
 * and 800px is checked in a browser.
 */
describe("TeamDashboard on a phone", () => {
  it("holds the page to one shrinkable column of one reading width, and stacks the cards of the week", async () => {
    render({ functions: [businessFunction({ deliverableTypes: [deliverableType({ pipelineId: pipeline().id })] })] });
    const work = await screen.findByTestId("team-work");
    expect(work).toHaveClass("min-w-0");
    expect(work.parentElement).toHaveClass("min-w-0", "max-w-4xl", "mx-auto");
    // On a phone the cards stack in one column, and each card lays its picture beside its words. From sm up they sit side by side.
    const cards = await within(work).findByTestId("week-cards");
    expect(cards).toHaveClass("grid-cols-1", "sm:grid-cols-2");
    for (const card of within(cards).getAllByRole("listitem")) expect(card).toHaveClass("min-w-0", "sm:flex-col");
    expect(within(within(cards).getAllByTestId("in-progress-row")[0]!).getByRole("link")).toHaveClass("line-clamp-2", "break-words");
  });
});

describe("TeamDashboard of a team that makes videos", () => {
  /** The newest version of the Ford video names its file. The card plays that file (MYORGA-818). */
  const naming = (id: string) => ({ title: null, text: "", by: null, mediaArtifactId: id });
  const withVideo = () => ({ workProducts: [{ ...sentFord(), preview: naming(videoArtifact().id) }, openLego()], artifacts: [videoArtifact({ workProductId: workProductIds.first })] });

  it("draws Next for you, analytics, What the team made and All activity, and none of the text blocks", async () => {
    render(withVideo());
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
    render(withVideo());
    const made = await screen.findByTestId("team-deliverables");
    const cards = await within(made).findAllByTestId("deliverable-card");
    const ford = cards.find((card) => card.textContent?.includes("Ford Model T"))!;
    expect(within(ford).getByTestId("deliverable-video")).toHaveAttribute("src", expect.stringContaining("/content"));
    expect(ford).toHaveTextContent("Published");
    const lego = cards.find((card) => card.textContent?.includes("LEGO in 60 seconds"))!;
    expect(within(lego).queryByTestId("deliverable-video")).toBeNull();
    expect(lego).toHaveTextContent("Nothing to watch yet.");
  });

  /** 2026-11-22, Short 6, MYORGA-818: a 10 s working clip, attached after the final, played as the work. */
  it("plays the file the newest version names, not a newer clip", async () => {
    const clip = videoArtifact({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9abd", workProductId: workProductIds.first, createdAt: new Date().toISOString(), asset: { ...videoArtifact().asset!, id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9abe", url: "/api/v1/assets/clip/content" } });
    render({ workProducts: [{ ...sentFord(), preview: naming(videoArtifact().id) }, openLego()], artifacts: [clip, videoArtifact({ workProductId: workProductIds.first })] });
    const cards = await within(await screen.findByTestId("team-deliverables")).findAllByTestId("deliverable-card");
    const ford = cards.find((card) => card.textContent?.includes("Ford Model T"))!;
    expect(await within(ford).findByTestId("deliverable-video")).toHaveAttribute("src", videoArtifact().asset!.url);
  });

  it("shows no video for a work product whose newest version names none, whatever is attached", async () => {
    render({ artifacts: [videoArtifact({ workProductId: workProductIds.first })] });
    expect(await screen.findByTestId("team-work")).toBeInTheDocument();
    expect(screen.queryByTestId("team-deliverables")).toBeNull();
  });

  /** 2026-11-21: the person killed a Short on MYORGA-614. Its old draft still played on the team page. */
  it("leaves out a work product that was stopped, even with a video", async () => {
    const killed = workProductItem({ id: workProductIds.second, title: "LEGO in 60 seconds", closedAt: new Date().toISOString(), stopReason: "The person killed this video." });
    render({ workProducts: [{ ...sentFord(), preview: naming(videoArtifact().id) }, { ...killed, preview: naming("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9abc") }], artifacts: [videoArtifact({ workProductId: workProductIds.first }), videoArtifact({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9abc", workProductId: workProductIds.second })] });
    const cards = await within(await screen.findByTestId("team-deliverables")).findAllByTestId("deliverable-card");
    expect(cards.map((card) => card.textContent?.includes("LEGO in 60 seconds"))).toEqual([false]);
  });

  /** 2026-11-19: the Marketing team got the video grid because Video Production had videos. */
  it("keeps the dashboard as it was when the only video is another team's", async () => {
    render({ artifacts: [videoArtifact({ workProductId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9fff", taskId: null })] });
    expect(await screen.findByTestId("team-work")).toBeInTheDocument();
    expect(screen.queryByTestId("team-deliverables")).toBeNull();
  });

  /** 2026-12-02: a new YouTube team showed its hypotheses and its north star until its first video existed. */
  it("draws the video dashboard for a team whose function delivers videos before its first video exists", async () => {
    render({ functions: [businessFunction({ deliverableTypes: [deliverableType({ isDeliverable: true, deliverableMedia: "video" })] })], workProducts: [], artifacts: [] });
    expect(await screen.findByTestId("team-progress")).toBeInTheDocument();
    expect(screen.queryByTestId("team-outcome")).toBeNull();
    expect(screen.queryByTestId("hypotheses")).toBeNull();
    expect(screen.queryByTestId("decisions-from-results")).toBeNull();
    expect(screen.queryByTestId("team-work")).toBeNull();
  });

  it("keeps the dashboard of a team with no video or picture as it was", async () => {
    render({ artifacts: [] });
    expect(await screen.findByTestId("team-work")).toBeInTheDocument();
    expect(screen.queryByTestId("team-deliverables")).toBeNull();
    expect(await screen.findByTestId("decisions-from-results")).toBeInTheDocument();
  });
});
