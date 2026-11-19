import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { agent, api, blocked, cmo, company, ids, liveRunItem, me, overview, overviewTeam, retiredAgent, writer } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import {
  businessFunction,
  deliverable,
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
import { inStage, workProductIds, workProductItem } from "@/components/work-products/test-fixtures";
import type { FunctionProgress, TaskListItem } from "@hindsight-os/shared";
import { TeamDashboard } from "./team-dashboard";

/** The Ford video went out yesterday. The published cards show it. */
const sentFord = () => workProductItem({ stage: inStage("done"), sentOutAt: new Date(Date.now() - 86_400_000).toISOString() });
/** The LEGO video, in Working. */
const openLego = (overrides: Parameters<typeof workProductItem>[0] = {}) => workProductItem({ id: workProductIds.second, title: "LEGO in 60 seconds", ...overrides });
/** The Ford video's task, which names its work product, as the list read answers it. */
const fordTask = (): TaskListItem => ({ ...deliverable(), workProduct: { id: workProductIds.first, title: "Ford Model T in 60 seconds", typeLabel: "Short video", stageId: inStage("done").id, stageName: "Done" }, waitsOnPerson: false, goal: null });

// The dashboard draws the team's routines. A test that wants one names it. The team has one video out and one open.
const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes({ routines: [], workProducts: [sentFord(), openLego()], ...extra })];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
};

/** One request to answer, on its own task. */
const ask = (n: number) =>
  waitingQuestion({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a0${n}`, kind: "questions", title: `Question ${n}`, taskId: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b0${n}`, taskIdentifier: `ACME-1${n}`, taskTitle: `Task ${n}` });

