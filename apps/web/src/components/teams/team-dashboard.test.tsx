import { screen, waitFor, within } from "@testing-library/react";
import { agent, api, blocked, company, ids, liveRunItem, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import {
  businessFunction,
  deliverable,
  functionIds,
  kpi,
  kpiIds,
  kpiReading,
  measureIds,
  oneOfEach,
  routine,
  routineRun,
  sreFunction,
  stagedFunction,
  team,
  teamRoutes,
  videoArtifact,
  waitingGroup,
  waitingQuestion,
  withTrait,
  workProduct,
  youtubeReadings,
} from "@/components/teams/test-fixtures";
import { TeamDashboard } from "./team-dashboard";

// The dashboard draws the team's routines. A test that wants one names it.
const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes({ routines: [], ...extra })];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
};

/** The tile of what waits on you. The section below it carries the same words, so the tile is the first. */
const waitingTile = () => screen.getAllByText("Waiting on you")[0]!.parentElement;

/** One request to answer, on its own task. */
const ask = (n: number) =>
  waitingQuestion({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a0${n}`, kind: "questions", title: `Question ${n}`, taskId: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b0${n}`, taskIdentifier: `ACME-1${n}`, taskTitle: `Task ${n}` });

describe("TeamDashboard", () => {
  it("counts work items in the three team tiles", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(screen.getByText("Published this week").parentElement).toHaveTextContent("1");
    expect(waitingTile()).toHaveTextContent("1");
    expect(screen.queryByText(/Waiting on a person/)).toBeNull();
    expect(screen.getByText("Functions running").parentElement).toHaveTextContent("1 of 1");
    // Task 9: each count has one sentence that says what it means.
    expect(screen.getByText("Published this week").parentElement).toHaveTextContent("1 published since the team started.");
    expect(waitingTile()).toHaveTextContent("1 to approve and 0 to answer.");
    expect(waitingTile()).toHaveTextContent(/The oldest has waited \d+ (minute|hour|day)s?\./);
    expect(screen.getByText("Functions running").parentElement).toHaveTextContent("Every function runs.");
    // P14: the note about the data model is gone.
    expect(screen.queryByText(/This row counts work items/)).toBeNull();
  });

  /** The rail, the team tile, the board chip and the overview all say 2 for this queue. */
  it("counts a held deliverable and a question as 2 on the tile, and leaves out the sent-back deliverable", async () => {
    render(oneOfEach());
    expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(waitingTile()).toHaveTextContent("2");
  });

  /** Four requests on the dashboard, and the rest behind "See all". The tile counts every one. */
  it("shows four requests and counts all five on the tile", async () => {
    render({ groups: [waitingGroup({ questions: [1, 2, 3, 4, 5].map(ask) })] });
    expect(await screen.findAllByTestId("waiting-card")).toHaveLength(4);
    expect(waitingTile()).toHaveTextContent("5");
    expect(screen.getAllByRole("link", { name: "See all" }).map((link) => link.getAttribute("href"))).toContain("/c/acme/teams/video-production/waiting");
  });

  /** P2: one grid holds every request, so a lone one does not hold a row to itself. */
  it("puts every request in one grid", async () => {
    render({ groups: [waitingGroup({ questions: [ask(1), ask(2)] })] });
    const cards = await screen.findAllByTestId("waiting-card");
    const grid = screen.getByTestId("waiting-grid");
    for (const card of cards) expect(card.parentElement).toBe(grid);
  });

  /** Run six: the tile said 1 and the panel said nothing waits, because the panel left out the proposed rule. */
  it("lists a proposed rule in the waiting panel, so the panel and the tile show the same count", async () => {
    const rule = { id: "01a19270-0000-7000-8000-0000000000a1", kind: "rule" as const, text: "Never name a customer in a card.", reason: "The person said so in the setup answers.", agentId: ids.writer, agentName: "Wren Ito", teamSlug: "video-production", since: "2026-10-31T03:08:00.000Z" };
    render({ groups: [waitingGroup({ questions: [ask(1)], rules: [rule] })] });
    const card = await screen.findByTestId("waiting-rule");
    expect(within(card).getByText("Never name a customer in a card.")).toBeInTheDocument();
    const grid = screen.getByTestId("waiting-grid");
    expect(within(grid).getAllByTestId("waiting-card")).toHaveLength(1);
    expect(within(grid).getAllByTestId("waiting-rule")).toHaveLength(1);
    expect(waitingTile()).toHaveTextContent("2");
    expect(screen.queryByText("Nothing waits on you")).toBeNull();
  });

  /** The work product is in the same company and never counts as published. */
  it("counts a deliverable as published and leaves the work product out", async () => {
    render({ tasks: [deliverable(), workProduct({ status: "done", completedAt: "2026-10-28T09:00:00.000Z" })] });
    expect((await screen.findByText("Published this week")).parentElement).toHaveTextContent("1");
  });

  it("gives each business function its own card, with its deliverable, its approver and its numbers", async () => {
    render();
    const card = await screen.findByTestId("function-card");
    expect(within(card).getByText("Generated Genius AI")).toBeInTheDocument();
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
    expect(within(card).getByText("Short video")).toBeInTheDocument();
    expect(within(card).getByText("Local Operator")).toBeInTheDocument();
  });

  /** Task 9: a measure that was never read takes space and says nothing. The function page still names it. */
  it("shows a measure on the card only when it has a reading", async () => {
    const read = kpiReading({ reading: { value: 22_140, readAt: "2026-10-28T11:45:00.000Z", source: "browser", verified: true, factCount: 1 } });
    const [, watched] = youtubeReadings();
    render({ readings: { [functionIds.shorts]: [read, watched!] } });
    const card = await screen.findByTestId("function-card");
    expect(await within(card).findByText("22,140")).toBeInTheDocument();
    expect(within(card).getByText("Video views")).toBeInTheDocument();
    expect(within(card).queryByText("Average percent watched")).toBeNull();
    expect(within(card).queryByText(/Never read/)).toBeNull();
  });

  it("says when the first output arrives on a function with nothing published", async () => {
    render({ tasks: [], solution: { firstOutputWithin: "the same day" } });
    const card = await screen.findByTestId("function-card");
    expect(await within(card).findByText("First output the same day")).toBeInTheDocument();
  });

  it("leaves the first output line out once the function has published", async () => {
    render({ solution: { firstOutputWithin: "the same day" } });
    const card = await screen.findByTestId("function-card");
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
    expect(within(card).queryByText(/First output/)).not.toBeInTheDocument();
  });

  /**
   * Spec section 6.2 rule 3, and the mock: two functions that report the same number keep two tiles.
   *
   * Both functions here report impressions. The dashboard draws 14,820 and 6,240 on two cards. It never draws
   * 21,060, which is a figure neither LinkedIn profile reported.
   */
  it("gives two functions that report the same number two tiles, and never one sum", async () => {
    const second = businessFunction({ id: functionIds.sre, name: "DevRel", slug: "devrel" });
    const impressions = (functionId: string, kpiId: string, measureId: string, value: number) =>
      kpiReading({
        kpi: kpi({ id: kpiId, businessFunctionId: functionId, key: "impressions", name: "Impressions", measureId }),
        measureKey: "impressions",
        measureName: "Impressions",
        from: "LinkedIn analytics",
        reading: { value, readAt: "2026-10-28T11:45:00.000Z", source: "browser", verified: true, factCount: 1 },
      });
    render({
      functions: [businessFunction(), second],
      readings: {
        [functionIds.shorts]: [impressions(functionIds.shorts, kpiIds.views, measureIds.views, 14_820)],
        [functionIds.sre]: [impressions(functionIds.sre, kpiIds.watched, measureIds.watched, 6_240)],
      },
      measures: { [functionIds.shorts]: [], [functionIds.sre]: [] },
    });
    const cards = await screen.findAllByTestId("function-card");
    expect(cards).toHaveLength(2);
    await waitFor(() => expect(screen.getAllByText("Impressions")).toHaveLength(2));
    expect(screen.getByText("14,820")).toBeInTheDocument();
    expect(screen.getByText("6,240")).toBeInTheDocument();
    expect(screen.queryByText("21,060")).toBeNull();
  });

  /** Task 9: the tile says that nothing waits. A second, empty box said it again. */
  it("draws no Waiting on you block when nothing waits", async () => {
    render({ groups: [] });
    expect(await screen.findByText("Published this week")).toBeInTheDocument();
    expect(screen.getAllByText("Waiting on you")).toHaveLength(1);
    expect(waitingTile()).toHaveTextContent("Nothing waits on you.");
    expect(screen.queryByText("The team works on. It asks you when it reaches something only you can answer.")).toBeNull();
  });

  /** Task 9: short rows, oldest first, and the oldest marked. The request's own words are on the task page. */
  it("puts the oldest request first and marks it, in short rows", async () => {
    const newer = { ...ask(1), since: "2026-10-30T09:00:00.000Z" };
    const older = { ...ask(2), since: "2026-10-21T09:00:00.000Z" };
    render({ groups: [waitingGroup({ questions: [newer, older] })] });
    const cards = await screen.findAllByTestId("waiting-card");
    expect(within(cards[0]!).getByText("Task 2")).toBeInTheDocument();
    expect(within(cards[0]!).getByText("Oldest")).toBeInTheDocument();
    expect(within(cards[1]!).queryByText("Oldest")).toBeNull();
    expect(screen.queryByTestId("question-title")).toBeNull();
  });

  /** Every request opens its task, where the request sits at the top. */
  it("shows what waits on you, with its verb, and opens its task", async () => {
    render();
    const cards = await screen.findAllByTestId("waiting-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByTestId("waiting-verb")).toHaveTextContent("Approve");
    expect(within(cards[0]!).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/tasks/${deliverable().identifier}`);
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
      expect(panel).toHaveTextContent("Setting up Generated Genius AI");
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

    it("draws no setup panel for a function that is running", async () => {
      render({ functions: [stagedFunction()], tasks: setupItems() });
      expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
      expect(screen.queryByTestId("setup-progress")).toBeNull();
    });
  });

  /**
   * One true reason, and one fix.
   *
   * Paperclip says "All agents in this organization are paused: nothing will run" and offers the one button. The
   * dashboard says the first reason that holds, in the order a person would check them, and nothing else.
   */
  describe("why nothing is running", () => {
    it("says the function is still setting up, and counts what waits on the person", async () => {
      render({ functions: [businessFunction({ status: "setting_up" })], groups: [waitingGroup()] });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("Generated Genius AI is still setting up. 1 thing waits on you before it starts.");
      expect(within(why).getByRole("link", { name: "Open the queue" })).toHaveAttribute("href", "/c/acme/teams/video-production/waiting");
      // The one reason. The bar for work that waits on a person stays out.
      expect(screen.queryByTestId("cause-bar")).toBeNull();
    });

    /** The run failed at setup. Nothing on the team's screens said so. The agent is the first reason, by name. */
    it("says an agent on the team is stopped, with its sentence, before any other reason", async () => {
      const stopped = agent({ name: "Wren Ito", runtime: { ...agent().runtime, blockedReason: blocked("setup_invalid", { agent: "Wren Ito", detail: "The 'sonnet' model is not supported" }) } });
      render({ functions: [businessFunction({ status: "setting_up" })], groups: [waitingGroup()], agents: [stopped] });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("Wren Ito is stopped. Wren Ito's coding tool refused its setup: The 'sonnet' model is not supported. Change its setup on the agent page, then start it again.");
      expect(within(why).getByRole("link", { name: "Open the agent" })).toHaveAttribute("href", `/c/acme/agents/${stopped.id}`);
      expect(screen.getByText("Functions running").parentElement).toHaveTextContent("1 agent stopped");
    });

    /** The live run showed "3 agents stopped" for three agents that had only checked in and found nothing to do. */
    it("does not call an agent stopped when its sentence asks nothing of the person", async () => {
      const idle = agent({ name: "Wren Ito", runtime: { ...agent().runtime, blockedReason: blocked("nothing_actionable", { agent: "Wren Ito" }) } });
      render({ functions: [businessFunction()], groups: [], agents: [idle] });
      expect(await screen.findByText("Functions running")).toBeInTheDocument();
      expect(screen.getByText("Functions running").parentElement).not.toHaveTextContent("stopped");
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
      expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
      expect(screen.queryByTestId("why-nothing-runs")).toBeNull();
    });

    it("says the team has nothing to do when no routine is on and nothing is open", async () => {
      render({ functions: [businessFunction()], groups: [], tasks: [], routines: [] });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("No routine is on and nothing is open. The team has nothing to do.");
      expect(within(why).getByRole("link", { name: "Open the routines" })).toHaveAttribute("href", "/c/acme/routines");
    });

    it("says the function is paused, and links to it", async () => {
      render({ functions: [businessFunction({ status: "paused" })] });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("Generated Genius AI is paused.");
      expect(within(why).getByRole("link", { name: "Open the function" })).toHaveAttribute("href", "/c/acme/f/generated-genius-ai");
    });

    /**
     * The speed check of 2026-11-02, F1. Open work, no run queued or running, and nothing waits on the person.
     * The dashboard said "Nothing waits on you" and gave no cause. The person waited until they pressed Wake.
     */
    it("says the team has stalled when work is open, nothing runs and nothing waits on you", async () => {
      const lead = agent({ id: ids.cmo, name: "Team lead" });
      mockFetch([...routes({ groups: [], agents: [lead], teams: [team({ leadAgentId: ids.cmo, leadAgentName: "Team lead" })] }), { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } }]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
      const why = await screen.findByTestId("why-nothing-runs");
      expect(why).toHaveTextContent("1 task is open. No agent runs and nothing waits on you. Wake Team lead to start it again.");
      expect(within(why).getByRole("link", { name: "Open Team lead" })).toHaveAttribute("href", `/c/acme/agents/${ids.cmo}`);
    });

    it("does not say the team has stalled while an agent on the team has a run queued or running", async () => {
      mockFetch([...routes({ groups: [] }), { path: api(`/companies/${ids.company}/runs/live`), body: { items: [liveRunItem({ agent: { id: ids.cmo, name: "Team lead", slug: "team-lead" } })] } }]);
      renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
      expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByTestId("why-nothing-runs")).toBeNull());
    });

    it("falls back to the bar for work that waits on you", async () => {
      render();
      const bar = await screen.findByTestId("cause-bar");
      expect(bar).toHaveTextContent("1 work item waits on you");
      // P14: the bar says what the team does next.
      expect(bar).toHaveTextContent("The team waits for your answer before it publishes.");
      expect(screen.queryByTestId("why-nothing-runs")).toBeNull();
    });
  });

  it("puts a platform chip on every published card", async () => {
    render();
    const card = await screen.findByTestId("deliverable-card");
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
  });

  /** Task 9: the note explains the data model. The dashboard does not carry it. */
  it("draws no note about platforms under the published work", async () => {
    render();
    expect(await screen.findByTestId("deliverable-card")).toBeInTheDocument();
    expect(screen.queryByText("Each card says which platform reported its numbers. Numbers from two platforms are never added.")).toBeNull();
  });

  /** Friction item 5: a published document showed its Markdown as raw text in six lines of a large grey box. */
  it("renders the Markdown of a published document across its card", async () => {
    render({ artifacts: [videoArtifact({ kind: "document", asset: null, documentId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f82", preview: "# Hindsight against Mem0\n\n**Scope:** Self-hosted deployments." })] });
    const card = await screen.findByTestId("deliverable-card");
    // Jest stands react-markdown in with a div that prints the source, so the test asks that the source reaches it.
    expect(within(card).getByTestId("markdown")).toHaveTextContent("# Hindsight against Mem0 **Scope:**");
    expect(within(card).getByTestId("deliverable-text")).toHaveClass("overflow-hidden");
  });

  /** Spec section 3: do not render a gallery for a team that was never going to fill one. */
  it("leaves the gallery out when no function declares a deliverable type", async () => {
    render({ functions: [sreFunction()], tasks: [] });
    expect(await screen.findByText("Keep the site up")).toBeInTheDocument();
    expect(screen.queryByText("Published work")).toBeNull();
  });

  /** The same function and the same short video type. Only `reviewableOutput` takes the gallery away. */
  it("leaves the gallery out for a function that reviews no output, and keeps it for one that does", async () => {
    render({ functions: [withTrait(businessFunction(), "reviewableOutput", false)] });
    expect(await screen.findByTestId("function-card")).toBeInTheDocument();
    expect(screen.queryByText("Published work")).toBeNull();
    expect(screen.queryByTestId("deliverable-card")).toBeNull();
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
    const section = (await screen.findByText("Handed over")).closest("section")!;
    const links = await within(section).findAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["Brief 3", "Brief 2", "Brief 1"]);
    expect(links[0]).toHaveAttribute("href", "/c/acme/tasks/ACME-23");
    expect(within(section).queryByText("Not ours")).toBeNull();
  });

  /** Friction item 5: the dashboard never repeats itself. A published deliverable shows once, under Published work. */
  it("leaves out a hand-over of a task that is published", async () => {
    render({ artifacts: [handedDocument(1), handedDocument(2, { title: "The published card", taskId: deliverable().id })] });
    const section = (await screen.findByText("Handed over")).closest("section")!;
    expect(within(section).getByText("Brief 1")).toBeInTheDocument();
    expect(within(section).queryByText("The published card")).toBeNull();
  });

  it("leaves the section out when every hand-over is a published deliverable", async () => {
    render({ artifacts: [handedDocument(1, { taskId: deliverable().id })] });
    expect(await screen.findByTestId("deliverable-card")).toBeInTheDocument();
    expect(screen.queryByText("Handed over")).toBeNull();
  });

  it("leaves the section out when the team handed nothing over", async () => {
    render({ artifacts: [] });
    await screen.findByText("Published this week");
    expect(screen.queryByText("Handed over")).toBeNull();
  });
});

describe("TeamDashboard and the team settings page", () => {
  it("leaves the plan block and the rules to the team settings page", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(screen.getByTestId("team-progress")).toBeInTheDocument();
    expect(screen.queryByTestId("team-plans")).toBeNull();
    expect(screen.queryByTestId("team-rules")).toBeNull();
  });

  /** Task 9: what the team learned stays on the function page. */
  it("leaves what the team learned off the dashboard", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(screen.queryByTestId("team-learned")).toBeNull();
    expect(screen.queryByText("What the team learned")).toBeNull();
  });
});

describe("TeamDashboard routines", () => {
  /** UX spec section 5.2 block 6: the team's routines, last on the dashboard. */
  it("lists the routines of the team's functions, with their last run", async () => {
    const own = routine({ lastRun: { ...routineRun(), outcome: "materialised" } });
    const other = routine({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fe9", name: "Another team's start", businessFunctionId: functionIds.sre, agentId: ids.writer });
    render({ routines: [own, other] });
    const section = (await screen.findByTestId("team-routines")) as HTMLElement;
    expect(within(section).getByText("Routines")).toBeInTheDocument();
    expect(await within(section).findByText("Daily start")).toBeInTheDocument();
    expect(within(section).getByText("The Producer plans the day.")).toBeInTheDocument();
    expect(within(section).getByText(/Made a task/)).toBeInTheDocument();
    expect(within(section).queryByText("Another team's start")).toBeNull();
    expect(within(section).getByRole("link", { name: "Daily start" })).toHaveAttribute("href", `/c/acme/routines/${own.id}`);
  });

  it("leaves the block out when the team has no routine", async () => {
    render({ routines: [] });
    await screen.findByText("Published this week");
    expect(screen.queryByTestId("team-routines")).toBeNull();
  });
});
