import { and, eq, inArray, sql } from "drizzle-orm";
import { accessRequests, agentSkills, agentWakeupRequests, agents, businessFunctions, deliverableTypes, documents, facts, pipelineStages, pipelineTransitions, pipelines, routineTriggers, routines, skills, taskInteractions, tasks, teams, users } from "@hindsight-os/db";
import { ORDER_TO_CASH, ORGANIZATION_GUARDRAILS, RUN_A_YOUTUBE_CHANNEL, SOLUTIONS, STANDARD_GUARDRAILS, Solution, WATCH_COMPETITORS, draftPlanOf, findSolution, pacingOf, suggestedTeamSize, type SolutionInstantiate, type SolutionInstantiated } from "@hindsight-os/shared";
import { listCommentsForTask } from "../../src/repos/task-comments";
import { createCompany } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { openThePlan } from "../support/open-the-plan";
import { answerSetupRequest, isConnectRequest, settleSetup, setupRequestsOf } from "../support/setup-requests";
import { instantOf } from "../../src/services/routine-schedule";
import { requireSite, withEntry } from "../support/required-site";
import { DEFAULT_DELIVERABLE_HOLD, ROUTINE_DECISION, hiresOf, measuresOf, slugFor, teamSlugFor, typesOf } from "../../src/services/solutions";

let ctx: TestContext;
let companyId: string;
let operatorId: string;

beforeAll(async () => {
  // Its own database: one pick is a single transaction of some forty statements, and it holds the company
  // row lock across every one of them. A suite sharing the database would stall on its own `reset()`
  // truncate while that lock is held, and the failure reads as an unrelated timeout.
  ctx = await createTestContext({}, { databaseSuffix: "solutions" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  operatorId = ctx.operator.id;
});
afterAll(() => ctx.close());

const pick = (name = "Example channel", team: SolutionInstantiate["team"] = null) =>
  ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name, variables: { team_name: "Media Network" }, team }, { kind: "user", id: operatorId });

/** The timezone of a routine's one cron trigger. Null for a trigger with no cron. */
const zoneOf = (routine: { triggers: Array<{ schedule: { kind: string; timeZone?: string } | null }> }) => {
  const schedule = routine.triggers[0]?.schedule;
  return schedule?.kind === "cron" ? (schedule.timeZone ?? null) : null;
};

/** Task 9.4: setup answered, the plan written and accepted, and every suggested role hired by its key. */
const open = (made: SolutionInstantiated, key = "run-a-youtube-channel") => openThePlan(ctx, companyId, made, key);

/** Plan 2026-11-24, Part C: the routines the solution made. Each function also has Plan the schedule, which the server keeps. */
const solutionRoutines = async () => (await ctx.services.routines.list(companyId)).filter((routine) => routine.keptKey === null);

/** What the company holds, as five counts. Read after a pick, and after a pick that failed. */
async function counts() {
  return {
    teams: (await ctx.db.select().from(teams).where(eq(teams.companyId, companyId))).length,
    functions: (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.companyId, companyId))).length,
    agents: (await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).length,
    routines: (await ctx.db.select().from(routines).where(eq(routines.companyId, companyId))).length,
    tasks: (await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId))).length,
  };
}

describe("reading a solution before anything is written", () => {
  it("names every agent the plan suggests, the lead first, one per role", () => {
    const hires = hiresOf(RUN_A_YOUTUBE_CHANNEL, { function_name: "Example channel" });
    expect(hires.map((hire) => hire.name)).toEqual(["Producer", "Researcher", "Editor", "Reviewer", "Publisher"]);
    expect(hires[0]?.role.lead).toBe(true);
    expect(hires.map((hire) => hire.model)).toEqual(["opus", "sonnet", "opus", "sonnet", "sonnet"]);
  });

  it("makes one type when the solution tracks and produces the same thing", () => {
    const types = typesOf(RUN_A_YOUTUBE_CHANNEL);
    expect(types).toHaveLength(1);
    expect(types[0]).toMatchObject({ key: "short-video", isDeliverable: true, completedBy: "publish" });
    expect(types[0]?.fields.map((field) => field.name)).toContain("sha256");
    // Part 4: the stored type keeps each choice, so a reading can copy it.
    expect(types[0]?.fields.filter((field) => field.choice).map((field) => field.name)).toEqual(["duration-seconds", "hook", "topic", "thumbnail-style", "narrator-voice", "look", "music", "story-format", "editor-model"]);
  });

  it("carries needsDocument from the produced type to the stored type", () => {
    const produces = RUN_A_YOUTUBE_CHANNEL.produces.map((type) => ({ ...type, needsDocument: "release-record" }));
    expect(typesOf({ ...RUN_A_YOUTUBE_CHANNEL, produces })[0]?.needsDocument).toBe("release-record");
    expect(typesOf(RUN_A_YOUTUBE_CHANNEL)[0]?.needsDocument).toBeNull();
  });

  /** Plan Task N2, PRD 4.5 and 8: the entry's result wait goes on the stored type. */
  it("carries the result wait from the produced type to the stored type", () => {
    expect(typesOf(RUN_A_YOUTUBE_CHANNEL)[0]?.resultAfterHours).toBe(168);
    expect(typesOf(findSolution("automate-seo-strategy")!).find((type) => type.key === "article")?.resultAfterHours).toBe(672);
  });

  /** Task G1: the short video and the article are read at several offsets. Another type reads once. */
  it("carries the read offsets from the produced type to the stored type", () => {
    expect(typesOf(RUN_A_YOUTUBE_CHANNEL)[0]?.resultReadsAtHours).toEqual([24, 72, 168]);
    expect(typesOf(findSolution("automate-seo-strategy")!).find((type) => type.key === "article")?.resultReadsAtHours).toEqual([168, 336, 672]);
    expect(typesOf(findSolution("run-social-media")!)[0]?.resultReadsAtHours).toBeNull();
  });

  it("refuses an entry whose type needs a document the entry does not declare", () => {
    const produces = RUN_A_YOUTUBE_CHANNEL.produces.map((type) => ({ ...type, needsDocument: "no-such-document" }));
    expect(Solution.safeParse({ ...RUN_A_YOUTUBE_CHANNEL, produces }).success).toBe(false);
    const declared = RUN_A_YOUTUBE_CHANNEL.documents[0]!.key;
    expect(Solution.safeParse({ ...RUN_A_YOUTUBE_CHANNEL, produces: produces.map((type) => ({ ...type, needsDocument: declared })) }).success).toBe(true);
  });

  it("turns each REPORTS line into a measure, keyed by the slug of its name", () => {
    const measures = measuresOf(RUN_A_YOUTUBE_CHANNEL);
    expect(measures.map((measure) => measure.key)).toEqual(["video-views", "watch-time", "video-engagement"]);
    // The entry promises nothing, so the zone is the one the install gives, and UTC when it gives none.
    for (const measure of measures) expect(measure.timezone).toBe("UTC");
    for (const measure of measuresOf(RUN_A_YOUTUBE_CHANNEL, "Europe/Lisbon")) expect(measure.timezone).toBe("Europe/Lisbon");
    // An entry that promises a zone keeps it. No entry in the catalog names one, so this test makes one.
    const support = findSolution("answer-support-tickets")!;
    for (const measure of measuresOf(support, "Europe/Lisbon")) expect(measure.timezone).toBe("Europe/Lisbon");
    const zoned = { ...support, promises: { ...support.promises!, timezone: "Asia/Tokyo" } };
    for (const measure of measuresOf(zoned, "Europe/Lisbon")) expect(measure.timezone).toBe("Asia/Tokyo");
  });

  it("derives a slug from the name, and leaves room for the team's suffix", () => {
    expect(slugFor("Example channel", "fallback")).toBe("example-channel");
    expect(slugFor("...", "fallback")).toBe("fallback");
    expect(teamSlugFor("example-channel")).toBe("example-channel-team");
    expect(teamSlugFor("a".repeat(64)).length).toBeLessThanOrEqual(64);
  });
});

const SEO_SITE_REQUIRED = requireSite(findSolution("automate-seo-strategy")!);
const WATCH_SITE_REQUIRED = requireSite(WATCH_COMPETITORS);

/** watch-competitors with its site required, and a job only a person can do, which does not block. */
const WATCH_WITH_JOB = Solution.parse({
  ...WATCH_SITE_REQUIRED,
  startingWork: { ...WATCH_SITE_REQUIRED.startingWork, jobs: [{ key: "sellers-portal", title: "Sign in to the sellers' portal", instruction: "Sign in to the sellers' portal in the browser this product opens.", confirmLabel: "I signed in" }] },
});

/** The body of the function's answers document. */
async function answersBody(made: SolutionInstantiated): Promise<string> {
  const [doc] = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.key, "answers"), inArray(documents.id, made.documentIds)));
  return (await ctx.services.documents.get(companyId, doc!.id)).currentRevision.body;
}

describe("the fields of the Start form", () => {
  const start = (input: Partial<SolutionInstantiate>, key = "run-a-youtube-channel") =>
    ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {}, ...input } as SolutionInstantiate, { kind: "user", id: operatorId });

  it("takes the goal, the answers and the north star the person changed", async () => {
    const made = await start({ goal: "sell", answers: { "what-you-sell": "https://example.com/course", "which-format": "shorts" }, northStar: { statement: "", measureKey: "watch-time", doneValue: 40 } });
    const body = await answersBody(made);
    expect(body).toContain("## The goal\nBuild an audience for my business.");
    expect(body).toContain("## What does your business sell?\nhttps://example.com/course");
    expect(body).toContain("## Shorts, long form or both?\nShorts");
    // The goal's own default, in place of the ask's.
    expect(body).toContain("The Researcher picks subjects that the buyers of the offer search for.");
    expect(body).toContain("The person set it on the Start form.");
    const sell = RUN_A_YOUTUBE_CHANNEL.goals.find((goal) => goal.key === "sell")!;
    expect(await ctx.services.northStars.get(companyId, made.businessFunctionId)).toMatchObject({ statement: sell.northStar!.statement, measureKey: "watch-time", doneValue: 40 });
    // No answer makes a task.
    expect((await setupRequestsOf(ctx, companyId, made.businessFunctionId)).map(({ task }) => task.title)).toEqual(["Connect video hosting"]);
  });

  it("reads the routines and the cadence default in the browser's timezone", async () => {
    const made = await start({ timezone: "Europe/Lisbon" });
    expect(await answersBody(made)).toContain("in the timezone Europe/Lisbon.");
    const routine = await ctx.services.routines.get(companyId, made.routineIds[0]!);
    expect(zoneOf(routine as never)).toBe("Europe/Lisbon");
    // The entry names no promise, so the function has no commitment. The kept routine reads the same zone.
    const kept = (await ctx.services.routines.list(companyId)).filter((item) => item.businessFunctionId === made.businessFunctionId && item.keptKey !== null);
    expect(kept.map((item) => zoneOf(item as never))).toEqual(["Europe/Lisbon"]);
  });

  it("refuses what the form cannot send, and writes nothing", async () => {
    const before = await counts();
    await expect(start({ goal: "no-such-goal" })).rejects.toMatchObject({ status: 400 });
    await expect(start({ answers: { "no-such-ask": "x" } })).rejects.toMatchObject({ status: 400 });
    await expect(start({ answers: { "which-format": "vertical" } })).rejects.toMatchObject({ status: 400 });
    // The goal to monetize leaves out the field for the offer.
    await expect(start({ goal: "monetize", answers: { "what-you-sell": "x" } })).rejects.toMatchObject({ status: 400 });
    await expect(start({ northStar: { statement: "", measureKey: "video-engagement", doneValue: null } })).rejects.toMatchObject({ status: 400 });
    expect(await counts()).toEqual(before);
  });

  /** The form does not start without a required field. A start from elsewhere gets a setup task for it, which holds the start. */
  it("asks for a required field left empty with a setup task that holds the start", () => withEntry(SEO_SITE_REQUIRED, async () => {
    const made = await start({}, "automate-seo-strategy");
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    expect(owed.map(({ task }) => task.title).sort()).toEqual(["Connect search performance", "Which site do we optimize?"]);
    expect(owed.find(({ task }) => task.title === "Which site do we optimize?")!.request.payload).toMatchObject({ setup: true, inWords: true });
    expect(owed.find(({ task }) => task.title === "Which site do we optimize?")!.request.payload.optional).toBeUndefined();
  }));

  /** The SEO entry requires nothing. The answers say the lead finds the site, and the team starts at install. */
  it("starts the SEO entry at install with its site left empty, and the lead finds the site", async () => {
    const made = await start({}, "automate-seo-strategy");
    expect(await answersBody(made)).toContain("## Which site do we optimize?\nThe person left this empty. The lead decides it in the plan.");
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");
    expect((await setupRequestsOf(ctx, companyId, made.businessFunctionId)).map(({ task }) => task.title)).toEqual(["Connect search performance"]);
  });

  it("starts a function with a required field once the field is filled, and owes nobody the answer", async () => {
    const made = await start({ answers: { "which-site": "https://example.com" } }, "automate-seo-strategy");
    expect(await answersBody(made)).toContain("## Which site do we optimize?\nhttps://example.com");
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    expect(owed.map(({ task }) => task.title)).toEqual(["Connect search performance"]);
  });
});

