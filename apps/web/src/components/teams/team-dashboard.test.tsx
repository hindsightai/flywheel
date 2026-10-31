import { screen, waitFor, within } from "@testing-library/react";
import { agent, api, blocked, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import {
  businessFunction,
  caseFunction,
  deliverable,
  functionIds,
  invoice,
  kpi,
  kpiIds,
  kpiReading,
  measureIds,
  oneOfEach,
  outputTaskId,
  routine,
  sreFunction,
  stagedFunction,
  teamIds,
  teamRoutes,
  videoArtifact,
  waitingGroup,
  waitingItem,
  withTrait,
  workProduct,
} from "@/components/teams/test-fixtures";
import { TeamDashboard } from "./team-dashboard";

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/me"), body: me() },
  { path: api(`/companies/${ids.company}/routines`), body: { items: [] } },
  ...teamRoutes(extra),
];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
};

describe("TeamDashboard", () => {
  it("counts work items in the three team tiles", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(screen.getByText("Published this week").parentElement).toHaveTextContent("1");
    expect(screen.getByText("Waiting on a person").parentElement).toHaveTextContent("1");
    expect(screen.getByText("Functions running").parentElement).toHaveTextContent("1 of 1");
    // P14: the note about the data model is gone.
    expect(screen.queryByText(/This row counts work items/)).toBeNull();
  });

  /** The rail, the team tile, the board chip and the overview all say 2 for this queue. */
  it("counts a held deliverable and a question as 2 on the tile, and leaves out the sent-back deliverable", async () => {
    render(oneOfEach());
    expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(screen.getByText("Waiting on a person").parentElement).toHaveTextContent("2");
  });

  /** A question an agent asked takes one of the four places, before the work items. */
  it("shows the question an agent asked first, and the work items fill the places left", async () => {
    const item = (id: string) => waitingItem({ case: deliverable({ id, status: "open", resolvedAt: null }) });
    render({
      groups: [
        waitingGroup({
          items: [item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01"), item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a02"), item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a03"), item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a04")],
          questions: [
            {
              id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f01",
              kind: "questions",
              title: "The channel registry is empty. 5 answers start the pipeline.",
              taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f61",
              taskIdentifier: "ACME-12",
              taskTitle: "Daily start",
              agentId: ids.cmo,
              agentName: "Producer",
              caseId: null,
              since: "2026-10-30T03:08:00.000Z",
            },
          ],
        }),
      ],
    });
    const question = await screen.findByTestId("waiting-question");
    expect(screen.getAllByTestId("waiting-card")).toHaveLength(3);
    expect(screen.getByText("Waiting on a person").parentElement).toHaveTextContent("5");
    // The question comes before every work item on the page.
    expect(question.compareDocumentPosition(screen.getAllByTestId("waiting-card")[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /** P2: the question sat alone in a row and the work items started on the next one. One grid holds both. */
  it("puts the question and the work items in one grid", async () => {
    const item = (id: string) => waitingItem({ case: deliverable({ id, status: "open", resolvedAt: null }) });
    render({
      groups: [
        waitingGroup({
          items: [item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01"), item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a02")],
          questions: [
            { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f01", kind: "questions", title: "Which competitors?", taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f61", taskIdentifier: "ACME-12", taskTitle: "Daily start", agentId: ids.cmo, agentName: "Producer", caseId: null, since: "2026-10-30T03:08:00.000Z" },
          ],
        }),
      ],
    });
    const question = await screen.findByTestId("waiting-question");
    const grid = screen.getByTestId("waiting-grid");
    expect(question.parentElement).toBe(grid);
    for (const card of screen.getAllByTestId("waiting-card")) expect(card.parentElement).toBe(grid);
  });

  /** The work product is in the same company and never counts as published. */
  it("counts a deliverable as published and leaves the work product out", async () => {
    render({ cases: [deliverable(), workProduct({ status: "resolved", resolvedAt: "2026-10-28T09:00:00.000Z" })] });
    expect((await screen.findByText("Published this week")).parentElement).toHaveTextContent("1");
  });

  it("gives each business function its own card, with its deliverable, its approver and its numbers", async () => {
    render();
    const card = await screen.findByTestId("function-card");
    expect(within(card).getByText("Generated Genius AI")).toBeInTheDocument();
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
    expect(within(card).getByText("Short video")).toBeInTheDocument();
    expect(within(card).getByText("Local Operator")).toBeInTheDocument();
    // Spec section 6.2 rule 1: no number, and the line says what would fill it.
    expect(within(card).getByText("Video views")).toBeInTheDocument();
    expect(await within(card).findAllByText("Never read. The team reads the YouTube Studio page to fill it.")).toHaveLength(2);
  });

  it("says when the first output arrives on a function with nothing published", async () => {
    render({ cases: [], solution: { firstOutputWithin: "the same day" } });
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

  it("shows what waits on the person, mixed across functions", async () => {
    render();
    const cards = await screen.findAllByTestId("waiting-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/review/${deliverable().id}`);
    expect(within(cards[0]!).getByTestId("approval-chain")).toHaveTextContent("Reviewer signed off");
  });

  /**
   * `day-zero.html#team`: "Setting up the YouTube channel: 2 of 8 settled", then the four states as a row.
   *
   * The four states come from the work item itself: settled is resolved; waits on you is open with an ask; an
   * agent is doing it when its work task is open; blocked when its work task is blocked.
   */
  describe("setup progress", () => {
    const setupItems = () => [
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f41", asks: { verb: "do", instruction: "Sign in.", confirmLabel: "Done" } }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f42", tasks: [{ taskId: outputTaskId, taskIdentifier: "ACME-1", taskTitle: "Read", taskStatus: "in_progress", role: "work", assignee: null, blocked: null }] }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43", tasks: [{ taskId: outputTaskId, taskIdentifier: "ACME-2", taskTitle: "Read", taskStatus: "blocked", role: "work", assignee: null, blocked: null }] }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f44", status: "resolved", resolvedAt: "2026-10-30T02:00:00.000Z" }),
    ];

    it("counts the four states of setup while a function is still setting up", async () => {
      render({ functions: [stagedFunction({ status: "setting_up" })], cases: setupItems() });
      const panel = await screen.findByTestId("setup-progress");
      expect(panel).toHaveTextContent("Setting up Generated Genius AI");
      expect(panel).toHaveTextContent("1 of 4 settled");
      expect(panel).toHaveTextContent("1 settled");
      expect(panel).toHaveTextContent("1 waits on you");
      expect(panel).toHaveTextContent("1 an agent is doing now");
      expect(panel).toHaveTextContent("1 blocked");
      expect(panel).toHaveTextContent("The team starts producing on its own as soon as everything that waits on you is settled.");
    });

    /** The panel counts the function's own work items. Another function's items are not its setup. */
    it("counts only the work items of the function that is setting up", async () => {
      render({
        functions: [stagedFunction({ status: "setting_up" }), sreFunction()],
        cases: [...setupItems(), workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f45", businessFunctionId: functionIds.sre, status: "resolved", resolvedAt: "2026-10-30T02:00:00.000Z" })],
      });
      expect(await screen.findByTestId("setup-progress")).toHaveTextContent("1 of 4 settled");
    });

    /** A cancelled work item is not setup any more. It is in no state and not in the total. */
    it("leaves a cancelled work item out of every count", async () => {
      render({
        functions: [stagedFunction({ status: "setting_up" })],
        cases: [...setupItems(), workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f46", status: "cancelled", asks: { verb: "do", instruction: "Sign in.", confirmLabel: "Done" } })],
      });
      const panel = await screen.findByTestId("setup-progress");
      expect(panel).toHaveTextContent("1 of 4 settled");
      expect(panel).toHaveTextContent("1 waits on you");
    });

    it("draws no setup panel for a function that is running", async () => {
      render({ functions: [stagedFunction()], cases: setupItems() });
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
      render({ functions: [businessFunction()], groups: [], cases: [], routines: [] });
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

    it("falls back to the bar for work that waits on a person", async () => {
      render();
      const bar = await screen.findByTestId("cause-bar");
      expect(bar).toHaveTextContent("1 work item waits for a person");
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

  /** Spec section 3: do not render a gallery for a team that was never going to fill one. */
  it("leaves the gallery out when no function declares a deliverable type", async () => {
    render({ functions: [sreFunction()], cases: [] });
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

  /** Decision 4: hundreds, all alike, are one row each. */
  it("lists what waits on the person as rows for a function with hundreds of alike work items", async () => {
    render({
      functions: [caseFunction()],
      cases: [invoice()],
      groups: [
        waitingGroup({
          businessFunctionId: functionIds.invoices,
          businessFunctionName: "Collect what we are owed",
          businessFunctionSlug: "collect-what-we-are-owed",
          teamId: teamIds.video,
          items: [waitingItem({ case: invoice(), chain: [] })],
        }),
      ],
    });
    const table = await screen.findByTestId("work-table");
    expect(within(table).getByText("Trellis Foods accounts payable")).toBeInTheDocument();
    expect(screen.queryByTestId("waiting-card")).toBeNull();
  });

  /**
   * P4.3 Task 3.2: the case function beside the video one, in one rail.
   *
   * One team, two functions, and every work item on this page comes from the one cases route. The video
   * function reviews its output, so the gallery is drawn and its deliverable is in it. The case function
   * reviews nothing and waits on somebody outside, so its row names the party and the video row names
   * nobody. No screen reads which solution either function came from.
   */
  it("draws the gallery for the video function and names who holds the case function's work, side by side", async () => {
    render({
      functions: [businessFunction(), caseFunction()],
      cases: [deliverable(), invoice()],
      groups: [
        waitingGroup(),
        waitingGroup({
          businessFunctionId: functionIds.invoices,
          businessFunctionName: "Collect what we are owed",
          businessFunctionSlug: "collect-what-we-are-owed",
          teamId: teamIds.video,
          items: [waitingItem({ case: invoice(), chain: [] })],
        }),
      ],
    });
    // One rail, two cards.
    expect(await screen.findAllByTestId("function-card")).toHaveLength(2);
    // The video function reviews its output, so the gallery holds its published deliverable.
    expect(screen.getByText("Published work")).toBeInTheDocument();
    expect(await screen.findByTestId("deliverable-card")).toBeInTheDocument();
    // One queue, two rows, and the waiting column answers per function.
    const rows = within(await screen.findByTestId("work-table")).getAllByTestId("work-row");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("Trellis Foods accounts payable")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Nobody named")).toBeInTheDocument();
  });
});

const handedDocument = (n: number, overrides: Parameters<typeof videoArtifact>[0] = {}) =>
  videoArtifact({
    id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f9${n}`,
    kind: "document",
    asset: null,
    title: `Brief ${n}`,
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

  it("leaves the section out when the team handed nothing over", async () => {
    render({ artifacts: [] });
    await screen.findByText("Published this week");
    expect(screen.queryByText("Handed over")).toBeNull();
  });
});

describe("TeamDashboard approved, not published", () => {
  /** Run three: the team approved cards at 22:34 and nobody sent them on. No screen said so. */
  it("says how many deliverables the team approved and nobody sent for approval, and links the board", async () => {
    const card = deliverable({ status: "open", resolvedAt: null, tasks: [{ taskId: outputTaskId, taskIdentifier: "ACME-12", taskTitle: "Write the card", taskStatus: "done", role: "work", assignee: null, blocked: null }] });
    render({ cases: [card], groups: [] });
    const line = await screen.findByText("1 card approved by the team, not yet sent for your approval");
    expect(line.closest("a")).toHaveAttribute("href", "/c/acme/teams/video-production/board");
  });

  it("draws no such line when every approved deliverable waits on the person", async () => {
    render();
    await screen.findByText("Published this week");
    expect(screen.queryByText(/approved by the team, not yet sent/)).toBeNull();
  });
});

describe("TeamDashboard routines that missed their time", () => {
  const renderWith = (routines: ReturnType<typeof routine>[]) => {
    mockFetch([{ path: api("/me"), body: me() }, { path: api(`/companies/${ids.company}/routines`), body: { items: routines } }, ...teamRoutes({ routines })]);
    return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
  };

  it("says how many of the team's routines missed their time, and links the routines page", async () => {
    renderWith([routine({ late: true, lateSince: "2026-10-30T03:02:16.000Z" }), routine({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fc9", name: "Studio reading" })]);
    const line = await screen.findByRole("link", { name: "1 routine missed its time" });
    expect(line).toHaveAttribute("href", "/c/acme/routines");
  });

  it("draws no such line when every routine is on time", async () => {
    renderWith([routine()]);
    expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(screen.queryByText(/missed (its|their) time/)).toBeNull();
  });
});
