import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { agent, api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { connectionWorkTitle } from "@hindsight-os/shared";
import { renderWithProviders } from "@test/render";
import { pipeline, pipelineId } from "@/components/pipelines/test-fixtures";
import { businessFunction, typeIds, rule, ruleIds, commitmentSlot, commitmentSlotDay, deliverable, functionIds, improvement, solution, sreFunction, stagedFunction, team, teamRoutes, withTrait, workProduct, youtubeReadings } from "@/components/teams/test-fixtures";
import { inStage, workProductIds, workProductItem } from "@/components/work-products/test-fixtures";
import { BusinessFunctionPage } from "../../../src/components/business-functions/business-function-page";

/** The Ford video, sent out yesterday. The gallery, the approver card and the last stage count it. */
const sentOut = (overrides: Parameters<typeof workProductItem>[0] = {}) => workProductItem({ stage: inStage("done"), sentOutAt: new Date(Date.now() - 86_400_000).toISOString(), ...overrides });
/** A fact sheet: a type the function tracks, open. */
const factSheet = (id: string) => workProductItem({ id, title: "Ford fact sheet", type: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f12", key: "fact-sheet", label: "Fact sheet", isDeliverable: false, deliverableMedia: null }, stage: null });

/** The video entry's required slot, and a recommended slot for Search Console. */
const youtubeSlot = solution().startingWork.connections[0]!;
const searchConsoleSlot = { key: "search-console", label: "Search Console", level: "recommended" as const, unlocks: "Real positions and clicks for each query.", fallback: "The team builds the baseline from web search.", purpose: "Queries and positions", kind: "search-performance" as const, suggested: "googlesearchconsole" };

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/me"), body: me() },
  { path: api(`/companies/${ids.company}/agents`), body: { items: [] } },
  ...teamRoutes(extra),
];

const render = (slug: string, extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch([...routes(extra), { path: api(`/companies/${ids.company}/pipelines/${pipelineId}`), body: (extra.pipelines ?? [pipeline()])[0] }]);
  return renderWithProviders(<BusinessFunctionPage functionSlug={slug} />, { company: company() });
};

describe("BusinessFunctionPage", () => {
  it("leads with the platform, the name and who approves its work", async () => {
    render("example-channel", { rules: [rule()] });
    expect(await screen.findByRole("heading", { name: "Example channel" })).toBeInTheDocument();
    expect(await screen.findAllByText("YouTube")).not.toHaveLength(0);
    // The guide of 2026-11-02: the status above the name, and who approves beside it.
    expect(screen.getByText("Function running")).toBeInTheDocument();
    expect(screen.getByText("Local Operator approves all work")).toBeInTheDocument();
  });

  /** A rule change can remove the hold. The page then says that no rule holds the work, and names no approver of it. */
  it("says that no rule holds the work when no rule holds a deliverable", async () => {
    render("example-channel", { rules: [rule({ act: "spend", text: "Ask me before you spend money." })] });
    expect(await screen.findByText("No rule holds the work")).toBeInTheDocument();
    expect(screen.queryByText("Local Operator approves all work")).not.toBeInTheDocument();
    await waitFor(async () => expect(await screen.findByTestId("who-approves")).toHaveTextContent("No rule holds a deliverable of this function. The team sends each one out."));
    expect(await screen.findByText("A deliverable appears here when it goes out.")).toBeInTheDocument();
  });

  it("names the sample when a rule holds one deliverable in some", async () => {
    render("example-channel", { rules: [rule({ setting: { sampleOneIn: 5 } })] });
    expect(await screen.findByText("Local Operator approves 1 in 5")).toBeInTheDocument();
    await waitFor(async () => expect(await screen.findByTestId("who-approves")).toHaveTextContent("Local Operator approves 1 deliverable in 5 that this function produces."));
    expect(await screen.findByText("A deliverable appears here when it goes out.")).toBeInTheDocument();
  });

  it("says that a deliverable waits for the approver while a rule holds every one", async () => {
    render("example-channel", { rules: [rule()] });
    await waitFor(async () => expect(await screen.findByTestId("who-approves")).toHaveTextContent("Local Operator approves every deliverable this function produces."));
    expect(await screen.findByText("A deliverable appears here after you approve it.")).toBeInTheDocument();
  });

  /** The guide of 2026-11-02: one strip names each agent of the team, with its title and whether it runs. */
  it("names each agent of the team in one strip, with its title and whether it runs", async () => {
    mockFetch([
      { path: api(`/companies/${ids.company}/agents`), body: { items: [agent({ name: "Battlecard writer", title: "Researcher" })] } },
      ...routes(),
      { path: api(`/companies/${ids.company}/pipelines/${pipelineId}`), body: pipeline() },
    ]);
    renderWithProviders(<BusinessFunctionPage functionSlug="example-channel" />, { company: company() });
    const strip = await screen.findByTestId("agent-team");
    expect(await within(strip).findByText("Battlecard writer")).toBeInTheDocument();
    expect(within(strip).getByText("Researcher")).toBeInTheDocument();
    expect(within(strip).getByRole("link", { name: /Battlecard writer/ })).toHaveAttribute("href", `/c/acme/teams/video-production/agents/${ids.cmo}`);
  });

  /** The approver card counts what the person approved, sent back, and still owes. */
  it("counts what the approver approved, sent back and still owes", async () => {
    render("example-channel", { tasks: [deliverable()], changing: [], workProducts: [sentOut()] });
    const card = await screen.findByTestId("final-approver");
    expect(within(card).getByText("Local Operator")).toBeInTheDocument();
    await waitFor(() => expect(within(card).getByTestId("stat-approved")).toHaveTextContent("1"));
    expect(within(card).getByTestId("stat-sent-back")).toHaveTextContent("0");
    expect(within(card).getByTestId("stat-waiting")).toHaveTextContent("1");
  });

  /** Part 1: a tool the team could use is one row of the connections block. It does not change what waits on the person. */
  it("lists a recommended tool once, as not connected, with its Connect task, one line without it and the reason behind Why", async () => {
    render("example-channel", { tasks: [deliverable()], changing: [], improvements: [improvement()], solution: { startingWork: { asksWhatToDo: false, jobs: [], asks: [], connections: [youtubeSlot, searchConsoleSlot] } } });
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
    expect(within(screen.getByTestId("final-approver")).getByTestId("stat-waiting")).toHaveTextContent("1");
  });

  it("names the connected tool and offers no Connect for it", async () => {
    render("example-channel", { kindTools: { "video-hosting": { kind: "video-hosting", label: "Video hosting", tools: [{ identity: "youtube", name: "YouTube", logo: null, connected: true, ways: [] }] } } });
    const row = await screen.findByTestId("tool-youtube");
    await waitFor(() => expect(within(row).getByTestId("tool-state")).toHaveTextContent("Connected: YouTube"));
    expect(within(row).queryByRole("link", { name: "Connect" })).toBeNull();
    expect(within(row).queryByText(/Without it/)).toBeNull();
  });

  it("says a required tool is not connected when no tool of its kind is", async () => {
    render("example-channel");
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
    const row = await screen.findByTestId("tool-raised-website");
    expect(row).toHaveTextContent("Without it: Each approved page needs one manual publish.");
    expect(within(row).getAllByText(reason)).toHaveLength(1);
    expect(row.textContent!.split(reason)).toHaveLength(2);
    expect(within(row).getByRole("link", { name: "Connect" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-412");
  });

  it("lists an open question that holds nothing under Ways to do better", async () => {
    const ask = improvement({ kind: "ask", connectorKind: null, label: "Which cars come first?", unlocks: "The order of the first ten videos.", fallback: "" });
    render("example-channel", { improvements: [ask, improvement()] });
    const block = await screen.findByTestId("ways-to-do-better");
    expect(within(block).getAllByRole("link")).toHaveLength(1);
    expect(within(block).getByRole("link", { name: /Which cars come first/ })).toBeInTheDocument();
  });

  it("draws no ways to do better when there are none", async () => {
    render("example-channel");
    expect(await screen.findByTestId("final-approver")).toBeInTheDocument();
    expect(screen.queryByTestId("ways-to-do-better")).toBeNull();
  });

  /** Task 11: a measure nothing has read takes no tile. A tile with a reading shows its number and when it was read. */
  it("shows only the numbers something read", async () => {
    const [views, watched, engaged] = youtubeReadings();
    const read = { ...views!, reading: { value: 22_140, readAt: "2026-10-28T11:45:00.000Z", source: "browser" as const, verified: true, factCount: 1 } };
    render("example-channel", { readings: { [functionIds.shorts]: [read, watched!, engaged!] } });
    const tiles = await screen.findAllByTestId("kpi-tile");
    expect(tiles).toHaveLength(1);
    expect(within(tiles[0]!).getByText("Video views")).toBeInTheDocument();
    expect(within(tiles[0]!).getByText("22,140")).toBeInTheDocument();
    expect(screen.queryByText("Average percent watched")).toBeNull();
    expect(screen.queryByText(/Never read|Never counted/)).toBeNull();
  });

  it("draws no tiles for a function whose numbers nothing has read", async () => {
    render("example-channel");
    expect(await screen.findByRole("heading", { name: "Example channel" })).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-tiles")).toBeNull();
  });

  /** Task 11: a function with no stages shows no stage block. */
  it("shows no stage block for a function that has no stages", async () => {
    render("example-channel");
    expect(await screen.findByRole("heading", { name: "Example channel" })).toBeInTheDocument();
    expect(screen.queryByText("Pipeline by stage")).toBeNull();
    expect(screen.queryByText("This function has no stages")).toBeNull();
  });

  /** Task 11: a function that promises nothing shows no promise block. */
  it("shows no promise block for a function that promises nothing", async () => {
    render("keep-the-site-up", { functions: [sreFunction()], tasks: [] });
    expect(await screen.findByRole("heading", { name: "Keep the site up" })).toBeInTheDocument();
    expect(screen.queryByText("What it promises")).toBeNull();
    expect(screen.queryByText("It promises nothing yet.")).toBeNull();
  });

  it("names what it promises", async () => {
    render("example-channel");
    expect(await screen.findByText("2 slots a day: 08:00, 18:00")).toBeInTheDocument();
  });

  /** The work products box: per type that has stages, in progress, waiting on you and done in 7 days. */
  it("counts the work products per type with stages, and links to the Work page", async () => {
    const waiting = workProductItem({ id: workProductIds.second, flags: { waitingOnYou: true, blocked: false, blockedReason: null } });
    const old = sentOut({ id: workProductIds.third, sentOutAt: "2026-01-01T09:00:00.000Z" });
    render("example-channel", { workProducts: [sentOut(), workProductItem(), waiting, old, factSheet("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a04")] });
    const products = await screen.findByTestId("work-products");
    const row = await within(products).findByTestId(`work-products-${typeIds.shortVideo}`);
    expect(row).toHaveTextContent("Short video");
    expect(within(row).getByTestId("in-flight")).toHaveTextContent("2");
    expect(within(row).getByTestId("waiting-on-you")).toHaveTextContent("1");
    expect(within(row).getByTestId("done-this-week")).toHaveTextContent("1");
    // A fact sheet has no stages, so it takes no row.
    expect(within(products).queryByText("Fact sheet")).toBeNull();
    expect(within(products).getByRole("link", { name: "See work in progress" })).toHaveAttribute("href", "/c/acme/teams/video-production/work");
  });

  it("draws no work products box for a function with no type that has stages", async () => {
    render("example-channel", { workProducts: [factSheet(workProductIds.second)] });
    expect(await screen.findByTestId("final-approver")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("function-tools")).toBeInTheDocument());
    expect(screen.queryByTestId("work-products")).toBeNull();
  });

  /** Spec section 3: the deliverables block is absent, not empty. */
  it("leaves the deliverables block out for a function that produces nothing", async () => {
    render("keep-the-site-up", { functions: [sreFunction()], tasks: [] });
    expect(await screen.findByRole("heading", { name: "Keep the site up" })).toBeInTheDocument();
    expect(screen.queryByText("Published work")).toBeNull();
    expect(screen.queryByTestId("work-products")).toBeNull();
  });

  /** The same function and the same short video type. Only `reviewableOutput` takes the block away. */
  it("leaves the deliverables block out for a function that reviews no output", async () => {
    render("example-channel", { functions: [withTrait(businessFunction(), "reviewableOutput", false)] });
    expect(await screen.findByRole("heading", { name: "Example channel" })).toBeInTheDocument();
    expect(screen.queryByText("Published work")).toBeNull();
    expect(screen.queryByTestId("sent-out-card")).toBeNull();
  });

  /**
   * steady-state.html#bf: one strip per slot time of the day, in the function's own timezone.
   *
   * Three slots passed: two skipped, one filled. The fourth has not come, so it is open. The sentence under them
   * counts every slot since the first one on 19 October, on this day or not.
   */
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

  it("shows no publish slots for a function that promises none", async () => {
    render("keep-the-site-up", { functions: [sreFunction()], tasks: [] });
    expect(await screen.findByRole("heading", { name: "Keep the site up" })).toBeInTheDocument();
    expect(screen.queryByTestId("publish-slot")).toBeNull();
    expect(screen.queryByText(/Publish slots/)).toBeNull();
  });

  /** Decision 4: hundreds, all alike, are one row each. The item's own page is the same page either way. */
  it("lists the published work as rows for a function with hundreds of alike work items", async () => {
    render("example-channel", { functions: [withTrait(businessFunction(), "manyInstances", true)], workProducts: [sentOut()] });
    const table = await screen.findByTestId("work-table");
    expect(within(table).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/work/${workProductIds.first}`);
    expect(screen.queryByTestId("sent-out-card")).toBeNull();
  });

  /** Task 6.3, B10: the last stage holds nothing open. It counts what reached it this week. The others count open work products. */
  it("counts open work products per stage, and the week's sent-out ones on the last stage", async () => {
    const lastWeek = new Date(Date.now() - 9 * 86_400_000).toISOString();
    render("example-channel", {
      functions: [stagedFunction()],
      workProducts: [
        sentOut(),
        sentOut({ id: workProductIds.second }),
        sentOut({ id: workProductIds.third, sentOutAt: lastWeek }),
        workProductItem({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a04", stage: inStage("triage") }),
      ],
    });
    const stages = await screen.findAllByTestId("pipeline-stage");
    expect(stages[2]).toHaveTextContent("Done");
    await waitFor(() => expect(within(stages[2]!).getByText("2")).toBeInTheDocument());
    expect(stages[2]).toHaveTextContent("Reached it in the last 7 days");
    expect(within(stages[0]!).getByText("1")).toBeInTheDocument();
  });

  /** Task 6.3, P7: a strip of three stages has three columns. A fixed five-column grid left grey boxes. */
  it("draws one column per stage and no filler", async () => {
    render("example-channel", { functions: [stagedFunction()] });
    const strip = await screen.findByTestId("pipeline-stages");
    expect(within(strip).getAllByTestId("pipeline-stage")).toHaveLength(3);
    expect(strip.children).toHaveLength(3);
    expect(strip.className).not.toMatch(/grid-cols-5/);
  });

  /** The case screens are gone. The function page is the way to the stage settings. */
  it("links the stages to their settings", async () => {
    render("example-channel", { functions: [stagedFunction()] });
    expect(await screen.findByRole("link", { name: "Change the stages" })).toHaveAttribute("href", `/c/acme/pipelines/${pipelineId}/settings`);
  });

  /** Task 6.3, P16: a rate over a week or a day reads in those words, not in hours. */
  it.each([
    [10_080, "1 a week"],
    [1_440, "1 a day"],
    [120, "1 every 2 hours"],
  ])("names a rate over %i minutes as %s", async (periodMinutes, line) => {
    const fn = businessFunction();
    render("example-channel", { functions: [businessFunction({ commitment: { ...fn.commitment!, kind: "rate", times: [], count: 1, periodMinutes } })] });
    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  /** Task 6.3, P13: the breadcrumb names the team, then the function. */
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

  /** Task 6.4, B11: a connection the person skipped is no platform. The list says it was skipped, and when. */
  it("shows no platform chip and says when for a connection the person skipped", async () => {
    const slot = solution().startingWork.connections[0]!;
    const skipped = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", identifier: "MEDA-392", title: connectionWorkTitle(slot), setupSlotKey: slot.key, status: "done", completedAt: "2026-10-28T09:00:00.000Z", resolution: "Skipped." });
    render("example-channel", { tasks: [deliverable(), skipped], workProducts: [sentOut()] });
    expect(await screen.findByRole("heading", { name: "Example channel" })).toBeInTheDocument();
    expect(await screen.findByText("Not connected. You skipped it on Oct 28, 2026.")).toBeInTheDocument();
    expect(await screen.findByTestId("sent-out-card")).toBeInTheDocument();
    expect(screen.queryByTestId("platform-chip")).toBeNull();
  });

  it("keeps the platform chip for a connection the person did not skip", async () => {
    render("example-channel", { workProducts: [sentOut()] });
    // One on the header, one on the published card.
    await waitFor(() => expect(screen.getAllByTestId("platform-chip")).toHaveLength(2));
    const chips = screen.getAllByTestId("platform-chip");
    for (const chip of chips) expect(chip).toHaveTextContent("YouTube");
  });
  /** Task 1.7: one line per rule with its badge, and a link to the block on the team page. */
  it("lists the rules here, each with its badge, and links to the team's rules", async () => {
    render("example-channel", {
      rules: [
        rule(),
        rule({ id: ruleIds.guardrail, businessFunctionId: null, source: "guardrail", act: "spend", text: "Ask me before you spend money or start a paid plan." }),
        rule({ id: ruleIds.proposal, source: "proposed", status: "proposed", act: null, text: "Keep my own slot.", reason: "A slot was missed." }),
      ],
    });
    const box = await screen.findByTestId("rules-here");
    const line = (text: string) => within(box).getByText(text).closest("li") as HTMLElement;
    expect(await within(box).findByText("Hold every video for my approval before it goes out.")).toBeInTheDocument();
    expect(line("Hold every video for my approval before it goes out.")).toHaveTextContent("Hindsight OS stops it until you approve");
    expect(line("Ask me before you spend money or start a paid plan.")).toHaveTextContent("The agents check this");
    expect(line("Keep my own slot.")).toHaveTextContent("Proposed");
    expect(within(box).getByRole("link", { name: "See the rules" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/rules");
  });

  it("says when no rule applies here", async () => {
    render("example-channel");
    expect(await within(await screen.findByTestId("rules-here")).findByText("No rule applies here yet.")).toBeInTheDocument();
  });

  /** The delete plan of 2026-11-02, Task 7: the delete sits at the foot, and after it the page goes to the team. */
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
    const section = await screen.findByTestId("delete-section");
    expect(section.parentElement?.lastElementChild).toBe(section);
    await userEvent.click(within(section).getByRole("button", { name: "Delete this function" }));
    expect(await screen.findByText("2 closed tasks and the run history stay.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Type Example channel to confirm"), "Example channel");
    await userEvent.click(screen.getByRole("button", { name: "Delete Example channel" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/teams/video-production"));
    expect(calls.filter((call) => call.method === "DELETE").map((call) => call.url)).toEqual([fnPath]);
  });
  it("lists the tests of a function that tests, and lists none for one that does not", async () => {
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

  /** Part 3: the steps the entry declares, before the plan. Done, open with a link to its task, or not started. */
  it("lists the getting-started steps first, each done, open with its task, or not started", async () => {
    const at = "2026-11-30T09:00:00.000Z";
    const fn = businessFunction({
      gettingStarted: [
        { key: "discovery", goal: "Agree what the channel is for", status: "done", taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01", taskIdentifier: "HOS-1", taskTitle: "Agree what the channel is for", doneAt: at },
        { key: "plan", goal: "Write the plan", status: "open", taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a02", taskIdentifier: "HOS-2", taskTitle: "Write the first plan", doneAt: null },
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
    expect(within(steps[1]!).getByRole("link", { name: "Open task HOS-2" })).toHaveAttribute("href", "/c/acme/tasks/HOS-2");
    expect(within(steps[2]!).getByText("Make the pilot")).toBeInTheDocument();
    expect(within(steps[2]!).getByText("Not started")).toBeInTheDocument();
    expect(within(steps[2]!).queryByRole("link")).toBeNull();
    // The steps come before the plan.
    expect(list.compareDocumentPosition(await screen.findByTestId("plan-block")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