describe("picking a solution", () => {
  let made: SolutionInstantiated;
  beforeEach(async () => {
    made = await pick();
  });

  /**
   * Four work items need a person.
   *
   * `companies/media-network/skills/new-channel/SKILL.md` says creating the channel, its handle and its
   * verification are not board steps. An agent does those under the business login. So the person supplies the
   * one credential no agent has, and answers the three questions nobody else can.
   */
  it("installs the video entry with testing on", async () => {
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).traits.hasArms).toBe(true);
  });

  /** Plan Task N2, PRD 4.12 and 8: the install writes the entry's pacing as the function's stored settings. */
  it("copies the entry's pacing into the function's settings", async () => {
    expect(RUN_A_YOUTUBE_CHANNEL.pacing).toMatchObject({ planAheadDays: 7 });
    const [row] = await ctx.db.select({ pacing: businessFunctions.pacing }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(row!.pacing).toEqual(RUN_A_YOUTUBE_CHANNEL.pacing);
    expect(pacingOf(row!.pacing).planAheadDays).toBe(7);
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).pacing.planAheadDays).toBe(7);
  });

  /** An entry with no pacing keeps every default. */
  it("stores no pacing for an entry that gives none", async () => {
    const other = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "", variables: {} }, { kind: "user", id: operatorId });
    const [row] = await ctx.db.select({ pacing: businessFunctions.pacing }).from(businessFunctions).where(eq(businessFunctions.id, other.businessFunctionId));
    expect(row!.pacing).toEqual({});
  });

  it("leaves one team, one function, the lead, seven routines and one setup task", async () => {
    // One task: the one account to connect. The questions are fields of the Start form. Task 9.4: no work starts before the plan.
    // UX fixes, Task 3: the install makes no standing task. The list of first tasks names every task.
    // Plan 2026-11-24, Part C: seven routines of the entry, and Plan the schedule.
    expect(await counts()).toEqual({ teams: 1, functions: 1, agents: 1, routines: 8, tasks: 1 });
    expect(made.agentIds).toHaveLength(1);
    expect(made.routineIds).toHaveLength(7);
    expect(made.taskIds).toHaveLength(1);
    expect(made.documentIds).toHaveLength(6);
  });

  /** Task 9.4: the lead hires the other four after the person accepts the plan, each by its role key. */
  it("grows to the five agents the plan suggests once the person accepts it", async () => {
    await open(made);
    expect((await counts()).agents).toBe(suggestedTeamSize(RUN_A_YOUTUBE_CHANNEL));
    expect((await counts()).agents).toBe(5);
  });

  /**
   * UX fixes, Task 10: timer runs with no task held the agent's only slot, and work waited 33 to 52 minutes for a busy
   * agent. Each agent of the team runs when work wakes it, and runs up to five tasks at once. A routine still wakes it.
   */
  it("gives every agent of the team no timer and five runs at a time, and a routine still wakes its agent", async () => {
    await open(made);
    const team = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    expect(team).toHaveLength(5);
    for (const agent of team) expect(agent.heartbeat, agent.name).toMatchObject({ enabled: false, intervalSec: 0, maxConcurrentRuns: 5 });
    const daily = (await ctx.services.routines.list(companyId)).find((routine) => routine.name === "Daily report")!;
    const fired = await ctx.services.routines.runNow(companyId, daily.id, { kind: "user", id: ctx.operator.id });
    expect(fired.taskId).not.toBeNull();
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, fired.taskId!));
    expect(wakes.map((wake) => wake.agentId)).toContain(daily.agentId);
  });

  /**
   * P4.1: the SKILLS lines.
   *
   * Thirteen skills. Nine come from the general catalog and teach a method. Four ship with this solution and
   * teach the trade, so they are not in the catalog every company gets. Every instance of a named role holds
   * the skill.
   */
  it("installs the eighteen skills it declares and gives each one to every instance of the roles it names", async () => {
    expect(made.skillIds).toHaveLength(18);
    await open(made);
    // The skills of the install. The organization has its built-in skills beside them.
    const held = (await ctx.services.skills.audit(companyId)).filter((row) => made.skillIds.includes(row.skillId));
    const bySlug = new Map(held.map((row) => [row.slug, row.agentIds]));
    const names = await ctx.db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
    const holders = (slug: string) => (bySlug.get(slug) ?? []).map((id) => names.find((row) => row.id === id)?.name).sort();

    expect([...bySlug.keys()].sort()).toEqual([
      "asking-for-and-doing-a-review", "asking-the-person-to-connect-a-tool", "changing-the-plan", "designing-and-animating-a-video", "handing-work-to-another-agent", "inspecting-a-video-before-it-goes-out", "keeping-hypotheses", "keeping-team-pages", "learning-from-results",
      "memory-protocol", "metrics-and-ledger", "planning-the-schedule-of-a-goal", "reviewing-the-strategy", "starting-and-ending-a-task", "testing-two-values-of-a-choice", "working-on-the-youtube-channel", "writing-and-reviewing-a-video-script", "writing-the-first-plan",
    ]);
    // Part 9, Task 9.2: only the lead writes the plan, so only the lead holds the skill that teaches how.
    expect(holders("writing-the-first-plan")).toEqual(["Producer"]);
    expect(holders("changing-the-plan")).toEqual(["Producer"]);
    // PRD 4.9: the lead decides each hypothesis.
    expect(holders("keeping-hypotheses")).toEqual(["Producer"]);
    // PRD 4.6: the lead answers "Plan the schedule".
    expect(holders("planning-the-schedule-of-a-goal")).toEqual(["Producer"]);
    // PRD 4.8: the lead reviews the strategy.
    expect(holders("reviewing-the-strategy")).toEqual(["Producer"]);
    // Plan Task M8: the lead keeps the team's pages.
    expect(holders("keeping-team-pages")).toEqual(["Producer"]);
    // Task 4.6: the lead runs a test of one choice, and the Editor sets the choice on each video.
    expect(holders("testing-two-values-of-a-choice")).toEqual(["Editor", "Producer"]);
    // The seven every role gets, including the playbook this solution ships.
    expect(holders("starting-and-ending-a-task")).toEqual(["Editor", "Producer", "Publisher", "Researcher", "Reviewer"]);
    expect(holders("working-on-the-youtube-channel")).toHaveLength(5);
    // The three only the roles that make or judge a video get. Neither the Researcher nor the Publisher does.
    for (const slug of ["designing-and-animating-a-video", "writing-and-reviewing-a-video-script", "inspecting-a-video-before-it-goes-out"]) {
      expect(holders(slug), slug).toEqual(["Editor", "Producer", "Reviewer"]);
    }
  });

  it("owes one task to a person: the one credential", async () => {
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    // The questions are fields of the Start form, and the north star comes from the goal. Neither is a task.
    expect(owed.map(({ task }) => task.title)).toEqual(["Connect video hosting"]);
    // A setup task is the person's. No agent holds it, and it waits in todo for the answer.
    for (const { task } of owed) expect([task.assigneeKind, task.assigneeId, task.status], task.title).toEqual([null, null, "todo"]);
    // Every task names the function, which is what the Waiting on you queue groups by.
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId));
    for (const row of rows) expect(row.businessFunctionId).toBe(made.businessFunctionId);
  });

  /** A connection is a confirmation with the button and a decline. */
  it("asks for the connection with a request a screen can draw", async () => {
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    const connect = owed.find(({ task }) => task.title === "Connect video hosting")!;
    expect(isConnectRequest(connect.request)).toBe(true);
    expect(connect.request).toMatchObject({ kind: "confirmation", requestedByAgentId: null, payload: { setup: true, acceptLabel: "I connected it", rejectLabel: "Decline" } });
  });

  it("sets the north star of the first goal, and asks nobody for it", async () => {
    const star = await ctx.services.northStars.get(companyId, made.businessFunctionId);
    expect(star).toMatchObject(RUN_A_YOUTUBE_CHANNEL.goals[0]!.northStar!);
  });

  it("writes the goal, the north star and each default in the answers document, marked as defaults", async () => {
    const body = await answersBody(made);
    expect(body).toContain("## The goal\nGrow a channel so I can monetize.");
    expect(body).toContain("## The north star\n");
    expect(body).toContain("The team set it from the goal.");
    // An empty field with a default the lead decides tells the lead to decide it, in the entry's words.
    expect(body).toContain("## What is the channel about, and who is it for?\nThe person left this empty. The lead decides it in the plan. The default: The Researcher picks the subject");
    expect(body).toContain("## Shorts, long form or both?\nThe person left this empty. The team uses the default: Shorts and long form.");
    // The goal to monetize leaves out the field for the offer.
    expect(body).not.toContain("What does your business sell");
    // The cadence default names the timezone of the person who installs, UTC when the person has none.
    expect(body).toContain("One video a day, at a time the team picks, in the timezone UTC.");
  });
  it("writes the slot key on each connect task, and no picked tool", async () => {
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    const connect = owed.find(({ task }) => task.title === "Connect video hosting")!;
    const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, connect.task.id));
    expect(row).toMatchObject({ setupSlotKey: "google", setupToolIdentity: null });
  });

  it("describes a connect task by the purpose and the kind, and suggests a tool", async () => {
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    const connect = owed.find(({ task }) => task.title === "Connect video hosting")!;
    expect(connect.task.description).toContain("The channel lives under this login.");
    expect(connect.task.description).toContain("video hosting");
    expect(connect.task.description).not.toContain("Sign in at");
    expect((connect.request.payload as { prompt: string }).prompt).toBe("Connect a tool for video hosting. The team suggests YouTube. The channel lives under this login. The team creates it as a Brand Account, uploads to it, and reads its numbers.");
  });

  /**
   * P2.5: a connector slot with a sign-in page gets an access request beside its connect task.
   *
   * The ask is what opens the browser at that page, and it names the task, so saving the login closes the
   * task. A slot with no page is a choice first, so it gets the task and no ask.
   */
  it("raises one access request per connector slot that names a sign-in page, each naming its task", async () => {
    const asks = await ctx.db.select().from(accessRequests).where(eq(accessRequests.companyId, companyId));
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId));
    const titleOf = (taskId: string | null) => rows.find((row) => row.id === taskId)?.title ?? null;
    expect(asks.map((ask) => [ask.account, ask.origins, titleOf(ask.taskId)])).toEqual([["Google", ["https://accounts.google.com"], "Connect video hosting"]]);
    for (const ask of asks) expect(ask.status).toBe("pending");
  });

  it("puts all five agents in the team and makes the Producer its lead", async () => {
    await open(made);
    const [team] = await ctx.db.select().from(teams).where(eq(teams.id, made.teamId));
    const members = await ctx.db.select().from(agents).where(eq(agents.teamId, made.teamId));
    expect(members).toHaveLength(5);
    const lead = members.find((agent) => agent.id === team?.leadAgentId);
    expect(lead?.name).toBe("Producer");
    // The lead reports to nobody; everybody else reports to the lead.
    expect(lead?.reportsToAgentId).toBeNull();
    for (const member of members.filter((agent) => agent.id !== lead?.id)) expect(member.reportsToAgentId).toBe(lead?.id);
  });

  it("hires each instance on the model and the effort the solution declares", async () => {
    await open(made);
    const rows = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const config = (name: string) => rows.find((row) => row.name === name)?.harness?.config as Record<string, unknown> | undefined;
    expect(config("Producer")).toMatchObject({ model: "opus", effort: "high" });
    expect(config("Editor")).toMatchObject({ model: "opus", effort: "medium" });
    expect(config("Reviewer")).toMatchObject({ model: "sonnet", effort: "medium" });
    expect(config("Publisher")).toMatchObject({ model: "sonnet", effort: "low" });
    // The operator picked the solution, so every hire is active and none waits for approval.
    for (const row of rows) expect(row.status).toBe("active");
  });

  /**
   * The harness the person chose on the discovery screen.
   *
   * One model for the whole team is a choice somebody makes. The solution gives the producer opus and the
   * researcher sonnet, and it means it, so a pick that names no model keeps those. The effort stays per
   * role either way: it belongs to the job, not to the runtime.
   */
  it("hires on the harness the pick names, and takes one model for the whole team only when asked", async () => {
    await ctx.reset();
    companyId = (await createCompany(ctx)).id;
    const haiku = await ctx.services.solutions.instantiate(
      companyId,
      "run-a-youtube-channel",
      { name: "Example channel", variables: { team_name: "Media Network" }, harness: { kind: "fake", model: "haiku" } },
      { kind: "user", id: operatorId },
    );
    // The lead hires the rest on the lead's harness, and the model the person chose for the whole team.
    await open(haiku);
    const rows = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const config = (name: string) => rows.find((row) => row.name === name)?.harness?.config as Record<string, unknown> | undefined;
    for (const row of rows) expect(row.harness?.kind).toBe("fake");
    expect(config("Producer")).toMatchObject({ model: "haiku", effort: "high" });
    expect(config("Researcher")).toMatchObject({ model: "haiku", effort: "medium" });
  });

  /**
   * Codex lists its models and none is the solution's opus or sonnet. The setup screen tells the person every
   * role runs the harness default, so each hire carries that model and the CLI does not fall to its own.
   */
  it("hires on the harness default when the harness cannot run the role's model and nobody picked one", async () => {
    await ctx.reset();
    companyId = (await createCompany(ctx)).id;
    await ctx.services.solutions.instantiate(
      companyId,
      "run-a-youtube-channel",
      { name: "Example channel", variables: { team_name: "Media Network" }, harness: { kind: "codex_local", model: null } },
      { kind: "user", id: operatorId },
    );
    const rows = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.harness?.config).toMatchObject({ model: "gpt-6-astra" });
  });

  it("fills the holes in the charter, and keeps the shared working rules", async () => {
    const [producer] = await ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.name, "Producer")));
    expect(producer?.charter).toContain("You are the Producer of the Media Network team.");
    // Task 2.1: the handle is an answer, so the charter points at the document that holds the answers.
    expect(producer?.charter).toContain('"What the person told the team" name its handle');
    expect(producer?.charter).toContain("## How you work");
    expect(producer?.charter).not.toContain("{{");
  });

  it("expands the preset into the seven traits, and keeps the types and the promise", async () => {
    const built = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
    expect(built.traits).toEqual({ reviewableOutput: true, owedToAPerson: true, hasStages: true, waitsOutside: false, hasWindow: false, hasArms: true, manyInstances: false });
    expect(built.solutionKey).toBe("run-a-youtube-channel");
    expect(built.status).toBe("setting_up");
    expect(built.pipelineId).toBe(made.pipelineId);
    expect(built.deliverableTypes.map((type) => type.key)).toEqual(["short-video"]);
    // The entry promises no cadence. The Producer sets it with set_cadence from the person's answer.
    expect(built.commitment).toBeNull();
  });

  /**
   * The four stages of one video: fact sheet, script, build, upload.
   *
   * The editor whose turn it is writes the script and builds the video, and the producer reviews both. Review is a step on the build, so it is not a stage of its own.
   */
  it("gives the function four stages, each owned by the agent that holds that step, and three edges", async () => {
    // Task 9.4: no stage has an owner before the lead hires its role. The Producer owns none of the four.
    const before = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId));
    for (const stage of before) expect(stage.ownerAgentId, stage.key).toBeNull();
    await open(made);
    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId)).orderBy(pipelineStages.position);
    const rows = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const nameOf = (id: string | null) => rows.find((row) => row.id === id)?.name ?? null;
    expect(stages.map((stage) => [stage.key, nameOf(stage.ownerAgentId)])).toEqual([
      ["fact-sheet", "Researcher"],
      ["script", "Editor"],
      ["build", "Editor"],
      ["upload", "Publisher"],
    ]);
    expect(stages.filter((stage) => stage.isTerminal).map((stage) => stage.key)).toEqual(["upload"]);
    expect(await ctx.db.select().from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, made.pipelineId))).toHaveLength(3);
    // The two rows point at each other, so either one can be read first.
    const [pipeline] = await ctx.db.select().from(pipelines).where(eq(pipelines.id, made.pipelineId));
    expect(pipeline?.businessFunctionId).toBe(made.businessFunctionId);
  });

  /** Task 8.3: the subtitle read "From Run a YouTube channel. It runs for Run a YouTube channel." */
  it("says once which function a routine runs for", async () => {
    const built = await solutionRoutines();
    for (const routine of built) expect(routine.description, routine.name).toBe("Runs for Example channel.");
  });

  it("gives each routine its cron, the timezone of the person who installs, and the agent that starts it", async () => {
    await open(made);
    const built = await solutionRoutines();
    expect(built).toHaveLength(7);
    const byName = new Map(built.map((routine) => [routine.name, routine]));
    expect(byName.get("Daily report")?.agentName).toBe("Producer");
    expect(byName.get("Topic backlog")?.agentName).toBe("Researcher");
    expect(byName.get("Studio reading")?.agentName).toBe("Publisher");
    const dailyReport = RUN_A_YOUTUBE_CHANNEL.routines.find((routine) => routine.key === "daily-report")!;
    // The operator has no timezone, so the routines run in UTC until the Producer sets the team's own times.
    expect(byName.get("Daily report")?.triggers[0]?.schedule).toEqual({ kind: "cron", expression: dailyReport.cron, timeZone: "UTC" });
    for (const routine of built) expect(zoneOf(routine), routine.name).toBe("UTC");
    // One line of work, so no routine belongs to a strategy anybody switched off.
    expect(built.filter((routine) => routine.enabled)).toHaveLength(7);
    // Every routine names the function it runs for, which is what the Task Board reads them by.
    for (const routine of built) expect(routine.businessFunctionId, routine.name).toBe(made.businessFunctionId);
    // No routine belongs to an Editor or the Reviewer: their work arrives from the Producer.
    const owners = new Set(built.map((routine) => routine.agentName));
    expect(owners).toEqual(new Set(["Producer", "Researcher", "Publisher"]));
  });

  it("keeps the plan, the four declared documents and the answers document on the function's own pipeline, each with its starting template", async () => {
    const rows = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerId, made.pipelineId)));
    expect(rows.map((row) => row.key).sort()).toEqual(["answers", "channel-changes", "plan", "release-record", "style-rules", "targets"]);
    for (const row of rows) expect(row.ownerKind).toBe("pipeline");
    const detail = await ctx.services.documents.get(companyId, made.documentIds[1]!);
    expect(detail.currentRevision.revisionNumber).toBe(1);
    expect(detail.currentRevision.body).toContain("# Release record");
  });

  /** Part 9, Task 9.1: the entry's text is revision 1 of the function's document `plan`, the first one the install writes. */
  it("writes the entry's text as revision 1 of the function document called Plan", async () => {
    const plan = await ctx.services.documents.get(companyId, made.documentIds[0]!);
    expect(plan).toMatchObject({ key: "plan", title: "Plan", ownerKind: "pipeline", ownerId: made.pipelineId });
    expect(plan.currentRevision.revisionNumber).toBe(1);
    // Task 9.4: the entry's draft plan, with the team's name filled in.
    expect(plan.currentRevision.body).toBe(draftPlanOf(RUN_A_YOUTUBE_CHANNEL, { team_name: "Media Network", function_name: "Example channel" }));
    expect(plan.currentRevision.body).toContain("- **Publisher** (`publisher`).");
  });

  /** P3 Task 2.3: the numbers a function reports are rows, written by the same transaction. */
  it("leaves three measures and three KPIs, each with no fact", async () => {
    const measures = await ctx.services.facts.listMeasures(companyId, made.businessFunctionId);
    expect(measures.map((measure) => measure.key).sort()).toEqual(["video-engagement", "video-views", "watch-time"]);
    // `browser` and not `connector`: no connector can read a view count, so the measure names what reads it.
    // `browser` names the page as well, which is what the server compares the agent's browser against.
    for (const measure of measures) {
      // No read time: the Producer sets when the numbers are read, from the team's cadence.
      expect(measure).toMatchObject({ source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAtClock: null, timezone: "UTC" });
    }
    expect(measures.find((measure) => measure.key === "watch-time")?.unit).toBe("percent");
    expect(made.measureIds).toHaveLength(3);
    expect(made.kpiIds).toHaveLength(3);
    const readings = await ctx.services.kpis.readingsOf(companyId, made.businessFunctionId);
    expect(readings.map((tile) => tile.kpi.name)).toEqual(["Video views", "Watch time", "Video engagement"]);
    // Nothing has read any of them, so every tile says so. Never a nought.
    for (const tile of readings) expect(tile.reading).toEqual({ value: null, readAt: null, source: null, verified: false, factCount: 0 });
    expect(await ctx.db.select().from(facts).where(eq(facts.companyId, companyId))).toHaveLength(0);
  });

  /**
   * P3 Task 3.1: the routine that reads the numbers.
   *
   * `studio-reading` runs at the times the Producer sets. Its task has to say which numbers to read, the page to read them
   * on, and where to post each one, or the Publisher reads three numbers and writes nothing down.
   */
  it("gives the studio reading routine a task that names all three numbers and the page", async () => {
    // The routines wait for setup and for the plan, so this reads the task one makes once the Publisher is hired.
    await open(made);
    const built = await ctx.services.routines.list(companyId);
    const studio = built.find((routine) => routine.name === "Studio reading")!;
    const run = await ctx.services.routines.runNow(companyId, studio.id, { kind: "user", id: operatorId });
    expect(run.outcome).toBe("materialised");
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, run.taskId!));
    for (const key of ["video-views", "watch-time", "video-engagement"]) expect(task!.description).toContain(key);
    expect(task!.description).toContain("https://studio.youtube.com");
    expect(task!.description).toContain(`business-functions/${made.businessFunctionId}/measures`);
    expect(task!.description).toContain("POST /api/v1/companies/{companyId}/facts");
    // The Publisher owns the reading, so the task it makes is the Publisher's.
    expect(task!.assigneeKind).toBe("agent");
    // Every other routine's instruction is the one the solution wrote, with no numbers added.
    const daily = built.find((routine) => routine.name === "Comment replies")!;
    expect(daily.instructions).not.toContain("video-views");
  });

  /** A second company, because one company may pick one solution once. See the test below. */
  it("takes the name the person gave, and falls back to the entry's function name", async () => {
    const other = (await createCompany(ctx, { name: "Northwind", slug: "northwind" })).id;
    const second = await ctx.services.solutions.instantiate(other, "run-a-youtube-channel", { name: "", variables: {} }, { kind: "user", id: operatorId });
    const built = await ctx.services.businessFunctions.get(other, second.businessFunctionId);
    expect(built.name).toBe("YouTube channel");
    expect(built.slug).toBe("youtube-channel");
  });

  /**
   * A solution is a template, so one company may build it twice.
   *
   * Two YouTube channels are two teams from one entry. A second pick with the same name takes the next free
   * slug and the name follows it, rather than being refused: the Boss runs two channels.
   */
  it("builds a second team from the same solution, under its own slug", async () => {
    // With no team choice, a second marketing pick joins Marketing team. A second channel asks for its own team.
    const second = await pick("Example channel", { kind: "new", name: "Second channel" });
    expect(second.businessFunctionSlug).toBe("example-channel-2");
    expect((await counts()).functions).toBe(2);
    expect((await ctx.services.businessFunctions.get(companyId, second.businessFunctionId)).name).toBe("Example channel 2");
  });

  it("names the second team's agents by their role, with no number, because a name is unique only in its team", async () => {
    const second = await pick("Example channel", { kind: "new", name: "Second channel" });
    const leads = (await ctx.services.agents.list(companyId)).filter((agent) => agent.role === "pm");
    expect(leads.map((agent) => agent.name)).toEqual(["Producer", "Producer"]);
    expect(new Set(leads.map((agent) => agent.slug)).size).toBe(2);
    expect(leads.some((agent) => agent.id === second.agentIds[0])).toBe(true);
  });

  it("allows a different solution in the same company", async () => {
    await expect(ctx.services.solutions.instantiate(companyId, "order-to-cash", { name: "", variables: {} }, { kind: "user", id: operatorId })).resolves.toBeDefined();
    expect((await counts()).functions).toBe(2);
  });
});