describe("TeamDashboard", () => {
  /** 2026-11-19: the owner wants the videos and the numbers. The text about them is on the function page. */
  it("draws Next for you, What the team made, the numbers and All activity, in that order", async () => {
    render({ artifacts: [videoArtifact({ workProductId: workProductIds.first })] });
    const next = await screen.findByTestId("next-action");
    const made = await screen.findByTestId("team-deliverables");
    const progress = await screen.findByTestId("team-progress");
    const activity = screen.getByRole("link", { name: "All activity" });
    expect(activity).toHaveAttribute("href", "/c/acme/audit");
    const order = [next, made, progress, activity];
    for (const [index, element] of order.slice(1).entries()) expect(order[index]!.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The week's promise, the hypotheses and the decisions are not on the dashboard.
    expect(screen.queryByTestId("team-work")).toBeNull();
    expect(screen.queryByTestId("hypotheses")).toBeNull();
    expect(screen.queryByTestId("decisions-from-results")).toBeNull();
  });

  it("plays the video of each work product in its card, and says the stage of one with nothing to watch", async () => {
    render({ artifacts: [videoArtifact({ workProductId: workProductIds.first })] });
    const made = await screen.findByTestId("team-deliverables");
    const cards = await within(made).findAllByTestId("deliverable-card");
    expect(cards).toHaveLength(2);
    const ford = cards.find((card) => card.textContent?.includes("Ford Model T"))!;
    expect(within(ford).getByTestId("deliverable-video")).toHaveAttribute("src", expect.stringContaining("/content"));
    expect(ford).toHaveTextContent("Published");
    const lego = cards.find((card) => card.textContent?.includes("LEGO in 60 seconds"))!;
    expect(within(lego).queryByTestId("deliverable-video")).toBeNull();
    expect(lego).toHaveTextContent("Nothing to watch yet.");
    expect(within(made).getByRole("link", { name: "All published work" })).toHaveAttribute("href", "/c/acme/teams/video-production/published");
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
    expect(within(next).getByRole("link", { name: "Decide" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/rules");
    expect(within(next).getByRole("link", { name: "1 more waits on you" })).toBeInTheDocument();
  });

  /** When nothing waits, the first block says so in one plain line. */
  it("says that nothing waits on you when the queue is empty", async () => {
    render({ groups: [] });
    const empty = await screen.findByTestId("nothing-waits");
    expect(empty).toHaveTextContent("Nothing waits on you");
    expect(empty).toHaveTextContent("The team works on. It asks you when it reaches something only you can answer.");
    expect(screen.queryByTestId("next-action")).toBeNull();
    expect(screen.getAllByText("Nothing waits on you")).toHaveLength(1);
  });

  it("shows the north star and the goals before Is this team getting better, and no hypothesis", async () => {
    render();
    const outcome = await screen.findByTestId("team-outcome");
    const progress = await screen.findByTestId("team-progress");
    expect(outcome.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The function has no north star yet. The tile links to the function's settings.
    expect(await within(outcome).findByRole("link", { name: "Set the north star" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/functions");
    expect(within(outcome).queryByTestId("hypotheses")).toBeNull();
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
    expect(within(next).getByRole("link", { name: "Answer" })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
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
    expect(within(next).getByRole("link", { name: "Read the plan" })).toHaveAttribute("href", `/c/acme/tasks/MYORGA-3?document=${documentId}`);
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
    expect(within(next).getByRole("link", { name: "Review the deliverable" })).toHaveAttribute("href", "/c/acme/review/MEDA-387?request=019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f72");
    expect(screen.queryByTestId("cause-bar")).toBeNull();
  });

  /** A request with nothing to read opens its task, and the task page opens on the form. */
  it("opens a request with nothing to read on its task", async () => {
    render({ groups: [waitingGroup({ questions: [waitingQuestion({ kind: "approve", title: "Approve it", taskIdentifier: "MEDA-387" })] })] });
    const next = await screen.findByTestId("next-action");
    expect(within(next).getByRole("link", { name: "Approve or send back" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-387");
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
      expect(await screen.findByTestId("team-progress")).toBeInTheDocument();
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
    it("says the team has stalled when work is open, nothing runs and nothing waits on you", async () => {
      const lead = agent({ id: ids.cmo, name: "Team lead" });
      const calls = mockFetch([
        ...routes({ groups: [], agents: [lead], teams: [team({ leadAgentId: ids.cmo, leadAgentName: "Team lead" })] }),
        { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } },
        { method: "POST", path: api(`/companies/${ids.company}/agents/${ids.cmo}/wakeup`), status: 200, body: { wake: null, run: null, refused: null } },
      ]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("1 task is open. No agent runs and nothing waits on you. Wake Team lead to start it again.");
      // 2026-11-03: the sentence said wake and the button opened the agent's page. The button now wakes.
      await userEvent.setup().click(within(why).getByRole("button", { name: "Wake Team lead" }));
      await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/agents/${ids.cmo}/wakeup`))).toBe(true));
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
      expect(why).toHaveTextContent("2 tasks are open. No agent runs and nothing waits on you. Wake Wren Ito to start it again.");
      // A paused lead runs nothing when woken, so the bar opens its page to resume it.
      expect(within(why).getByRole("link", { name: "Open Wren Ito" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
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

  it("draws no card for a function that has made nothing", async () => {
    render({ functions: [sreFunction()], tasks: [], workProducts: [], artifacts: [] });
    expect(await screen.findByTestId("team-progress")).toBeInTheDocument();
    expect(screen.queryByTestId("team-deliverables")).toBeNull();
  });
});

describe("TeamDashboard and the team settings page", () => {
  it("leaves the plan block and the rules to the team settings page", async () => {
    render();
    expect(await screen.findByTestId("team-progress")).toBeInTheDocument();
    expect(screen.queryByTestId("team-plans")).toBeNull();
    expect(screen.queryByTestId("team-rules")).toBeNull();
  });

  /** Task 9: what the team learned stays on the function page. */
  it("leaves what the team learned off the dashboard", async () => {
    render();
    expect(await screen.findByTestId("team-progress")).toBeInTheDocument();
    expect(screen.queryByTestId("team-learned")).toBeNull();
    expect(screen.queryByText("What the team learned")).toBeNull();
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

/**
 * At 400px a grid with no column template once sized its column to the widest line, and a truncated line is that
 * wide. jsdom draws no layout, so the test guards the classes that hold the page to the screen. The look at 400px
 * and 800px is checked in a browser.
 */
describe("TeamDashboard on a phone", () => {
  it("holds the page to one shrinkable column, and shows two videos in a row", async () => {
    render({ artifacts: [videoArtifact({ workProductId: workProductIds.first })] });
    const made = await screen.findByTestId("team-deliverables");
    expect(made).toHaveClass("min-w-0");
    expect(made.parentElement).toHaveClass("min-w-0", "mx-auto");
    expect(within(made).getByRole("list")).toHaveClass("grid-cols-2", "lg:grid-cols-4");
  });
});