/**
 * One transaction.
 *
 * The person presses one button. A team with four of its six agents, or a function whose stages nobody owns,
 * gives the person a screen that cannot say which half is missing.
 */
/**
 * The Boss's rule of 2026-11-12: the entry names no timezone. The routines and the numbers take the zone of the
 * person who installs, and UTC when that person has none.
 */
describe("the timezone a pick uses", () => {
  it("gives the routines and the numbers the timezone of the person who installs", async () => {
    await ctx.db.update(users).set({ timezone: "Asia/Tokyo" }).where(eq(users.id, operatorId));
    const made = await pick();
    const built = await solutionRoutines();
    expect(built).toHaveLength(RUN_A_YOUTUBE_CHANNEL.routines.length);
    for (const routine of built) expect(zoneOf(routine), routine.name).toBe("Asia/Tokyo");
    for (const measure of await ctx.services.facts.listMeasures(companyId, made.businessFunctionId)) expect(measure.timezone, measure.key).toBe("Asia/Tokyo");
  });

  it("falls back to UTC when the person's timezone is not one the clock knows", async () => {
    await ctx.db.update(users).set({ timezone: "Not/AZone" }).where(eq(users.id, operatorId));
    await pick();
    for (const routine of await ctx.services.routines.list(companyId)) expect(zoneOf(routine), routine.name).toBe("UTC");
  });

  /** An entry keeps its times and its cap. Only the zone of the promise comes from the person who installs. */
  it("gives a clock slot promise the timezone of the person who installs, and keeps its times", async () => {
    await ctx.db.update(users).set({ timezone: "Asia/Tokyo" }).where(eq(users.id, operatorId));
    const entry = findSolution("run-social-media")!;
    const made = await ctx.services.solutions.instantiate(companyId, entry.key, { name: "", variables: {} }, { kind: "user", id: operatorId });
    const built = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
    expect(built.commitment).toMatchObject({ kind: "clock_slot", times: entry.promises!.times, wipCap: entry.promises!.wipCap, timezone: "Asia/Tokyo" });
    for (const routine of await ctx.services.routines.list(companyId)) expect(zoneOf(routine), routine.name).toBe("Asia/Tokyo");
  });

  it("gives a promise UTC when the person who installs has no timezone", async () => {
    const entry = findSolution("answer-support-tickets")!;
    const made = await ctx.services.solutions.instantiate(companyId, entry.key, { name: "", variables: {} }, { kind: "user", id: operatorId });
    const built = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
    expect(built.commitment).toMatchObject({ kind: "response_window", withinMinutes: entry.promises!.withinMinutes, timezone: "UTC" });
  });
});

/** Plan 2026-11-24, Part B: a solution routine names skills the solution ships, and its routine gives them to its task's run. */
describe("the skills a solution routine names", () => {
  it("gives the routine the skills it names, and no skills to the routines that name none", async () => {
    const slug = RUN_A_YOUTUBE_CHANNEL.skills[0]!.slug;
    const entry = Solution.parse({ ...RUN_A_YOUTUBE_CHANNEL, routines: RUN_A_YOUTUBE_CHANNEL.routines.map((routine) => (routine.key === "daily-report" ? { ...routine, skills: [slug] } : routine)) });
    await withEntry(entry, () => pick());
    const built = await solutionRoutines();
    const expected = (name: string) => (name === "Daily report" ? [slug] : name === "Results review" ? ["learning-from-results"] : []);
    for (const routine of built) expect(routine.skills.map((skill) => skill.slug), routine.name).toEqual(expected(routine.name));
  });

  it("reads a routine with no skills as a routine that names none", () => {
    const routines = Solution.parse(RUN_A_YOUTUBE_CHANNEL).routines;
    expect(routines.find((routine) => routine.key === "results-review")?.skills).toEqual(["learning-from-results"]);
    expect(routines.filter((routine) => routine.key !== "results-review").every((routine) => routine.skills.length === 0)).toBe(true);
  });
});

describe("a pick that fails part way through", () => {
  it("leaves no team, no agents, no function, no routines and no tasks", async () => {
    // The pipeline key is taken, so the pick fails at step 4, after the team and all six hires are written.
    await ctx.services.pipelines.createPipeline(companyId, { key: "example-channel", name: "Taken", description: "", intakeForm: [], stages: [] }, null);
    await expect(pick()).rejects.toThrow(/pipeline with that key already exists/);
    expect(await counts()).toEqual({ teams: 0, functions: 0, agents: 0, routines: 0, tasks: 0 });
    expect(await ctx.db.select().from(pipelines).where(eq(pipelines.companyId, companyId))).toHaveLength(1);
    // The skills are written before the pipeline, so the rollback is what takes them back out.
    expect((await ctx.services.skills.list(companyId, null)).filter((skill) => !skill.builtIn)).toEqual([]);
  });

  it("says nothing was created, so the person knows to press it again", async () => {
    await ctx.services.pipelines.createPipeline(companyId, { key: "example-channel", name: "Taken", description: "", intakeForm: [], stages: [] }, null);
    await expect(pick()).rejects.toThrow(/Nothing was created/);
  });

  /**
   * P6 moved where this is refused. The slug unique index used to catch it, part way through writing rows, and
   * the sentence read "already exists". `instantiateWithin` now checks the solution under the company lock
   * before it writes anything, so the person reads which function they already have.
   */
  it("leaves the first team untouched when a second is built from the same solution", async () => {
    const first = await pick();
    await pick("Example channel", { kind: "new", name: "Second channel" });
    // Plan 2026-11-24, Part C: each function also has Plan the schedule.
    expect(await counts()).toEqual({ teams: 2, functions: 2, agents: 2, routines: 16, tasks: 2 });
    expect((await ctx.services.businessFunctions.get(companyId, first.businessFunctionId)).slug).toBe("example-channel");
  });

  /** A name another solution already took gets the next free slug too, rather than a refusal part way through. */
  it("gives a different solution its own slug when the name is taken", async () => {
    await pick("Money");
    const other = await ctx.services.solutions.instantiate(companyId, "order-to-cash", { name: "Money", variables: {} }, { kind: "user", id: operatorId });
    expect(other.businessFunctionSlug).toBe("money-2");
  });

  it("refuses a solution nothing declares, and a company that does not exist", async () => {
    await expect(ctx.services.solutions.instantiate(companyId, "run-a-tv-channel", { name: "", variables: {} }, { kind: "user", id: operatorId })).rejects.toThrow(/No solution with that key/);
    await expect(ctx.services.solutions.instantiate("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50", "run-a-youtube-channel", { name: "", variables: {} }, { kind: "user", id: operatorId })).rejects.toThrow(/Company not found/);
  });
});

/**
 * P4.3 Task 3.2: two solutions, one company.
 *
 * One company, two teams, two functions and one rail. One makes a video somebody watches before it goes out.
 * The other chases one invoice until the money arrives. The work of both lives in `tasks`.
 */
describe("a case solution beside the video one", () => {
  let video: SolutionInstantiated;
  let cash: SolutionInstantiated;

  beforeEach(async () => {
    video = await pick();
    cash = await ctx.services.solutions.instantiate(
      companyId,
      "order-to-cash",
      { name: "Collect what we are owed", variables: { team_name: "Finance" } },
      { kind: "user", id: operatorId },
    );
  }, 60_000);

  it("leaves two teams, two functions, two leads, eleven routines and four setup tasks", async () => {
    // Plan 2026-11-24, Part C: each function also has Plan the schedule.
    expect(await counts()).toEqual({ teams: 2, functions: 2, agents: 2, routines: 13, tasks: 4 });
    expect(cash.agentIds).toHaveLength(1);
    expect(cash.routineIds).toHaveLength(4);
    // The plan, the three declared documents and the answers.
    expect(cash.documentIds).toHaveLength(5);
    // The portal job and two read slots. The terms are net 30 when the start leaves them empty. The two delivery homes make no task. Task 9.4: no work starts before the plan.
    expect(cash.taskIds).toHaveLength(3);
  });

  /** Both functions' work is rows in `tasks`, each naming the function that owns it. */
  it("keeps the work of both functions in tasks, under the function that owns it", async () => {
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId));
    const mine = (id: string) => rows.filter((row) => row.businessFunctionId === id).length;
    // Each function's first work. UX fixes, Task 3: no standing task.
    expect(mine(video.businessFunctionId)).toBe(1);
    expect(mine(cash.businessFunctionId)).toBe(3);
    expect(rows.filter((row) => row.businessFunctionId === null)).toEqual([]);
    // Nothing waits on anybody outside yet: the wait is written when a deal reaches the customer.
    for (const row of rows) expect([row.waitingOn, row.waitingSince]).toEqual([null, null]);
  });

  /** A read slot makes a setup task. A delivery home makes none: the lead picks it in the plan. */
  it("asks the person to connect each read slot, and makes no task for a delivery home", async () => {
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, cash.businessFunctionId)));
    expect(rows.map((row) => row.setupSlotKey)).toEqual(expect.arrayContaining(["crm", "bank"]));
    expect(rows.map((row) => row.title)).toEqual(expect.arrayContaining(["Connect CRM", "Connect bank"]));
    expect(rows.map((row) => row.setupSlotKey)).not.toContain("accounting");
  });

  /**
   * The three traits P4 is about.
   *
   * The two functions answer `reviewableOutput`, `waitsOutside` and `manyInstances` the opposite way, and
   * agree on the other four. That is what makes the screens differ without either one reading a preset name.
   */
  it("gives the two functions opposite answers on exactly four traits", async () => {
    const shorts = await ctx.services.businessFunctions.get(companyId, video.businessFunctionId);
    const invoices = await ctx.services.businessFunctions.get(companyId, cash.businessFunctionId);
    expect(invoices.traits).toEqual({ reviewableOutput: false, owedToAPerson: true, hasStages: true, waitsOutside: true, hasWindow: false, hasArms: false, manyInstances: true });
    const differ = (Object.keys(invoices.traits) as (keyof typeof invoices.traits)[]).filter((name) => invoices.traits[name] !== shorts.traits[name]);
    expect(differ.sort()).toEqual(["hasArms", "manyInstances", "reviewableOutput", "waitsOutside"]);
  });

  /** Decision 2: a case has no deliverable, so the rail has no Published work entry for it. */
  it("gives the case function one tracked type and nothing that leaves the company", async () => {
    const invoices = await ctx.services.businessFunctions.get(companyId, cash.businessFunctionId);
    expect(invoices.solutionKey).toBe("order-to-cash");
    expect(invoices.deliverableTypes.map((type) => [type.key, type.isDeliverable])).toEqual([["deal", false]]);
    expect(invoices.commitment).toMatchObject({ kind: "response_window", withinMinutes: 2880, wipCap: null });
  });

  it("gives the case function six stages, the first owned by the CRM watcher and the rest by the Collector", async () => {
    await open(cash, "order-to-cash");
    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, cash.pipelineId)).orderBy(pipelineStages.position);
    const rows = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const nameOf = (id: string | null) => rows.find((row) => row.id === id)?.name ?? null;
    expect(stages.map((stage) => [stage.key, nameOf(stage.ownerAgentId)])).toEqual([
      ["closed", "CRM watcher"],
      ["details-gathered", "Collector"],
      ["invoice-drafted", "Collector"],
      ["submitted", "Collector"],
      ["chasing", "Collector"],
      ["paid", "Collector"],
    ]);
    expect(stages.filter((stage) => stage.isTerminal).map((stage) => stage.key)).toEqual(["paid"]);
    expect(await ctx.db.select().from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, cash.pipelineId))).toHaveLength(5);
  });

  /** Fourteen skills, every one from the general catalog. This solution ships no trade skill of its own. */
  it("installs the fifteen general skills the order-to-cash entry declares", async () => {
    expect(cash.skillIds).toHaveLength(15);
    await open(cash, "order-to-cash");
    // Each team has its own copy of a skill, so the audit is read for the copies of this team only.
    const held = (await ctx.services.skills.audit(companyId)).filter((row) => cash.skillIds.includes(row.skillId));
    const bySlug = new Map(held.map((row) => [row.slug, row.agentIds]));
    const names = await ctx.db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
    const holders = (slug: string) => (bySlug.get(slug) ?? []).map((id) => names.find((row) => row.id === id)?.name).filter((name) => name === "CRM watcher" || name === "Collector").sort();
    expect(holders("working-in-a-browser")).toEqual(["Collector"]);
    expect(holders("metrics-and-ledger")).toEqual(["Collector"]);
    expect(holders("keeping-hypotheses")).toEqual(["Collector"]);
    expect(holders("planning-the-schedule-of-a-goal")).toEqual(["Collector"]);
    expect(holders("reviewing-the-strategy")).toEqual(["Collector"]);
  });

  /** Every number is a count over our own rows, so no measure names a page and none has a reading time. */
  it("leaves three count measures on the case function, each with no fact", async () => {
    const measures = await ctx.services.facts.listMeasures(companyId, cash.businessFunctionId);
    expect(measures.map((measure) => measure.key).sort()).toEqual(["amount-outstanding", "days-from-close-to-cash", "invoices-approved-with-no-change"]);
    for (const measure of measures) expect(measure).toMatchObject({ source: "count", from: "deal rows", origin: null, readAtClock: null });
    expect(measures.find((measure) => measure.key === "invoices-approved-with-no-change")?.unit).toBe("percent");
    expect(measures.find((measure) => measure.key === "amount-outstanding")?.unit).toBe("money_cents");
    // The tiles of one function never read the other's numbers.
    const readings = await ctx.services.kpis.readingsOf(companyId, cash.businessFunctionId);
    expect(readings.map((tile) => tile.kpi.name)).toEqual(["Invoices approved with no change", "Days from close to cash", "Amount outstanding"]);
    for (const tile of readings) expect(tile.reading).toEqual({ value: null, readAt: null, source: null, verified: false, factCount: 0 });
  });

  /** No routine of either function posts a number it was told to read. */
  it("gives the case routines no numbers to post", async () => {
    const built = await solutionRoutines();
    const mine = built.filter((routine) => routine.businessFunctionId === cash.businessFunctionId);
    expect(mine.map((routine) => routine.name).sort()).toEqual(["Daily chase", "First invoice run", "Watch for closed deals", "Weekly debt review"]);
    for (const routine of mine) expect(routine.instructions).not.toContain("POST /api/v1/companies/{companyId}/facts");
  });

  it("puts both functions in one rail, in name order", async () => {
    const rail = await ctx.services.businessFunctions.list(companyId);
    expect(rail.map((fn) => fn.name)).toEqual(["Collect what we are owed", "Example channel"]);
    expect(rail.map((fn) => fn.teamId).sort()).toEqual([cash.teamId, video.teamId].sort());
  });
});

/**
 * Task 1.3: a pick writes the rules the team starts with.
 *
 * Every team gets the standard guardrails, with the source `guardrail`. Then it gets its entry's own rules,
 * with the source `entry`. Each rule is active and is for the new business function.
 */
describe("the rules a pick writes", () => {
  it("writes the standard guardrails, then the entry's rules, each active and for the new function", async () => {
    const made = await pick();
    const every = await ctx.services.rules.list(companyId, made.businessFunctionId);
    const rules = every.filter((rule) => rule.businessFunctionId !== null);
    // Part C5b: the first install also writes the organization guardrails, for every team.
    expect(every.filter((rule) => rule.businessFunctionId === null).map((rule) => [rule.text, rule.act, rule.source])).toEqual(ORGANIZATION_GUARDRAILS.map((g) => [g.text, g.act, "guardrail"]));
    expect(made.ruleIds).toHaveLength(STANDARD_GUARDRAILS.length + 1);
    expect(rules.map((rule) => rule.id).sort()).toEqual([...made.ruleIds].sort());
    for (const rule of rules) expect(rule).toMatchObject({ businessFunctionId: made.businessFunctionId, status: "active", reason: null });
    const guardrails = rules.filter((rule) => rule.source === "guardrail");
    expect(guardrails.map((rule) => [rule.text, rule.act, rule.setting]).sort()).toEqual(STANDARD_GUARDRAILS.map((guardrail) => [guardrail.text, guardrail.act, guardrail.setting ?? null]).sort());
    expect(rules.filter((rule) => rule.source === "entry").map((rule) => [rule.text, rule.act, rule.setting])).toEqual([["Hold every video for my approval before it goes out.", "send_out_deliverable", null]]);
  });

  it("writes prompt-only rules with no act, for an entry that sends out no deliverable", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "order-to-cash", { name: "", variables: {} }, { kind: "user", id: operatorId });
    const entry = (await ctx.services.rules.list(companyId, made.businessFunctionId)).filter((rule) => rule.source === "entry");
    expect(entry.map((rule) => [rule.text, rule.act])).toEqual(ORDER_TO_CASH.rules.map((rule) => [rule.text, null]));
  });

  /** Part 9, Task 9.6: an entry that sends a deliverable out with no rule on it holds each deliverable for the person. */
  it("writes the guardrails and a hold on each deliverable, for an entry that declares no rule", async () => {
    // The same entry with no rule. It keeps its key, because the skills it ships are found by the key.
    SOLUTIONS[WATCH_COMPETITORS.key] = Solution.parse({ ...WATCH_COMPETITORS, rules: [] });
    try {
      const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {} }, { kind: "user", id: operatorId });
      const rules = (await ctx.services.rules.list(companyId, made.businessFunctionId)).filter((rule) => rule.businessFunctionId !== null);
      expect(rules.map((rule) => rule.source)).toEqual([...STANDARD_GUARDRAILS.map(() => "guardrail"), "entry"]);
      expect(rules.at(-1)).toMatchObject({ text: DEFAULT_DELIVERABLE_HOLD, act: "send_out_deliverable", status: "active" });
      // The card waits for the person until the person changes or drops the rule.
      expect(await ctx.services.ruleHolds.check(companyId, made.businessFunctionId, null)).toBe("wait");
    } finally {
      SOLUTIONS[WATCH_COMPETITORS.key] = WATCH_COMPETITORS;
    }
  });

  /** A step gives the skill of its stage. The entry lists that skill for no role, so no agent holds it. */
  it("gives a stage the team's copy of the skill of its step, and gives that skill to no agent", async () => {
    const STEP_SKILL = "writing-down-a-suggestion";
    // The same entry with a skill on its first step. It keeps its key, because the skills it ships are found by the key.
    SOLUTIONS[WATCH_COMPETITORS.key] = Solution.parse({
      ...WATCH_COMPETITORS,
      steps: WATCH_COMPETITORS.steps.map((step, index) => (index === 0 ? { ...step, skill: STEP_SKILL } : step)),
      skills: [...WATCH_COMPETITORS.skills, { slug: STEP_SKILL, roles: [] }],
    });
    try {
      const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {} }, { kind: "user", id: operatorId });
      const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId)).orderBy(pipelineStages.position);
      const [skill] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, made.teamId), eq(skills.slug, STEP_SKILL)));
      expect(skill).toBeDefined();
      expect(stages.map((stage) => stage.skillId)).toEqual([skill!.id, ...WATCH_COMPETITORS.steps.slice(1).map(() => null)]);
      expect(await ctx.db.select().from(agentSkills).where(eq(agentSkills.skillId, skill!.id))).toEqual([]);
      // The lead reads it in a run of a task of that stage, and in no other run.
      const slugs = async (stageSkillId: string | null) => (await ctx.services.skills.forAgent(companyId, made.agentIds[0]!, { stageKey: stages[0]!.key, stageSkillId })).map((one) => one.slug);
      expect(await slugs(null)).not.toContain(STEP_SKILL);
      expect(await slugs(skill!.id)).toContain(STEP_SKILL);
    } finally {
      SOLUTIONS[WATCH_COMPETITORS.key] = WATCH_COMPETITORS;
    }
  });
});

/**
 * P6.1 task 1.2: the twelve solutions, each picked.
 *
 * The catalog screen shows fourteen cards and every one has to instantiate. So every entry is picked here and
 * the rows it left are counted. A figure in this table is what the solution declares, so a change to a
 * solution shows here as the figure that moved.
 *
 * Task 9.4: `agents` is what the install hires, the lead. `team` is what the plan suggests, and the lead hires it
 * after the person accepts the plan. `tasks` is the setup tasks, and the plan task of a function that starts at install.
 *
 * Task A6 of the tool permissions plan: each `rules` figure is one less, because no entry writes the delete
 * guardrail now. A tool that deletes asks first by its permission.
 */
const TWELVE: [key: string, left: { agents: number; team: number; routines: number; tasks: number; documents: number; skills: number; measures: number; rules: number; holds: number; stages: number; types: number }][] = [
  ["automate-seo-strategy", { agents: 1, team: 4, routines: 4, tasks: 2, documents: 7, skills: 19, measures: 4, rules: 13, holds: 1, stages: 6, types: 1 }],
  ["get-recommended-in-ai-tools", { agents: 1, team: 3, routines: 3, tasks: 2, documents: 5, skills: 14, measures: 2, rules: 12, holds: 1, stages: 5, types: 1 }],
  ["publish-long-form-content", { agents: 1, team: 3, routines: 3, tasks: 2, documents: 5, skills: 14, measures: 2, rules: 12, holds: 1, stages: 6, types: 1 }],
  ["distribute-content-on-social", { agents: 1, team: 2, routines: 2, tasks: 3, documents: 5, skills: 16, measures: 1, rules: 13, holds: 1, stages: 5, types: 1 }],
  ["turn-visitors-into-customers", { agents: 1, team: 3, routines: 3, tasks: 2, documents: 4, skills: 16, measures: 3, rules: 14, holds: 0, stages: 3, types: 1 }],
  ["book-qualified-meetings", { agents: 1, team: 2, routines: 5, tasks: 3, documents: 5, skills: 16, measures: 3, rules: 13, holds: 0, stages: 6, types: 1 }],
  ["run-social-media", { agents: 1, team: 5, routines: 2, tasks: 2, documents: 5, skills: 17, measures: 3, rules: 13, holds: 1, stages: 4, types: 1 }],
  ["write-and-send-the-newsletter", { agents: 1, team: 3, routines: 2, tasks: 1, documents: 4, skills: 15, measures: 4, rules: 13, holds: 1, stages: 4, types: 1 }],
  ["answer-support-tickets", { agents: 1, team: 4, routines: 4, tasks: 2, documents: 4, skills: 15, measures: 4, rules: 14, holds: 0, stages: 4, types: 1 }],
  ["keep-documentation-up-to-date", { agents: 1, team: 4, routines: 4, tasks: 1, documents: 5, skills: 15, measures: 3, rules: 12, holds: 1, stages: 4, types: 1 }],
  ["process-vendor-invoices", { agents: 1, team: 2, routines: 5, tasks: 4, documents: 5, skills: 15, measures: 4, rules: 14, holds: 0, stages: 6, types: 1 }],
  ["screen-and-schedule-job-applicants", { agents: 1, team: 3, routines: 5, tasks: 4, documents: 5, skills: 15, measures: 3, rules: 14, holds: 0, stages: 5, types: 1 }],
  ["onboard-new-employees", { agents: 1, team: 2, routines: 4, tasks: 3, documents: 4, skills: 15, measures: 3, rules: 13, holds: 0, stages: 5, types: 1 }],
  ["watch-competitors", { agents: 1, team: 3, routines: 4, tasks: 1, documents: 5, skills: 15, measures: 1, rules: 12, holds: 1, stages: 4, types: 1 }],
  ["look-for-investment-opportunities", { agents: 1, team: 3, routines: 4, tasks: 2, documents: 5, skills: 15, measures: 3, rules: 13, holds: 1, stages: 6, types: 2 }],
];

/**
 * The four numbers the catalog declares that this server has no count for.
 *
 * They follow the `amount-outstanding` pattern P4.3 set: the measure is declared, no count is added, and a
 * recount is refused with a sentence. Three are sums over a money field an agent copied. The fourth is a
 * figure a sending tool has to report, and no sending tool in the connector catalogue carries a method.
 */
const NO_COUNT_YET = ["amount-outstanding", "amount-approved-this-month", "amount-committed", "open-rate"];

/** The entries with a required tool. Each one waits on its connect task. */
const WAITS_ON_A_TOOL = ["write-and-send-the-newsletter", "answer-support-tickets", "keep-documentation-up-to-date", "process-vendor-invoices"];

describe("picking each of the twelve", () => {
  for (const [key, left] of TWELVE) {
    it(`leaves what ${key} declares`, async () => {
      const made = await ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {} }, { kind: "user", id: operatorId });
      expect(made.agentIds).toHaveLength(left.agents);
      expect(made.routineIds).toHaveLength(left.routines);
      expect(made.taskIds).toHaveLength(left.tasks);
      expect(made.documentIds).toHaveLength(left.documents);
      expect(made.skillIds).toHaveLength(left.skills);
      expect(made.measureIds).toHaveLength(left.measures);
      expect(made.kpiIds).toHaveLength(left.measures);
      expect(made.ruleIds).toHaveLength(left.rules);
      // The tasks it lists, and no other. UX fixes, Task 3: the install makes no standing task.
      // Plan 2026-11-24, Part C: the entry's routines, and Plan the schedule.
      expect(await counts()).toEqual({ teams: 1, functions: 1, agents: left.agents, routines: left.routines + 1, tasks: left.tasks });
      expect(suggestedTeamSize(findSolution(key)!)).toBe(left.team);

      const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId));
      expect(stages).toHaveLength(left.stages);

      const built = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
      expect(built.solutionKey).toBe(key);
      // No entry requires a field. An entry with a required tool waits on its connect task. Every other entry starts at install.
      expect(built.status).toBe(WAITS_ON_A_TOOL.includes(key) ? "setting_up" : "running");
      expect(built.deliverableTypes).toHaveLength(left.types);

      // Nothing has read a number yet, so every tile says so rather than reading nought.
      const readings = await ctx.services.kpis.readingsOf(companyId, made.businessFunctionId);
      expect(readings).toHaveLength(left.measures);
      for (const tile of readings) expect(tile.reading.value, `${key}/${tile.kpi.key}`).toBeNull();

      // Task 9.4: the person accepts the plan, and the lead hires the team the plan suggests.
      await open(made, key);
      expect((await counts()).agents, key).toBe(left.team);
      // Every stage and every routine has an owner now: a stage nobody owns is a column the board cannot fill.
      for (const stage of await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId))) expect(stage.ownerAgentId, `${key}/${stage.key}`).not.toBeNull();
      for (const routine of await ctx.db.select().from(routines).where(eq(routines.businessFunctionId, made.businessFunctionId))) expect(routine.agentId, `${key}/${routine.name}`).not.toBeNull();
      // No charter leaves a hole unfilled that the person was never asked about.
      for (const hire of await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))) {
        expect(hire.charter.length, `${key}/${hire.name}`).toBeGreaterThan(0);
        expect(hire.charter, `${key}/${hire.name}`).not.toContain("{{");
      }
    }, 60_000);
  }

  /**
   * Task 3.1: an agent is named by its role. The team name shows once, in the page header.
   *
   * Agent names are unique in an organization, so a second team numbers its hires after the first team's.
   */
  it("names each hire by its role, and numbers the hires of a second pick in the same team", async () => {
    const names = async () => (await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).map((hire) => hire.name).sort();
    await open(await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, { kind: "user", id: operatorId }), "watch-competitors");
    expect(await names()).toEqual(["Analyst", "Watcher", "Writer"]);
    await open(await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, { kind: "user", id: operatorId }), "watch-competitors");
    expect(await names()).toEqual(["Analyst", "Analyst 2", "Watcher", "Watcher 2", "Writer", "Writer 2"]);
  });

  it("numbers a hire whose role name an agent holds under an older slug", async () => {
    await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, { kind: "user", id: operatorId });
    // A renamed agent keeps the slug it was hired with, so its name and its slug no longer agree.
    await ctx.db.update(agents).set({ slug: "battlecards-analyst" }).where(and(eq(agents.companyId, companyId), eq(agents.name, "Analyst")));
    await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, { kind: "user", id: operatorId });
    const analysts = (await ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.title, "Analyst")))).map((hire) => hire.name).sort();
    expect(analysts).toEqual(["Analyst", "Analyst 2"]);
  });

  it("numbers the second instance of a role, and goes on counting when a second pick joins the same team", async () => {
    const writers = async () => (await ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.title, "Writer")))).map((hire) => hire.name).sort();
    await open(await ctx.services.solutions.instantiate(companyId, "run-social-media", { name: "", variables: {} }, { kind: "user", id: operatorId }), "run-social-media");
    expect(await writers()).toEqual(["Writer", "Writer 2"]);
    await open(await ctx.services.solutions.instantiate(companyId, "run-social-media", { name: "", variables: {} }, { kind: "user", id: operatorId }), "run-social-media");
    expect(await writers()).toEqual(["Writer", "Writer 2", "Writer 3", "Writer 4"]);
  });

  it("writes on each hire the role it was hired for", async () => {
    await open(await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "", variables: {} }, { kind: "user", id: operatorId }), "watch-competitors");
    const hires = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    expect(hires.find((hire) => hire.title === "Writer")?.solutionRoleKey).toBe("writer");
    expect(hires.find((hire) => hire.title === "Watcher")?.solutionRoleKey).toBe("watcher");
  });

  /**
   * Rule: a `count` number has a count behind it, or the recount refuses with a sentence.
   *
   * `COUNTS` in `facts.ts` is keyed by the measure key, and the key is the slug of the number's name. So this
   * is the check that a solution's REPORTS line and the server's own counts agree. A number read through a
   * connector or on a page is refused too, with a different sentence, because this server does not count it.
   */
  it("counts every count number it declares, and refuses the four it cannot count yet", async () => {
    const refused: string[] = [];
    for (const [key] of TWELVE) {
      const company = (await createCompany(ctx, { name: `Recount ${key}`, slug: `recount-${key}`.slice(0, 60) })).id;
      const made = await ctx.services.solutions.instantiate(company, key, { name: "", variables: {} }, { kind: "user", id: operatorId });
      for (const measure of await ctx.services.facts.listMeasures(company, made.businessFunctionId)) {
        if (measure.source !== "count") {
          await expect(ctx.services.facts.recount(company, measure.id)).rejects.toThrow(/so this server does not count it/);
          continue;
        }
        try {
          const fact = await ctx.services.facts.recount(company, measure.id);
          expect(fact.source, `${key}/${measure.key}`).toBe("count");
        } catch (err) {
          expect((err as Error).message, `${key}/${measure.key}`).toMatch(/This server has no count for/);
          refused.push(measure.key);
        }
      }
    }
    expect(refused.sort()).toEqual(["amount-approved-this-month", "amount-committed", "open-rate"]);
    // The fourth is order to cash's, written in P4.3. It is on the same list and refused the same way.
    expect(NO_COUNT_YET).toContain("amount-outstanding");
  }, 180_000);

  /**
   * A pick holds a deliverable when the entry's rule says so.
   *
   * An entry with a rule that holds its deliverable holds every one. An entry with no such rule holds nothing.
   */
  it("holds every deliverable an entry's rule holds, and nothing else", async () => {
    for (const [key, left] of TWELVE) {
      const company = (await createCompany(ctx, { name: `Holds ${key}`, slug: `holds-${key}`.slice(0, 60) })).id;
      const made = await ctx.services.solutions.instantiate(company, key, { name: "", variables: {} }, { kind: "user", id: operatorId });
      expect(await ctx.services.ruleHolds.check(company, made.businessFunctionId, null), key).toBe(left.holds === 1 ? "wait" : "allow");
    }
  }, 180_000);
});

/**
 * The team works from the moment it is built, and produces from the moment setup is settled.
 *
 * A person who picks a solution has given the product their time. Before this, the pick hired five agents,
 * wrote seven routines, and then nothing ran: the BEGINS lines were work items nobody was assigned, and the first
 * cron was the next morning. The product showed a new person an empty board for twelve hours.
 */
describe("the stages of each type", () => {
  const install = (key: string) => ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {} }, { kind: "user", id: operatorId });
  const typesOfFunction = (made: SolutionInstantiated) => ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId));

  it("gives the produced type the pipeline the steps build", async () => {
    const made = await install("automate-seo-strategy");
    const [article] = (await typesOfFunction(made)).filter((type) => type.key === "article");
    expect(article?.pipelineId).toBe(made.pipelineId);
    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, article!.pipelineId!));
    expect(stages).toHaveLength(6);
    // The function keeps pointing at the same pipeline.
    const [row] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(row?.pipelineId).toBe(made.pipelineId);
  });

  it("installs the support entry with testing off", async () => {
    const made = await install("answer-support-tickets");
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).traits.hasArms).toBe(false);
  });

  it("installs the SEO entry with testing on, and gives the Editor the skill that teaches it", async () => {
    const made = await install("automate-seo-strategy");
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).traits.hasArms).toBe(true);
    const types = await typesOfFunction(made);
    expect(types[0]?.fields.filter((field) => field.choice).map((field) => field.name)).toEqual(["page-kind"]);
    await open(made, "automate-seo-strategy");
    // Each team has its own copy of a skill, so the audit is read for the copies of this team only.
    const held = (await ctx.services.skills.audit(companyId)).filter((row) => made.skillIds.includes(row.skillId));
    const names = await ctx.db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
    const holders = (held.find((row) => row.slug === "testing-two-values-of-a-choice")?.agentIds ?? []).map((id) => names.find((row) => row.id === id)?.name).sort();
    expect(holders).toEqual(["Editor"]);
  });

  it("gives the tracked type the pipeline when the entry produces nothing", async () => {
    const made = await install("answer-support-tickets");
    const types = await typesOfFunction(made);
    expect(types.map((type) => [type.key, type.pipelineId])).toEqual([["ticket", made.pipelineId]]);
  });

  /** A type declared after the install gets its own two stages, Open and Done. `business-functions.test.ts` reads them. */
  it("gives a type declared after the install its own pipeline", async () => {
    const made = await install("automate-seo-strategy");
    await ctx.services.businessFunctions.addDeliverableType(companyId, made.businessFunctionId, { key: "brief", label: "Brief", fields: [], completedBy: null, deliverableMedia: null, maxBytes: null, needsDocument: null, isDeliverable: false, resultAfterHours: null }, { kind: "user", id: operatorId });
    const [brief] = (await typesOfFunction(made)).filter((type) => type.key === "brief");
    expect(brief?.pipelineId).not.toBeNull();
    expect(brief?.pipelineId).not.toBe(made.pipelineId);
  });
});

describe("the team starts working", () => {
  let made: SolutionInstantiated;
  beforeEach(async () => {
    made = await pick();
  });

  /** Task 9.4: the work starts when the person accepts the plan. The install gives no agent a task. */
  it("gives no agent a task at install", async () => {
    expect(RUN_A_YOUTUBE_CHANNEL.startingWork.begins).toEqual([]);
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent")));
    expect(rows).toEqual([]);
  });

  /** P24: nobody set a priority on these tasks, so they carry none. Priority 1 is urgent. */
  it("gives each of those tasks no priority", async () => {
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.priority, row.title).toBe(0);
  });

  /** B16: the person never wrote these lines. The catalog entry wrote them, so the product signs them. */
  it("signs each of those tasks with the system, and names the entry on the task", async () => {
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.createdByKind, row.title).toBe("system");
    const begun = rows.find((row) => row.title === "Connect video hosting")!;
    const detail = await ctx.services.tasks.getByIdentifier(companyId, begun.identifier);
    expect(detail.createdBy?.kind).toBe("system");
    expect(detail.fromSolution).toEqual({ key: RUN_A_YOUTUBE_CHANNEL.key, name: RUN_A_YOUTUBE_CHANNEL.identity.name });
    expect(detail.origin).toEqual({ kind: "entry", solution: { key: RUN_A_YOUTUBE_CHANNEL.key, name: RUN_A_YOUTUBE_CHANNEL.identity.name }, via: [] });
  });

  it("makes no case", async () => {
    expect(made).not.toHaveProperty("caseIds");
  });

  it("gives the function an answers document", async () => {
    const docs = await ctx.services.documents.list(companyId, "pipeline", made.pipelineId);
    const answers = docs.find((doc) => doc.key === "answers");
    expect(answers).toBeDefined();
    expect(answers?.title).toBe("What the person told the team");
  });

  it("writes each answer into the answers document, under the question it answers, and closes its task", () => withEntry(SEO_SITE_REQUIRED, async () => {
    // A start without the required site asks for it with a setup task.
    const seo = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {} }, { kind: "user", id: operatorId });
    const owed = await setupRequestsOf(ctx, companyId, seo.businessFunctionId);
    const question = owed.find(({ task }) => task.title === "Which site do we optimize?")!;
    await answerSetupRequest(ctx, companyId, question.request, "https://example.com");
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, question.task.id));
    expect(task).toMatchObject({ status: "done", resolution: "https://example.com" });
    const docs = await ctx.services.documents.list(companyId, "pipeline", seo.pipelineId);
    const detail = await ctx.services.documents.get(companyId, docs.find((doc) => doc.key === "answers")!.id);
    expect(detail.currentRevision.body).toContain("## Which site do we optimize?\nhttps://example.com");
  }));

  /** A function still setting up has answered nothing, so nothing is pulled forward. */
  it("leaves the schedules alone while the function is still setting up", async () => {
    // The Google sign-in is required, so the function still owes the person that.
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("setting_up");
    for (const trigger of await ctx.db.select().from(routineTriggers)) expect(trigger.nextDueAt?.getTime()).toBeGreaterThan(Date.now());
  });
});

/**
 * Answering the last question makes today's routines due now, not tomorrow.
 *
 * Every daily routine fired once since this time yesterday, on its own clock. So the test sets the clock and does
 * not read the wall clock. The person who installs is in Chicago, so the routines run on Chicago time. 2026-11-01
 * is the day Chicago falls back, and its day has 25 hours. A 24-hour look-back missed a morning routine that day.
 */
describe("a function that starts catches up on today's routines", () => {
  const CHICAGO = "America/Chicago";
  const at = (year: number, month: number, day: number, hour: number, minute: number) => instantOf({ year, month, day, hour, minute }, CHICAGO);
  beforeEach(async () => {
    await ctx.db.update(users).set({ timezone: CHICAGO }).where(eq(users.id, operatorId));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["00:30 on the day the clocks go back", at(2026, 11, 1, 0, 30)],
    ["06:00 on the day the clocks go back", at(2026, 11, 1, 6, 0)],
    ["08:11 on the day the clocks go back", at(2026, 11, 1, 8, 11)],
    ["12:00 on the day the clocks go back", at(2026, 11, 1, 12, 0)],
    ["23:30 on the day the clocks go back", at(2026, 11, 1, 23, 30)],
    ["06:00 on an ordinary day", at(2026, 11, 10, 6, 0)],
    ["23:30 on an ordinary day", at(2026, 11, 10, 23, 30)],
    ["12:00 on the day the clocks go forward", at(2026, 3, 8, 12, 0)],
  ])("makes the daily routines due at once when the last setup work item is answered, at %s in Chicago", async (_when, clock) => {
    // Only `Date`. The database driver and the test runner keep their real timers.
    vi.useFakeTimers({ toFake: ["Date"], now: clock });
    const made = await pick();
    const before = await ctx.db.select().from(routineTriggers);
    for (const trigger of before) expect(trigger.nextDueAt?.getTime()).toBeGreaterThan(clock.getTime());

    await settleSetup(ctx, companyId, made.businessFunctionId);
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");

    const after = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt, name: routines.name }).from(routineTriggers).innerJoin(routines, eq(routines.id, routineTriggers.routineId));
    const due = new Set(after.filter((row) => row.nextDueAt !== null && row.nextDueAt.getTime() <= clock.getTime()).map((row) => row.name));
    // The four daily ones. A routine that runs on some days only is in or out depending on the date, so this
    // says nothing about those.
    for (const name of ["Comment replies", "Daily report", "Studio reading"]) expect(due.has(name), name).toBe(true);
    // Every routine the function owns, and nothing else: the catch-up never touches another function's work.
    // Plan 2026-11-24, Part C: the function also owns Plan the schedule.
    expect(after).toHaveLength(RUN_A_YOUTUBE_CHANNEL.routines.length + 1);
  });
});

/**
 * Work that reads the answers waits for them.
 *
 * Run three: the Writer started at 22:22:55 and the second answer arrived at 22:23:28. So no card said where
 * we lose. A BEGINS line marked `afterSetup` is held in the backlog, and the last answer moves it to todo.
 */
describe("work that reads the answers", () => {
  const SETUP_DONE = 'Setup is done. Every answer is in "What the person told the team".';
  const actor = () => ({ kind: "user" as const, id: operatorId });
  const MISSION_TASK = "Write the plan";
  /** The BEGINS tasks: held by an agent, and not the lead's plan task. */
  const beginTasks = async (made: SolutionInstantiated) => {
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, made.businessFunctionId), eq(tasks.assigneeKind, "agent")));
    return rows.filter((row) => row.title !== MISSION_TASK);
  };
  const wakesOf = (taskId: string) => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
  const settle = async () => {
    const fns = await ctx.db.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.companyId, companyId));
    for (const fn of fns) await settleSetup(ctx, companyId, fn.id);
  };

  /** The weekly review ends with a decision on each routine. No other routine is told to change routines. */
  it("ends the weekly review, and only the weekly review, with the decision on each routine", async () => {
    await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    const installed = await ctx.db.select({ name: routines.name, instructions: routines.instructions }).from(routines).where(eq(routines.companyId, companyId));
    for (const routine of installed) expect(routine.instructions.endsWith(ROUTINE_DECISION), routine.name).toBe(routine.name === "Weekly review");
  });

  /** Part E: a task written for the next stage waits for that stage. The end of setup does not start it. */
  it("the end of setup leaves a waiting task in backlog", () => withEntry(WATCH_SITE_REQUIRED, async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("setting_up");
    const [agent] = await ctx.db.select({ id: agents.id }).from(agents).where(eq(agents.companyId, companyId)).limit(1);
    const written = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Draft the card", description: "1. Read the fact sheet.", status: "backlog", priority: 0, assignee: { kind: "agent", id: agent!.id }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: made.businessFunctionId }, actor(), { silentAssign: true, waitsForStage: true }),
    );
    await settle();
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");
    const [row] = await ctx.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, written.id));
    expect(row?.status).toBe("backlog");
    expect(await wakesOf(written.id)).toEqual([]);
    expect((await listCommentsForTask(ctx.db, companyId, written.id)).filter((comment) => comment.body === SETUP_DONE)).toHaveLength(0);
  }));

  /** Task 9.4: the answers start the plan, and nothing else. The lead files the first tasks after the person accepts it. */
  it("files no first task for a role of watch-competitors, before setup or after it", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    expect(await beginTasks(made)).toEqual([]);
    await settle();
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");
    expect(await beginTasks(made)).toEqual([]);
    // The setup tasks are closed, so nothing open needs a "setup is done" comment.
    const open = await ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, made.businessFunctionId), eq(tasks.status, "todo")));
    expect(open.map((task) => task.title)).toEqual([MISSION_TASK]);
    for (const task of open) expect((await listCommentsForTask(ctx.db, companyId, task.id)).filter((comment) => comment.body === SETUP_DONE)).toHaveLength(0);
  });

  /**
   * Task 2.5: the answers write the mission and the rules.
   *
   * The lead reads what the person said and writes the mission's first version. It proposes the rules the person
   * stated. The last answer gives it that task, once.
   */
  const missionTasks = async (made: SolutionInstantiated) => {
    const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.id, made.teamId));
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, MISSION_TASK)));
    return { leadAgentId: team?.leadAgentId ?? null, rows };
  };

  it("gives the lead one task to write the plan when the last answer is saved", () => withEntry(WATCH_SITE_REQUIRED, async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    expect((await missionTasks(made)).rows).toHaveLength(0);

    await settle();
    const { leadAgentId, rows } = await missionTasks(made);
    expect(leadAgentId).not.toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ assigneeKind: "agent", assigneeId: leadAgentId, status: "todo" });
    expect(rows[0]?.description).toContain('"What the person told the team"');
    expect(rows[0]?.description).toContain("write_plan");
    expect(rows[0]?.description).toContain("request_plan_approval");
    expect(rows[0]?.description).toMatch(/reason/i);
    expect(rows[0]?.description).toContain(made.businessFunctionId);
    expect(await wakesOf(rows[0]!.id)).toHaveLength(1);

    // A second start finds the function running, so the lead gets no second task.
    expect(await ctx.db.transaction((tx) => ctx.services.setup.startFunctionIfNothingOwed(tx, companyId, made.businessFunctionId))).toBe(false);
    expect((await missionTasks(made)).rows).toHaveLength(1);
  }));

  /** Two last answers at the same time start the function once. The lock on the function row orders them. */
  it("starts the function once when the last two answers arrive together", () => withEntry(WATCH_WITH_JOB, async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    // Part 1: watch-competitors blocks on the site alone. So the job blocks here too, and the two answers
    // are both last.
    await ctx.db.update(taskInteractions).set({ payload: sql`${taskInteractions.payload} - 'optional'` }).where(eq(taskInteractions.companyId, companyId));
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    expect(owed.length).toBeGreaterThanOrEqual(2);
    for (const { request } of owed) expect(request.payload.optional).toBeUndefined();
    for (const { request } of owed.slice(0, -2)) await answerSetupRequest(ctx, companyId, request);
    // The answers document takes the company lock, which hides the race. Without it only the function lock holds.
    await ctx.db.delete(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, made.pipelineId), eq(documents.key, "answers")));
    await Promise.all(owed.slice(-2).map(({ request }) => answerSetupRequest(ctx, companyId, request)));
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");
    expect((await missionTasks(made)).rows).toHaveLength(1);
  }));

  /**
   * Part 1: a blocking answer and an optional answer at the same time. The optional one takes no lock on the
   * function, so the two cannot deadlock on the function row and the company row.
   */
  it("starts the function once when a blocking and an optional answer arrive together", () => withEntry(WATCH_WITH_JOB, async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    // The required site the start left empty, and the optional job.
    expect(owed.map(({ request }) => request.payload.optional === true).sort()).toEqual([false, true]);
    // The answers document takes the company lock, which hides the race.
    await ctx.db.delete(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, made.pipelineId), eq(documents.key, "answers")));
    await Promise.all(owed.map(({ request }) => answerSetupRequest(ctx, companyId, request)));
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");
    expect((await missionTasks(made)).rows).toHaveLength(1);
  }));

  /** M7: a team with no lead has nobody to write the plan. Setup still finishes, and a warning names the function. */
  it("gives no plan task to a function with no lead, and throws nothing", () => withEntry(WATCH_SITE_REQUIRED, async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    // Functional teams, Task 9: the function's lead writes the plan. With no lead of its own, the team's lead does.
    await ctx.db.update(businessFunctions).set({ leadAgentId: null }).where(eq(businessFunctions.id, made.businessFunctionId));
    await ctx.db.update(teams).set({ leadAgentId: null }).where(eq(teams.id, made.teamId));
    const warn = vi.spyOn(silentLog, "warn");
    try {
      await settle();
      expect((await missionTasks(made)).rows).toHaveLength(0);
      expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("no plan task"), expect.objectContaining({ businessFunctionId: made.businessFunctionId, leadAgentId: null }));
    } finally {
      warn.mockRestore();
    }
  }));

  /** Nothing owed at the pick means no answer ever arrives. So the lead gets the plan task at once. */
  it("gives the lead the plan task at once when the function asks the person nothing", async () => {
    // The same entry with nothing to ask, and no north star. It keeps its key, because the skills it ships are found by the key.
    SOLUTIONS[WATCH_COMPETITORS.key] = Solution.parse({ ...WATCH_COMPETITORS, northStar: null, goals: [], startingWork: { ...WATCH_COMPETITORS.startingWork, asks: [], connections: [] } });
    try {
      const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {} }, actor());
      expect(await beginTasks(made)).toEqual([]);
      // No answer will come, so the lead writes the plan at once.
      const { leadAgentId, rows } = await missionTasks(made);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ assigneeId: leadAgentId, status: "todo" });
    } finally {
      SOLUTIONS[WATCH_COMPETITORS.key] = WATCH_COMPETITORS;
    }
  });
});

/** PRD 4.1: an entry names the measures a north star can read, and each goal names its north star. The install sets it and asks nobody. */
describe("the north star an install sets", () => {
  const actor = () => ({ kind: "user" as const, id: operatorId });
  const install = (input: Partial<SolutionInstantiate> = {}) => ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, ...input }, actor());
  const measures = { measures: [{ key: "battlecards-published", definition: "Each card that went out to the sellers" }] };
  const withNorthStar = Solution.parse({
    ...WATCH_COMPETITORS,
    northStar: measures,
    goals: WATCH_COMPETITORS.goals.map((goal, index) => ({ ...goal, northStar: { statement: `Sellers win more deals, goal ${index + 1}.`, measureKey: "battlecards-published", doneValue: index === 0 ? 40 : null } })),
  });

  it("declares the entry's measures, sets the north star of the chosen goal, and asks nobody for it", () => withEntry(withNorthStar, async () => {
    const made = await install({ goal: withNorthStar.goals[1]!.key, answers: { "which-site": "https://example.com" } });
    const declared = await ctx.services.facts.listMeasures(companyId, made.businessFunctionId);
    expect(declared.map((measure) => measure.key)).toContain("battlecards-published");
    expect(await ctx.services.northStars.get(companyId, made.businessFunctionId)).toMatchObject({ statement: "Sellers win more deals, goal 2.", measureKey: "battlecards-published", doneValue: null });
    expect(await setupRequestsOf(ctx, companyId, made.businessFunctionId)).toEqual([]);
  }));

  /** PRD 4.15.1: the north star the install set reaches the team's memory, as a change of it does. */
  it("retains the north star in the team's memory after the commit", () => withEntry(withNorthStar, async () => {
    const made = await install({ answers: { "which-site": "https://example.com" } });
    const star = await ctx.services.northStars.get(companyId, made.businessFunctionId);
    const retained = ctx.hindsight.retained(`hos-${made.organizationSlug}-${made.teamSlug}`).filter((item) => item.documentId === `north-star:${star!.id}`);
    expect(retained).toHaveLength(1);
  }));

  it("sets no north star when the entry names none", async () => {
    const made = await install();
    expect(await ctx.services.northStars.get(companyId, made.businessFunctionId)).toBeNull();
  });

  it("refuses an entry whose north star names a measure it does not report", () => {
    expect(Solution.safeParse({ ...WATCH_COMPETITORS, northStar: { measures: [{ key: "views", definition: "Each view" }] } }).success).toBe(false);
  });
});

/**
 * Part 1, Task 4: only what is required holds a function in setup.
 *
 * A recommended slot still makes a connect task, and a job that does not block still makes a task. Their
 * requests are optional. The start check reads only the requests that are not optional.
 */
describe("only what is required holds a function in setup", () => {
  const actor = () => ({ kind: "user" as const, id: operatorId });
  const PLAN = "Write the plan";
  const install = (key: string) => ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {} }, actor());
  const statusOf = async (made: SolutionInstantiated) => (await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status;
  const planTasks = async (made: SolutionInstantiated) => (await ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, made.businessFunctionId), eq(tasks.title, PLAN))));
  it("asks the SEO entry's site, left empty, as a blocking task, and Search Console as an optional connect task", () => withEntry(SEO_SITE_REQUIRED, async () => {
    const made = await install("automate-seo-strategy");
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    expect(owed.map(({ task }) => task.title).sort()).toEqual(["Connect search performance", "Which site do we optimize?"]);
    const site = owed.find(({ task }) => task.title === "Which site do we optimize?")!;
    expect(site.request.payload).toMatchObject({ setup: true });
    expect(site.request.payload.optional).toBeUndefined();
    const connect = owed.find(({ task }) => task.setupSlotKey === "search-console")!;
    expect(connect.request.payload).toMatchObject({ setup: true, optional: true });
  }));

  /** Run on 2026-11-03: the lead's first look said "the permission is not granted" for WebFetch and WebSearch. */
  it("hires the SEO lead with web access, so its first look can read the site", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, harness: { kind: "claude_local", model: null } }, actor());
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.teamId, made.teamId));
    expect(lead?.harness?.config).toMatchObject({ webAccess: true });
  });

  it("makes no task for a suggested slot", async () => {
    const made = await install("automate-seo-strategy");
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.businessFunctionId, made.businessFunctionId));
    expect(rows.map((row) => row.setupSlotKey).filter((key) => key !== null)).toEqual(["search-console"]);
  });

  it("starts the SEO function on the site, and gives the lead the plan", () => withEntry(SEO_SITE_REQUIRED, async () => {
    const made = await install("automate-seo-strategy");
    expect(await statusOf(made)).toBe("setting_up");
    const site = (await setupRequestsOf(ctx, companyId, made.businessFunctionId)).find(({ task }) => task.title === "Which site do we optimize?")!;
    await answerSetupRequest(ctx, companyId, site.request, "https://example.com");
    expect(await statusOf(made)).toBe("running");
    expect(await planTasks(made)).toHaveLength(1);
    // Search Console is still asked for. It holds nothing.
    expect((await setupRequestsOf(ctx, companyId, made.businessFunctionId)).map(({ task }) => task.setupSlotKey)).toEqual(["search-console"]);
  }));

  it("does not hold the start on a job that does not block", () => withEntry(WATCH_WITH_JOB, async () => {
    const made = await install("watch-competitors");
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    const job = owed.find(({ task }) => task.title === "Sign in to the sellers' portal")!;
    expect(job.request.payload).toMatchObject({ setup: true, optional: true });
    const site = owed.find(({ task }) => task.title === "Which site is ours?")!;
    await answerSetupRequest(ctx, companyId, site.request, "https://example.com");
    expect(await statusOf(made)).toBe("running");
  }));

  it("starts a function at install when nothing blocks, and catches up its routines", async () => {
    // The same entry with only the ask that does not block, and no north star. It keeps its key, because its skills are found by the key.
    SOLUTIONS[WATCH_COMPETITORS.key] = Solution.parse({ ...WATCH_COMPETITORS, northStar: null, startingWork: { ...WATCH_COMPETITORS.startingWork, asks: WATCH_COMPETITORS.startingWork.asks.filter((ask) => !ask.required) } });
    // Monday 2026-11-02 at 12:00 in Chicago. The Monday 06:00 and 09:00 routines fired since this time yesterday.
    // The person who installs is in Chicago, so the routines run on Chicago time.
    await ctx.db.update(users).set({ timezone: "America/Chicago" }).where(eq(users.id, operatorId));
    const clock = instantOf({ year: 2026, month: 11, day: 2, hour: 12, minute: 0 }, "America/Chicago");
    vi.useFakeTimers({ toFake: ["Date"], now: clock });
    try {
      const made = await install(WATCH_COMPETITORS.key);
      expect(await statusOf(made)).toBe("running");
      expect(await planTasks(made)).toHaveLength(1);
      // The question that does not block is a field of the Start form, so it is no task.
      expect(await setupRequestsOf(ctx, companyId, made.businessFunctionId)).toHaveLength(0);
      const after = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt, name: routines.name }).from(routineTriggers).innerJoin(routines, eq(routines.id, routineTriggers.routineId)).where(eq(routines.businessFunctionId, made.businessFunctionId));
      const due = after.filter((row) => row.nextDueAt !== null && row.nextDueAt.getTime() <= clock.getTime());
      expect(due.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
      SOLUTIONS[WATCH_COMPETITORS.key] = WATCH_COMPETITORS;
    }
  });

  it("closes an optional task answered later and writes the answer, and starts nothing", () => withEntry(SEO_SITE_REQUIRED, async () => {
    const made = await install("automate-seo-strategy");
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    await answerSetupRequest(ctx, companyId, owed.find(({ task }) => task.title === "Which site do we optimize?")!.request, "https://example.com");
    const connect = owed.find(({ task }) => task.setupSlotKey === "search-console")!;
    await answerSetupRequest(ctx, companyId, connect.request, "Connected Google Search Console.");
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, connect.task.id));
    expect(task).toMatchObject({ status: "done", resolution: "Connected Google Search Console." });
    const docs = await ctx.services.documents.list(companyId, "pipeline", made.pipelineId);
    const answers = await ctx.services.documents.get(companyId, docs.find((doc) => doc.key === "answers")!.id);
    expect(answers.currentRevision.body).toContain("Connected Google Search Console.");
    expect(await planTasks(made)).toHaveLength(1);
  }));
});

/**
 * Functional teams, Task 8: an install puts its function in a team.
 *
 * With no choice, the entry joins the team that has its category's name, or makes it. A function that joins a team
 * gets its own lead, who reports to the team's lead.
 */
describe("the team a pick goes into", () => {
  const install = (key: string, input: Partial<SolutionInstantiate> = {}) =>
    ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {}, ...input }, { kind: "user", id: operatorId });
  const teamOf = async (id: string) => (await ctx.db.select().from(teams).where(eq(teams.id, id)))[0]!;
  const fnOf = async (id: string) => (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, id)))[0]!;

  it("makes Marketing team for the first marketing entry, under its own slug", async () => {
    const made = await install("automate-seo-strategy");
    const team = await teamOf(made.teamId);
    expect(team.name).toBe("Marketing team");
    expect(team.slug).toBe("marketing-team");
    expect(made.teamSlug).toBe("marketing-team");
    expect(team.leadAgentId).not.toBeNull();
    expect((await fnOf(made.businessFunctionId)).leadAgentId).toBe(team.leadAgentId);
  });

  it("adds a second marketing entry to Marketing team, under a lead that reports to the team's lead", async () => {
    const first = await install("automate-seo-strategy");
    const before = await teamOf(first.teamId);
    const membersBefore = await ctx.db.select({ id: agents.id }).from(agents).where(eq(agents.teamId, first.teamId));
    const second = await install("get-recommended-in-ai-tools");
    expect(second.teamId).toBe(first.teamId);
    expect(second.teamSlug).toBe("marketing-team");
    const team = await teamOf(first.teamId);
    expect(team.leadAgentId).toBe(before.leadAgentId);
    const fn = await fnOf(second.businessFunctionId);
    expect(fn.leadAgentId).not.toBe(before.leadAgentId);
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.id, fn.leadAgentId!));
    expect(lead!.reportsToAgentId).toBe(before.leadAgentId);
    expect(lead!.businessFunctionId).toBe(fn.id);
    const membersAfter = await ctx.db.select({ id: agents.id }).from(agents).where(eq(agents.teamId, first.teamId));
    expect(membersAfter.map((row) => row.id)).toEqual(expect.arrayContaining(membersBefore.map((row) => row.id)));
  });

  it("makes a new team with the name the person gave", async () => {
    const made = await install("automate-seo-strategy", { team: { kind: "new", name: "Growth" } });
    expect((await teamOf(made.teamId)).name).toBe("Growth");
    expect(made.teamSlug).toBe("growth");
  });

  it("numbers the name and the slug of a second new team with a name that is taken", async () => {
    await install("automate-seo-strategy", { team: { kind: "new", name: "Growth" } });
    const second = await install("get-recommended-in-ai-tools", { team: { kind: "new", name: "Growth" } });
    expect((await teamOf(second.teamId)).name).toBe("Growth 2");
    expect(second.teamSlug).toBe("growth-2");
  });

  it("puts the function in the existing team the person picked", async () => {
    const sales = await install("book-qualified-meetings");
    const made = await install("automate-seo-strategy", { team: { kind: "existing", teamId: sales.teamId } });
    expect(made.teamId).toBe(sales.teamId);
  });

  it("makes the entry's lead the lead of an existing team that has no lead, and keeps its members", async () => {
    const sales = await install("book-qualified-meetings");
    const membersBefore = await ctx.db.select({ id: agents.id }).from(agents).where(eq(agents.teamId, sales.teamId));
    await ctx.db.update(teams).set({ leadAgentId: null }).where(eq(teams.id, sales.teamId));
    const made = await install("automate-seo-strategy", { team: { kind: "existing", teamId: sales.teamId } });
    const fn = await fnOf(made.businessFunctionId);
    expect((await teamOf(sales.teamId)).leadAgentId).toBe(fn.leadAgentId);
    const membersAfter = await ctx.db.select({ id: agents.id }).from(agents).where(eq(agents.teamId, sales.teamId));
    expect(membersAfter.map((row) => row.id)).toEqual(expect.arrayContaining([...membersBefore.map((row) => row.id), fn.leadAgentId]));
  });

  it("refuses a team of another organization, and writes nothing", async () => {
    const other = (await createCompany(ctx, { name: "Northwind", slug: "northwind" })).id;
    const theirs = await ctx.services.solutions.instantiate(other, "automate-seo-strategy", { name: "", variables: {} }, { kind: "user", id: operatorId });
    const before = await counts();
    await expect(install("automate-seo-strategy", { team: { kind: "existing", teamId: theirs.teamId } })).rejects.toMatchObject({ details: { field: "team" } });
    expect(await counts()).toEqual(before);
  });

  it("makes a new team for each Build your own", async () => {
    const first = await install("start-from-nothing");
    const second = await install("start-from-nothing");
    expect(second.teamId).not.toBe(first.teamId);
    expect(await teamOf(second.teamId)).toMatchObject({ name: "New team 2", slug: "new-team-2" });
  });

  it("gives every agent the install hires the function's id", async () => {
    const made = await install("automate-seo-strategy");
    const rows = await ctx.db.select({ fn: agents.businessFunctionId }).from(agents).where(inArray(agents.id, made.agentIds));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows).toHaveLength(made.agentIds.length);
    expect(rows.every((row) => row.fn === made.businessFunctionId)).toBe(true);
  });
});

/**
 * The page of an answered setup question says what the answer did. On 2026-11-07 the owner answered the site
 * question of Watch competitors. The answer started the plan task, and the page said nothing about it.
 */
describe("what a setup answer did", () => {
  // These read the required site the start left empty, and a job that does not block.
  beforeEach(() => {
    SOLUTIONS[WATCH_COMPETITORS.key] = WATCH_WITH_JOB;
  });
  afterEach(() => {
    SOLUTIONS[WATCH_COMPETITORS.key] = WATCH_COMPETITORS;
  });
  const install = () => ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "", variables: {} }, { kind: "user", id: operatorId });
  const SITE = "Which site is ours?";
  const MAY_WE_SAY = "Sign in to the sellers' portal";

  it("names the plan task the last blocking answer started, its agent, and the question that still waits", async () => {
    const made = await install();
    const site = (await setupRequestsOf(ctx, companyId, made.businessFunctionId)).find(({ task }) => task.title === SITE)!;
    await answerSetupRequest(ctx, companyId, site.request, "https://example.com");
    const outcome = await ctx.services.interactions.outcome(companyId, site.task.id);
    expect(outcome.interactionId).toBe(site.request.id);
    expect(outcome.started).toMatchObject({ title: "Write the plan", status: "todo", waitsOn: null });
    expect(outcome.started?.agent?.name).toBeTruthy();
    expect(outcome.startsWhen).toBeNull();
    expect(outcome.waiting.map((wait) => [wait.title, wait.kind])).toEqual([[MAY_WE_SAY, "question"]]);
  });

  it("finds the plan task of an answer written before the answer named it, by the one transaction", async () => {
    const made = await install();
    const site = (await setupRequestsOf(ctx, companyId, made.businessFunctionId)).find(({ task }) => task.title === SITE)!;
    await answerSetupRequest(ctx, companyId, site.request, "https://example.com");
    await ctx.db.execute(sql`update hindsight_os.task_activity set data = data - 'startedTaskId' where task_id = ${site.task.id} and kind = 'question_answered'`);
    expect((await ctx.services.interactions.outcome(companyId, site.task.id)).started?.title).toBe("Write the plan");
  });

  it("names the question the team waits for when the answer starts nothing", async () => {
    // The job blocks in this copy of the entry. It keeps its key, because its skills are found by the key.
    SOLUTIONS[WATCH_COMPETITORS.key] = Solution.parse({ ...WATCH_WITH_JOB, startingWork: { ...WATCH_WITH_JOB.startingWork, jobs: WATCH_WITH_JOB.startingWork.jobs.map((job) => ({ ...job, blocks: true })) } });
    try {
      const made = await install();
      const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
      const mayWeSay = owed.find(({ task }) => task.title === MAY_WE_SAY)!;
      await answerSetupRequest(ctx, companyId, mayWeSay.request, "Only what is public.");
      const outcome = await ctx.services.interactions.outcome(companyId, mayWeSay.task.id);
      expect(outcome.started).toBeNull();
      expect(outcome.startsWhen).toMatchObject({ title: SITE, kind: "question" });
      expect(outcome.waiting).toEqual([]);
    } finally {
      SOLUTIONS[WATCH_COMPETITORS.key] = WATCH_COMPETITORS;
    }
  });

  it("says nothing for a task with no answered setup request", async () => {
    const made = await install();
    const site = (await setupRequestsOf(ctx, companyId, made.businessFunctionId)).find(({ task }) => task.title === SITE)!;
    expect(await ctx.services.interactions.outcome(companyId, site.task.id)).toEqual({ interactionId: null, started: null, startsWhen: null, waiting: [] });
  });
});

/**
 * Media parity, Task B2. On 2026-11-18 the YouTube Editor had no shell, so it could not render, and it asked the
 * person how to render. The install grants code access to each role that declares it, and each hire of that role gets it.
 */
describe("code access a catalog role declares", () => {
  const user = () => ({ kind: "user" as const, id: operatorId });
  const installOnClaude = () => ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: { team_name: "Media Network" }, harness: { kind: "claude_local", model: null } }, user());
  const configOf = async (name: string) => {
    const [row] = await ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.name, name)));
    return (row?.harness?.config ?? {}) as Record<string, unknown>;
  };
  const grantOf = async (made: SolutionInstantiated) => (await ctx.db.select({ roles: businessFunctions.codeAccessRoles }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId)))[0]?.roles;

  it("install grants the declared roles", async () => {
    const made = await installOnClaude();
    expect(await grantOf(made)).toEqual(["editor", "reviewer"]);
    // The Producer declares no code access, so the install gives it none.
    expect((await configOf("Producer")).codeAccess).toBeUndefined();
  });

  it("gives each hire of a granted role code access, and no other hire", async () => {
    await open(await installOnClaude());
    expect(await configOf("Editor")).toMatchObject({ codeAccess: true });
    expect(await configOf("Reviewer")).toMatchObject({ codeAccess: true });
    for (const name of ["Producer", "Researcher", "Publisher"]) expect((await configOf(name)).codeAccess).toBeUndefined();
  });

  it("gives the hire the harness of its role", async () => {
    const youtube = findSolution("run-a-youtube-channel")!;
    const entry = Solution.parse({
      ...youtube,
      roles: youtube.roles.map((role) => (role.key === "editor" ? { ...role, subAgents: { model: "sonnet" }, compactWindow: 400_000, limits: { maxTurns: 300, timeoutSec: 3600 }, env: [{ name: "RENDER_PRESET", value: "short" }, { name: "GEMINI_API_KEY", fromConnection: "gemini" }], mcp: [{ connection: "media-tools" }] } : role)),
    });
    await withEntry(entry, async () => {
      await open(await installOnClaude());
      expect(await configOf("Editor")).toMatchObject({
        codeAccess: true,
        subAgents: { model: "sonnet" },
        compactWindow: 400_000,
        limits: { maxTurns: 300, timeoutSec: 3600 },
        toolsDenied: expect.arrayContaining(["NotebookEdit"]),
        env: [{ name: "RENDER_PRESET", value: "short" }, { name: "GEMINI_API_KEY", fromConnection: "gemini" }],
        mcp: [{ connection: "media-tools" }],
      });
    });
  });

  it("gives no code access to a hire of a role with no grant, though the lead has code access", async () => {
    const made = await installOnClaude();
    const [fn] = await ctx.db.select({ leadAgentId: businessFunctions.leadAgentId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.id, fn!.leadAgentId!));
    await ctx.db.update(agents).set({ harness: { kind: lead!.harness!.kind, config: { ...lead!.harness!.config, codeAccess: true } } }).where(eq(agents.id, lead!.id));
    // A function made before the grant has none, so even the Editor gets no code access.
    await ctx.db.update(businessFunctions).set({ codeAccessRoles: null }).where(eq(businessFunctions.id, made.businessFunctionId));
    await open(made);
    for (const name of ["Editor", "Researcher", "Reviewer", "Publisher"]) expect((await configOf(name)).codeAccess).toBeUndefined();
  });

  it("gives no code access on a harness that cannot change code", async () => {
    await open(await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: { team_name: "Media Network" }, harness: { kind: "fake", model: null } }, user()));
    expect((await configOf("Editor")).codeAccess).toBeUndefined();
  });
});
