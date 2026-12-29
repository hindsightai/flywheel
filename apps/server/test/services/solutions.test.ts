import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { inboxSubjects, taskComments, newId, workProductLookbacks, finalStagePolicies, evidenceTypes, evidenceTypeVersions, accessRequests, agentSkills, agentWakeupRequests, agents, businessFunctions, deliverableTypes, documents, facts, pipelineStages, pipelineTransitions, pipelines, routineTriggers, routines, skills, taskInteractions, tasks, teams, users, workProducts } from "@hindsightai/db";
import { ORDER_TO_CASH, ORGANIZATION_DEFAULT_RULES, ORGANIZATION_GUARDRAILS, RUN_A_YOUTUBE_CHANNEL, STANDARD_GUARDRAILS, Solution, WATCH_COMPETITORS, findSolution, pacingOf, teamSizeOf, type SolutionInstantiate, type SolutionInstantiated } from "@hindsightai/shared";
import {createMailThreads} from "../../src/services/mail-threads";
import {createMailFeedback} from "../../src/services/mail-feedback";
import { listCommentsForTask } from "../../src/repos/task-comments";
import { expectFactLines } from "../support/fact-lines";
import { FIRST_TASK, boundAgent, finishRun, startRun, createCompany, createTask, hireAgent } from "../support/fixtures";
import { skillOfTask } from "../../src/repos/function-of-task";
import { createTestContext, createLegacyWorkflowContext, silentLog, type TestContext } from "../support/harness";
import { confirmNorthStar, openThePlan, pilotApproved } from "../support/open-the-plan";
import { answerSetupRequest, isConnectRequest, settleSetup, setupRequestsOf } from "../support/setup-requests";
import { instantOf } from "../../src/services/routine-schedule";
import { HOLDING_JOB, holdTheStart, overrideTestEntry, withEntry } from "../support/held-start";
import { DEFAULT_DELIVERABLE_HOLD, hiresOf, measuresOf, slugFor, teamSlugFor, typesOf } from "../../src/services/solutions";

let ctx: TestContext;
let companyId: string;
let operatorId: string;

beforeAll(async () => {
  // Its own database: one pick is a single transaction of some forty statements, and it holds the company
  // row lock across every one of them. A suite sharing the database would stall on its own `reset()`
  // truncate while that lock is held, and the failure reads as an unrelated timeout.
  // Legacy fixture for plan-first catalog contracts and provisioning.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "solutions" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  operatorId = ctx.operator.id;
});
afterAll(() => ctx.close());

const pick = (name = "Example channel", team: SolutionInstantiate["team"] = null) =>
  ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name, variables: { team_name: "Media Network" }, team }, { kind: "user", id: operatorId });

it("installs the final-stage evidence definition with the channel unbound until verified", async () => {
  const {businessFunctionId} = await pick();
  const installed = await ctx.db.select({ stage:pipelineStages.key, type:deliverableTypes.key, evidence:evidenceTypes.key,
    definition:evidenceTypeVersions.definition,version:finalStagePolicies.version }).from(finalStagePolicies)
    .innerJoin(evidenceTypeVersions,eq(evidenceTypeVersions.id,finalStagePolicies.evidenceVersionId))
    .innerJoin(evidenceTypes,eq(evidenceTypes.id,evidenceTypeVersions.evidenceTypeId))
    .innerJoin(pipelineStages,eq(pipelineStages.id,finalStagePolicies.stageId))
    .innerJoin(deliverableTypes,eq(deliverableTypes.id,finalStagePolicies.typeId))
    .where(eq(deliverableTypes.businessFunctionId,businessFunctionId));
  expect(installed).toEqual([{stage:"upload",type:"short-video",evidence:"upload-check",version:1,
    definition:RUN_A_YOUTUBE_CHANNEL.finalEvidence![0]!.definition}]);
  expect(installed[0]!.definition.requiredBindings).toEqual(["channelId"]);
  expect(installed[0]!.definition.boundValues).toBeUndefined();
});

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
    tasks: (await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId),isNull(tasks.conversationAgentId)))).length,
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

  it("turns each REPORTS line into a measure, keyed by the slug of its name", () => {
    const measures = measuresOf(RUN_A_YOUTUBE_CHANNEL);
    expect(measures.map((measure) => measure.key)).toEqual(["video-views", "average-percentage-viewed", "video-likes", "video-comments", "channel-daily-views"]);
    // The entry promises nothing, so the zone is the one the install gives, and UTC when it gives none.
    for (const measure of measures) expect(measure.timezone).toBe(measure.key === "channel-daily-views" ? "America/Los_Angeles" : "UTC");
    for (const measure of measuresOf(RUN_A_YOUTUBE_CHANNEL, "Europe/Lisbon")) expect(measure.timezone).toBe(measure.key === "channel-daily-views" ? "America/Los_Angeles" : "Europe/Lisbon");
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

const SEO_HELD = holdTheStart(findSolution("automate-seo-strategy")!);
const WATCH_HELD = holdTheStart(WATCH_COMPETITORS);

/** watch-competitors with the job that holds its start, and a job only a person can do, which does not block. */
const WATCH_WITH_JOB = Solution.parse({
  ...WATCH_HELD,
  startingWork: { ...WATCH_HELD.startingWork, jobs: [...WATCH_HELD.startingWork.jobs, { key: "sellers-portal", title: "Sign in to the sellers' portal", instruction: "Sign in to the sellers' portal in the browser this product opens.", confirmLabel: "I signed in" }] },
});

/** The body of the function's answers document. */
async function answersBody(made: SolutionInstantiated): Promise<string> {
  const [doc] = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.key, "answers"), inArray(documents.id, made.documentIds)));
  return (await ctx.services.documents.get(companyId, doc!.id)).currentRevision.body;
}

describe("what the boss chose and the answers of the Start form", () => {
  const start = (input: Partial<SolutionInstantiate>, key = "run-a-youtube-channel") =>
    ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {}, ...input } as SolutionInstantiate, { kind: "user", id: operatorId });
  const CHANNEL_NOTE = "What the lead does with the answer: With a channel, the lead studies the boss's own videos and numbers first. With none, the lead starts from other channels, and the team makes a new channel.";

  it("writes the entry the boss chose, each answer and what the lead does with it, and sets no north star", async () => {
    const made = await start({ additionalInstructions: "  Ask before changing the schedule.\nUse Friday for reviews.  ", answers: { "your-channel": "@woodshop", "what-you-want-from-it": "earn-money", "channels-you-like": "@rexkrueger @paulsellers" } });
    const body = await answersBody(made);
    // The description of the entry is the text of the catalog. The section says so, so no lead reads it as a wish of the boss.
    expect(body).toContain(`## What the boss chose\nThe boss picked the entry "Run a YouTube channel" from the catalog.\n\nThe catalog describes the entry like this: "${RUN_A_YOUTUBE_CHANNEL.identity.oneLine}" These are the words of the catalog. The boss did not write them.`);
    expect(body).not.toContain("The entry says:");
    expect(body).toContain("## Additional instructions from the boss\nAsk before changing the schedule.\nUse Friday for reviews.");
    expect(body).toContain(`## Your channel, if you have one\n@woodshop\n\n${CHANNEL_NOTE}`);
    expect(body).toContain("## What do you want from it?\nEarn money from the channel\n\nWhat the lead does with the answer: The pick decides which channels count as worth copying and which numbers go in the north star.");
    expect(body).toContain("## Channels you'd like yours to be like\n@rexkrueger @paulsellers\n\nWhat the lead does with the answer: The lead studies these channels first, before it looks for others.");
    // The boss gave a channel and a listed pick, so the form asked for no topic and no line under the pick.
    expect(body).not.toContain("What will the channel be about?");
    expect(body).not.toContain("What is it?");
    expect(body).not.toContain("## What the boss wants");
    expect(await ctx.services.northStars.get(companyId, made.businessFunctionId)).toBeNull();
    // No answer makes a task.
    expect((await setupRequestsOf(ctx, companyId, made.businessFunctionId)).map(({ task }) => task.title)).toEqual(["Connect video hosting"]);
  });

  it("installs with no answer at all, and says which questions the boss left empty", async () => {
    const body = await answersBody(await start({}));
    expect(body).toContain('The boss picked the entry "Run a YouTube channel" from the catalog.');
    expect(body).toContain(`## Your channel, if you have one\nThe boss left this empty.\n\n${CHANNEL_NOTE}`);
    // With no channel, the form asked for the topic.
    expect(body).toContain("## What will the channel be about?\nThe boss left this empty.");
    expect(body).toContain("## What do you want from it?\nThe boss left this empty.");
    expect(body).not.toContain("What is it?");
  });

  it("writes the topic when the boss gave no channel, and the line under the pick Something else", async () => {
    const body = await answersBody(await start({ answers: { "the-topic": "Woodworking for beginners", "what-you-want-from-it": "something-else", "something-else": "Teach my students" } }));
    expect(body).toContain("## What will the channel be about?\nWoodworking for beginners\n\nWhat the lead does with the answer: The lead researches this topic first: who watches it and which channels already cover it.");
    expect(body).toContain("## What do you want from it?\nSomething else");
    expect(body).toContain("## What is it?\nTeach my students");
  });

  it("needs the boss's words only on Build your own", async () => {
    const before = await counts();
    await expect(start({}, "start-from-nothing")).rejects.toMatchObject({ status: 400, details: { field: "want" } });
    await expect(start({ want: "   " }, "start-from-nothing")).rejects.toMatchObject({ status: 400 });
    expect(await counts()).toEqual(before);
    const body = await answersBody(await start({ want: "Sort the mail each morning." }, "start-from-nothing"));
    expect(body).toContain('The boss picked the entry "Build your own" from the catalog.');
    expect(body).toContain("## What the boss wants\nSort the mail each morning.");
  });

  it("reads the routines in the browser's timezone", async () => {
    const made = await start({ timezone: "Europe/Lisbon" });
    const routine = await ctx.services.routines.get(companyId, made.routineIds[0]!);
    expect(zoneOf(routine as never)).toBe("Europe/Lisbon");
    // The entry names no promise, so the function has no commitment. The kept routine reads the same zone.
    const kept = (await ctx.services.routines.list(companyId)).filter((item) => item.businessFunctionId === made.businessFunctionId && item.keptKey !== null);
    expect(kept.map((item) => zoneOf(item as never))).toEqual(["Europe/Lisbon"]);
  });

  it("refuses what the form cannot send, and writes nothing", async () => {
    const before = await counts();
    await expect(start({ answers: { "no-such-ask": "x" } })).rejects.toMatchObject({ status: 400 });
    await expect(start({ answers: { "what-you-want-from-it": "fame" } })).rejects.toMatchObject({ status: 400 });
    // The form shows the topic only with no channel, and the line only under the pick Something else.
    await expect(start({ answers: { "your-channel": "@woodshop", "the-topic": "Woodworking" } })).rejects.toMatchObject({ status: 400 });
    await expect(start({ answers: { "what-you-want-from-it": "earn-money", "something-else": "Teach my students" } })).rejects.toMatchObject({ status: 400 });
    await expect(start({ answers: { "something-else": "Teach my students" } })).rejects.toMatchObject({ status: 400 });
    expect(await counts()).toEqual(before);
  });

  /** No question holds the start. A job that blocks still does, until the boss does it. */
  it("holds the start for a job that blocks", () => withEntry(SEO_HELD, async () => {
    const made = await start({}, "automate-seo-strategy");
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    expect(owed.map(({ task }) => task.title).sort()).toEqual([HOLDING_JOB.title, "Connect search performance"]);
    expect(owed.find(({ task }) => task.title === HOLDING_JOB.title)!.request.payload.optional).toBeUndefined();
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("setting_up");
  }));

  /** The SEO entry holds nothing. The team starts at install, and the lead finds the site when the boss gave none. */
  it("starts the SEO entry at install with its site left empty", async () => {
    const made = await start({}, "automate-seo-strategy");
    expect(await answersBody(made)).toContain("## Your site\nThe boss left this empty.");
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");
    expect((await setupRequestsOf(ctx, companyId, made.businessFunctionId)).map(({ task }) => task.title)).toEqual(["Connect search performance"]);
  });

  it("writes the site the boss gave, and owes nobody the answer", async () => {
    const made = await start({ answers: { "your-site": "https://example.com" } }, "automate-seo-strategy");
    expect(await answersBody(made)).toContain("## Your site\nhttps://example.com\n\nWhat the lead does with the answer: The lead reads the site to learn what the boss sells, who buys it and which pages the site already has.");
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
  it("installs the video entry with testing off: the lead decides it with the first plan", async () => {
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).traits.hasArms).toBe(false);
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

  it("leaves one team, one function, the lead, two routines, one setup task and the lead's plan task", async () => {
    // Two tasks: the one account to connect, which holds nothing, and the lead's plan task. The questions are fields of the Start form. Task 9.4: no other work starts before the plan.
    // UX fixes, Task 3: the install makes no standing task. The list of first tasks names every task.
    // The two routines of the entry that read results and learn from them, and Plan the schedule. The lead creates the rest.
    expect(await counts()).toEqual({ teams: 1, functions: 1, agents: 1, routines: 3, tasks: 2 });
    expect(made.agentIds).toHaveLength(1);
    expect(made.routineIds).toHaveLength(2);
    expect(made.taskIds).toHaveLength(2);
    expect(made.documentIds).toHaveLength(5);
  });

  /** Task 9.4: the lead hires the other four after the person accepts the plan, each by its role key. */
  it("grows to the five agents the plan suggests once the boss accepts it", async () => {
    await open(made);
    expect((await counts()).agents).toBe(teamSizeOf(RUN_A_YOUTUBE_CHANNEL));
    expect((await counts()).agents).toBe(5);
  });

  /**
   * UX fixes, Task 10: timer runs with no task held the agent's only slot, and work waited 33 to 52 minutes for a busy
   * agent. Each agent of the team runs when work wakes it, and runs up to five tasks at once. A routine still wakes it.
   */
  it("gives every agent of the team no timer and five runs at a time, and a routine still wakes its agent", async () => {
    await open(made);
    await pilotApproved(ctx, companyId, made.businessFunctionId);
    const team = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    expect(team).toHaveLength(5);
    for (const agent of team) expect(agent.heartbeat, agent.name).toMatchObject({ enabled: false, intervalSec: 0, maxConcurrentRuns: 5 });
    const daily = (await ctx.services.routines.list(companyId)).find((routine) => routine.name === "Studio reading")!;
    const fired = await ctx.services.routines.runNow(companyId, daily.id, { kind: "user", id: ctx.operator.id });
    expect(fired.taskId).not.toBeNull();
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, fired.taskId!));
    expect(wakes.map((wake) => wake.agentId)).toContain(daily.agentId);
  });

  /**
   * P4.1: the SKILLS lines.
   *
   * Fifteen skills. Eight come from the general catalog and teach a method. Seven ship with this solution and
   * teach the trade. Every instance of a role that the entry gives a skill to holds the skill. The four skills of the
   * stages go to no role. The entry lists no built-in skill: every agent reads those from the organization.
   */
  it("installs the sixteen skills it declares and gives each one to every instance of the roles it names", async () => {
    expect(made.skillIds).toHaveLength(16);
    await open(made);
    // The skills of the install. The organization has its built-in skills beside them.
    const held = (await ctx.services.skills.audit(companyId)).filter((row) => made.skillIds.includes(row.skillId));
    const bySlug = new Map(held.map((row) => [row.slug, row.agentIds]));
    const names = await ctx.db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
    const holders = (slug: string) => (bySlug.get(slug) ?? []).map((id) => names.find((row) => row.id === id)?.name).sort();

    expect([...bySlug.keys()].sort()).toEqual([
      "changing-how-the-team-works", "changing-the-plan", "designing-and-animating-a-video", "finding-the-channel-with-the-boss", "inspecting-a-video-before-it-goes-out", "keeping-hypotheses", "planning-the-schedule-of-a-goal",
      "researching-a-video-topic", "researching-before-the-plan", "reviewing-the-strategy", "uploading-a-video", "what-is-normal-on-a-youtube-channel", "working-on-the-youtube-channel",
      "writing-and-reviewing-a-video-script", "writing-the-first-plan", "writing-the-north-star",
    ]);
    expect(holders("what-is-normal-on-a-youtube-channel")).toEqual(["Producer"]);
    // Plan 2026-12-01, task 3.3: the lead finds the channel with the boss, so only the lead holds the skill.
    expect(holders("finding-the-channel-with-the-boss")).toEqual(["Producer"]);
    // Part 9, Task 9.2: only the lead writes the plan, so only the lead holds the skill that teaches how.
    expect(holders("researching-before-the-plan")).toEqual(["Producer"]);
    expect(holders("writing-the-north-star")).toEqual(["Producer"]);
    expect(holders("writing-the-first-plan")).toEqual(["Producer"]);
    expect(holders("changing-the-plan")).toEqual(["Producer"]);
    expect(holders("changing-how-the-team-works")).toEqual(["Producer"]);
    // PRD 4.9: the lead decides each hypothesis.
    expect(holders("keeping-hypotheses")).toEqual(["Producer"]);
    // PRD 4.6: the lead answers "Plan the schedule".
    expect(holders("planning-the-schedule-of-a-goal")).toEqual(["Producer"]);
    // PRD 4.8: the lead reviews the strategy.
    expect(holders("reviewing-the-strategy")).toEqual(["Producer"]);
    // The 1 skill that every role gets: the playbook this solution ships.
    expect(holders("working-on-the-youtube-channel")).toEqual(["Editor", "Producer", "Publisher", "Researcher", "Reviewer"]);
    // The one only the roles that make or judge a video get. Neither the Researcher nor the Publisher does.
    expect(holders("inspecting-a-video-before-it-goes-out")).toEqual(["Editor", "Producer", "Reviewer"]);
    // Plan 2026-12-01, task 1.1: the skill of each stage. No agent holds one. A run of a task of the stage reads it.
    for (const slug of ["researching-a-video-topic", "writing-and-reviewing-a-video-script", "designing-and-animating-a-video", "uploading-a-video"]) expect(holders(slug), slug).toEqual([]);
  });

  /**
   * Plan 2026-12-01, task 1.1: the skills of the Script and Build stages belong to no role. The Reviewer reads them
   * because a review task on a video belongs to the stage the video is in.
   */
  it("gives the Reviewer the skill of the stage on a review task of a video in the Script or the Build stage", async () => {
    await open(made);
    const [reviewer] = await ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.solutionRoleKey, "reviewer")));
    const [type] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId));
    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId));
    const stage = (key: string) => stages.find((one) => one.key === key)!;
    const { workProduct } = await ctx.db.transaction((tx) =>
      ctx.services.workProducts.createWithin(tx, { companyId, functionId: made.businessFunctionId, typeId: type!.id, title: "Why owls turn their heads", fields: { title: "Why owls turn their heads", "duration-seconds": 40, resolution: "1080x1920", topic: "owls" }, source: "person", by: { kind: "user", id: operatorId }, task: FIRST_TASK, scheduled: null }),
    );
    for (const [key, slug] of [["script", "writing-and-reviewing-a-video-script"], ["build", "designing-and-animating-a-video"]] as const) {
      await ctx.db.update(workProducts).set({ stageId: stage(key).id }).where(eq(workProducts.id, workProduct.id));
      const review = await ctx.services.tasks.create(companyId, { title: `Review the ${key}`, description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: reviewer!.id }, parentTaskId: null, dueDate: null, workProductId: workProduct.id }, { kind: "user", id: operatorId });
      const ofTask = await skillOfTask(ctx.db, companyId, review.id);
      expect(ofTask, key).toEqual({ id: stage(key).skillId, ofStage: true });
      const held = await ctx.services.skills.forAgent(companyId, reviewer!.id, { stageSkillId: ofTask!.id });
      expect(held.filter((skill) => skill.ofStage).map((skill) => skill.slug), key).toEqual([slug]);
    }
  });

  it("owes one task to the boss: the one credential", async () => {
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    // The questions are fields of the Start form, and the north star comes from the goal. Neither is a task.
    expect(owed.map(({ task }) => task.title)).toEqual(["Connect video hosting"]);
    // A setup task is the person's. No agent holds it, and it waits in todo for the answer.
    for (const { task } of owed) expect([task.assigneeKind, task.assigneeId, task.status], task.title).toEqual([null, null, "todo"]);
    // Every task names the function, which is what the Waiting on you queue groups by.
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId),isNull(tasks.conversationAgentId)));
    for (const row of rows) expect(row.businessFunctionId).toBe(made.businessFunctionId);
  });

  /** A connection is a confirmation with the button and a decline. */
  it("asks for the connection with a request a screen can draw", async () => {
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    const connect = owed.find(({ task }) => task.title === "Connect video hosting")!;
    expect(isConnectRequest(connect.request)).toBe(true);
    expect(connect.request).toMatchObject({ kind: "confirmation", requestedByAgentId: null, payload: { setup: true, acceptLabel: "I connected it", rejectLabel: "Decline" } });
  });

  it("sets no north star: the lead proposes it", async () => {
    expect(await ctx.services.northStars.get(companyId, made.businessFunctionId)).toBeNull();
    // The measures the entry reports are declared, so the lead can pick from them.
    const declared = (await ctx.services.facts.listMeasures(companyId, made.businessFunctionId)).map((measure) => measure.key);
    for (const measure of RUN_A_YOUTUBE_CHANNEL.northStar!.measures) expect(declared).toContain(measure.key);
  });

  it("writes no goal, no north star and no default in the answers document", async () => {
    const body = await answersBody(made);
    expect(body).not.toContain("## The goal");
    expect(body).not.toContain("## The north star");
    expect(body).not.toContain("The team uses the default");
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
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId),isNull(tasks.conversationAgentId)));
    const titleOf = (taskId: string | null) => rows.find((row) => row.id === taskId)?.title ?? null;
    expect(asks.map((ask) => [ask.shownAs, ask.teamId, ask.origins, titleOf(ask.taskId)])).toEqual([["Google", made.teamId, ["https://accounts.google.com"], "Connect video hosting"]]);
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
    operatorId=ctx.operator.id;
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
    operatorId=ctx.operator.id;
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

  it("fills the holes in the charter, and the charter ends after what the role owns", async () => {
    const [producer] = await ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.name, "Producer")));
    expect(producer?.charter).toContain("You are the Producer for Marketing team.");
    // The charter points at the document that holds what the boss chose and each answer.
    expect(producer?.charter).toContain('"What the boss told the team" says what the boss chose and holds each answer the boss gave.');
    expect(producer?.charter.split("\n").filter((line) => line.startsWith("## "))).toEqual(["## What you own"]);
    expect(producer?.charter).not.toContain("{{");
  });

  it("expands the preset into the seven traits, and keeps the types and the promise", async () => {
    const built = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
    expect(built.traits).toEqual({ reviewableOutput: true, owedToAPerson: true, hasStages: true, waitsOutside: false, hasWindow: false, hasArms: false, manyInstances: false });
    expect(built.solutionKey).toBe("run-a-youtube-channel");
    // The account to connect holds nothing, so the function runs from the install.
    expect(built.status).toBe("running");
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
    expect(built).toHaveLength(2);
    const byName = new Map(built.map((routine) => [routine.name, routine]));
    expect(byName.get("Results review")?.agentName).toBe("Producer");
    expect(byName.get("Studio reading")?.agentName).toBe("Publisher");
    const reading = RUN_A_YOUTUBE_CHANNEL.routines.find((routine) => routine.key === "studio-reading")!;
    // The operator has no timezone, so the routines run in UTC until the Producer sets the team's own times.
    expect(byName.get("Studio reading")?.triggers[0]?.schedule).toEqual({ kind: "cron", expression: reading.cron, timeZone: "UTC" });
    for (const routine of built) expect(zoneOf(routine), routine.name).toBe("UTC");
    expect(built.filter((routine) => routine.enabled)).toHaveLength(2);
    // The install creates none of the routines the entry only suggests.
    for (const suggestion of RUN_A_YOUTUBE_CHANNEL.suggestedRoutines) expect(byName.has(suggestion.name), suggestion.name).toBe(false);
    // Every routine names the function it runs for, which is what the Task Board reads them by.
    for (const routine of built) expect(routine.businessFunctionId, routine.name).toBe(made.businessFunctionId);
    // No routine belongs to an Editor or the Reviewer: their work arrives from the Producer.
    const owners = new Set(built.map((routine) => routine.agentName));
    expect(owners).toEqual(new Set(["Producer", "Publisher"]));
  });

  it("keeps the four declared documents and the answers document on the function's own pipeline, each with its starting template", async () => {
    const rows = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerId, made.pipelineId)));
    expect(rows.map((row) => row.key).sort()).toEqual(["answers", "channel-changes", "channel-study", "release-record", "targets"]);
    for (const row of rows) expect(row.ownerKind).toBe("pipeline");
    const detail = await ctx.services.documents.get(companyId, made.documentIds[0]!);
    expect(detail.currentRevision.revisionNumber).toBe(1);
    expect(detail.currentRevision.body).toContain("# Release record");
  });

  it("stores what the channel study is for and its cap on its row, and nothing on a document whose entry gives neither", async () => {
    const rows = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerId, made.pipelineId)));
    const study = rows.find((row) => row.key === "channel-study");
    const declared = RUN_A_YOUTUBE_CHANNEL.documents.find((doc) => doc.key === "channel-study");
    expect(study?.purpose).toBe(declared?.purpose);
    expect(study?.maxChars).toBe(15000);
    const record = rows.find((row) => row.key === "release-record");
    expect(record?.purpose).toBeNull();
    expect(record?.maxChars).toBeNull();
  });

  it("writes no document called Plan: the lead's first write_plan makes it", async () => {
    expect((await ctx.services.documents.list(companyId, "pipeline", made.pipelineId)).map((doc) => doc.key)).not.toContain("plan");
  });

  /** P3 Task 2.3: the numbers a function reports are rows, written by the same transaction. */
  it("installs the Studio measures and the first-week comparison without manufacturing readings", async () => {
    const measures = await ctx.services.facts.listMeasures(companyId, made.businessFunctionId);
    expect(measures.map((measure) => measure.key).sort()).toEqual(["average-percentage-viewed", "channel-daily-views", "video-comments", "video-likes", "video-views"]);
    // `browser` and not `connector`: no connector can read a view count, so the measure names what reads it.
    // `browser` names the page as well, which is what the server compares the agent's browser against.
    for (const measure of measures) {
      // No read time: the Producer sets when the numbers are read, from the team's cadence.
      expect(measure).toMatchObject({ source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAtClock: null, timezone: measure.key === "channel-daily-views" ? "America/Los_Angeles" : "UTC" });
    }
    expect(measures.find((measure) => measure.key === "average-percentage-viewed")?.unit).toBe("percent");
    expect(made.measureIds).toHaveLength(5);
    expect(made.kpiIds).toHaveLength(6);
    const readings = await ctx.services.kpis.readingsOf(companyId, made.businessFunctionId);
    expect(readings.map((tile) => tile.kpi.name)).toEqual(["Video views", "Average percentage viewed", "Video likes", "Video comments", "Channel daily views", "Median first-week video views"]);
    // Nothing has read any of them, so every tile says so. Never a nought.
    for (const tile of readings) expect(tile.reading).toMatchObject({ value: null, readAt: null, source: null, verified: false, factCount: 0 });
    expect(await ctx.db.select().from(facts).where(eq(facts.companyId, companyId))).toHaveLength(0);
  });

  /** `studio-reading` runs at the times the Producer sets. Its task holds the instruction of the entry, and setup adds no text. */
  it("gives the studio reading routine a task with the instruction of the entry", async () => {
    // The routines wait for setup, the plan and the pilot, so this reads the task one makes once the Publisher is hired.
    await open(made);
    await pilotApproved(ctx, companyId, made.businessFunctionId);
    const built = await ctx.services.routines.list(companyId);
    const studio = built.find((routine) => routine.name === "Studio reading")!;
    const run = await ctx.services.routines.runNow(companyId, studio.id, { kind: "user", id: operatorId });
    expect(run.outcome).toBe("materialised");
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, run.taskId!));
    expect(task!.description).toBe(RUN_A_YOUTUBE_CHANNEL.routines.find((routine) => routine.key === "studio-reading")!.instruction);
    // The Publisher owns the reading, so the task it makes is the Publisher's.
    expect(task!.assigneeKind).toBe("agent");
  });

  /** A second company, because one company may pick one solution once. See the test below. */
  it("takes the name the boss gave, and falls back to the entry's function name", async () => {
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
    for (const measure of await ctx.services.facts.listMeasures(companyId, made.businessFunctionId)) expect(measure.timezone, measure.key).toBe(measure.key === "channel-daily-views" ? "America/Los_Angeles" : "Asia/Tokyo");
  });

  it("falls back to UTC when the boss's timezone is not one the clock knows", async () => {
    await ctx.db.update(users).set({ timezone: "Not/AZone" }).where(eq(users.id, operatorId));
    await pick();
    for (const routine of await ctx.services.routines.list(companyId)) expect(zoneOf(routine), routine.name).toBe("UTC");
  });

  /** An entry keeps its window and its cap. Only the zone of the promise comes from the person who installs. */
  it("gives a promise the timezone of the person who installs, and keeps its window and its cap", async () => {
    await ctx.db.update(users).set({ timezone: "Asia/Tokyo" }).where(eq(users.id, operatorId));
    const entry = findSolution("keep-documentation-up-to-date")!;
    const made = await ctx.services.solutions.instantiate(companyId, entry.key, { name: "", variables: {} }, { kind: "user", id: operatorId });
    const built = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
    expect(built.commitment).toMatchObject({ kind: "response_window", withinMinutes: entry.promises!.withinMinutes, wipCap: entry.promises!.wipCap, timezone: "Asia/Tokyo" });
    for (const routine of await ctx.services.routines.list(companyId)) expect(zoneOf(routine), routine.name).toBe("Asia/Tokyo");
  });

  /** 2026-11-30: an entry whose lead proposes the pace in the plan installs with no promise. The routines still read the zone of the person who installs. */
  it("gives no promise to an entry whose lead proposes the pace in the plan", async () => {
    await ctx.db.update(users).set({ timezone: "Asia/Tokyo" }).where(eq(users.id, operatorId));
    for (const key of ["distribute-content-on-social", "get-recommended-in-ai-tools", "look-for-investment-opportunities", "publish-long-form-content", "run-social-media", "watch-competitors", "write-and-send-the-newsletter"]) {
      const company = (await createCompany(ctx, { name: `No promise ${key}`, slug: `no-promise-${key}`.slice(0, 60) })).id;
      const made = await ctx.services.solutions.instantiate(company, key, { name: "", variables: {} }, { kind: "user", id: operatorId });
      expect((await ctx.services.businessFunctions.get(company, made.businessFunctionId)).commitment, key).toBeNull();
      for (const routine of await ctx.services.routines.list(company)) expect(zoneOf(routine), `${key}/${routine.name}`).toBe("Asia/Tokyo");
    }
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
    const entry = Solution.parse({ ...RUN_A_YOUTUBE_CHANNEL, routines: RUN_A_YOUTUBE_CHANNEL.routines.map((routine) => (routine.key === "studio-reading" ? { ...routine, skills: [slug] } : routine)) });
    await withEntry(entry, () => pick());
    const built = await solutionRoutines();
    const expected = (name: string) => (name === "Studio reading" ? [slug] : name === "Results review" ? ["learning-from-results"] : []);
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

  it("says nothing was created, so the boss knows to press it again", async () => {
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
    expect(await counts()).toEqual({ teams: 2, functions: 2, agents: 2, routines: 6, tasks: 4 });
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
    await expect(ctx.services.solutions.instantiate("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50", "run-a-youtube-channel", { name: "", variables: {} }, { kind: "user", id: operatorId })).rejects.toThrow(/Organization not found/);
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

  it("leaves two teams, two functions, two leads, six routines of the entries, four setup tasks and two plan tasks", async () => {
    // Plan 2026-11-24, Part C: each function also has Plan the schedule.
    expect(await counts()).toEqual({ teams: 2, functions: 2, agents: 2, routines: 8, tasks: 6 });
    expect(cash.agentIds).toHaveLength(1);
    expect(cash.routineIds).toHaveLength(4);
    // The three declared documents and the answers.
    expect(cash.documentIds).toHaveLength(4);
    // The portal job, two read slots and the lead's plan task. None of the three holds the start. The two delivery homes make no task. Task 9.4: no other work starts before the plan.
    expect(cash.taskIds).toHaveLength(4);
  });

  /** Both functions' work is rows in `tasks`, each naming the function that owns it. */
  it("keeps the work of both functions in tasks, under the function that owns it", async () => {
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId),isNull(tasks.conversationAgentId)));
    const mine = (id: string) => rows.filter((row) => row.businessFunctionId === id).length;
    // Each function's setup tasks and its plan task. UX fixes, Task 3: no standing task.
    expect(mine(video.businessFunctionId)).toBe(2);
    expect(mine(cash.businessFunctionId)).toBe(4);
    expect(rows.filter((row) => row.businessFunctionId === null)).toEqual([]);
    // Nothing waits on anybody outside yet: the wait is written when a deal reaches the customer.
    for (const row of rows) expect([row.waitingOn, row.waitingSince]).toEqual([null, null]);
  });

  /** A read slot makes a setup task. A delivery home makes none: the lead picks it in the plan. */
  it("asks the boss to connect each read slot, and makes no task for a delivery home", async () => {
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
  it("gives the two functions opposite answers on exactly three traits", async () => {
    const shorts = await ctx.services.businessFunctions.get(companyId, video.businessFunctionId);
    const invoices = await ctx.services.businessFunctions.get(companyId, cash.businessFunctionId);
    expect(invoices.traits).toEqual({ reviewableOutput: false, owedToAPerson: true, hasStages: true, waitsOutside: true, hasWindow: false, hasArms: false, manyInstances: true });
    const differ = (Object.keys(invoices.traits) as (keyof typeof invoices.traits)[]).filter((name) => invoices.traits[name] !== shorts.traits[name]);
    expect(differ.sort()).toEqual(["manyInstances", "reviewableOutput", "waitsOutside"]);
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

  /** Each skill is from the general catalog. This solution ships no trade skill of its own. */
  it("installs the nine general skills the order-to-cash entry declares, and the skill that says what is normal in its work", async () => {
    expect(cash.skillIds).toHaveLength(10);
    await open(cash, "order-to-cash");
    // Each team has its own copy of a skill, so the audit is read for the copies of this team only.
    const held = (await ctx.services.skills.audit(companyId)).filter((row) => cash.skillIds.includes(row.skillId));
    const bySlug = new Map(held.map((row) => [row.slug, row.agentIds]));
    const names = await ctx.db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
    const holders = (slug: string) => (bySlug.get(slug) ?? []).map((id) => names.find((row) => row.id === id)?.name).filter((name) => name === "CRM watcher" || name === "Collector").sort();
    expect(holders("working-in-a-browser")).toEqual(["Collector"]);
    expect(holders("what-is-normal-in-order-to-cash")).toEqual(["Collector"]);
    expect(holders("keeping-hypotheses")).toEqual(["Collector"]);
    expect(holders("planning-the-schedule-of-a-goal")).toEqual(["Collector"]);
    expect(holders("reviewing-the-strategy")).toEqual(["Collector"]);
  });

  /** Every number is a count over our own rows, so no measure names a page and none has a reading time. */
  it("leaves operational counts and unconfigured monetary measures on the case function", async () => {
    const measures = await ctx.services.facts.listMeasures(companyId, cash.businessFunctionId);
    expect(measures.map((measure) => measure.key).sort()).toEqual(["amount-outstanding", "cash-received", "days-from-deal-creation-to-closure", "invoices-approved-with-no-change"]);
    for (const measure of measures.filter((m) => m.unit !== "money_cents")) expect(measure).toMatchObject({ source: "count", from: "deal rows", origin: null, readAtClock: null });
    expect(measures.find((measure) => measure.key === "invoices-approved-with-no-change")?.unit).toBe("percent");
    expect(measures.find((measure) => measure.key === "amount-outstanding")?.unit).toBe("money_cents");
    // The tiles of one function never read the other's numbers.
    const readings = await ctx.services.kpis.readingsOf(companyId, cash.businessFunctionId);
    expect(readings.map((tile) => tile.kpi.name)).toEqual(["Invoices approved with no change", "Median days from deal creation to closure", "Amount outstanding", "Cash received"]);
    for (const tile of readings) expect(tile.reading).toMatchObject({ value: null, readAt: null, source: null, verified: false, factCount: 0 });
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
    expect(every.filter((rule) => rule.businessFunctionId === null).map((rule) => [rule.text, rule.act, rule.source])).toEqual([...ORGANIZATION_GUARDRAILS.map((g) => [g.text, g.act, "guardrail"]), ...ORGANIZATION_DEFAULT_RULES.map((r) => [r.text, null, "guardrail"])]);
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
    const restore = overrideTestEntry(Solution.parse({ ...WATCH_COMPETITORS, rules: [] }));
    try {
      const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {} }, { kind: "user", id: operatorId });
      const rules = (await ctx.services.rules.list(companyId, made.businessFunctionId)).filter((rule) => rule.businessFunctionId !== null);
      expect(rules.map((rule) => rule.source)).toEqual([...STANDARD_GUARDRAILS.map(() => "guardrail"), "entry"]);
      expect(rules.at(-1)).toMatchObject({ text: DEFAULT_DELIVERABLE_HOLD, act: "send_out_deliverable", status: "active" });
      // The card waits for the person until the person changes or drops the rule.
      expect(await ctx.services.ruleHolds.check(companyId, made.businessFunctionId, null)).toBe("wait");
    } finally {
      restore();
    }
  });

  /** A step gives the skill of its stage. The entry lists that skill for no role, so no agent holds it. */
  it("gives a stage the team's copy of the skill of its step, and gives that skill to no agent", async () => {
    const STEP_SKILL = "writing-down-a-suggestion";
    // The same entry with a skill on its first step. It keeps its key, because the skills it ships are found by the key.
    const restore = overrideTestEntry(Solution.parse({
      ...WATCH_COMPETITORS,
      steps: WATCH_COMPETITORS.steps.map((step, index) => (index === 0 ? { ...step, skill: STEP_SKILL } : step)),
      skills: [...WATCH_COMPETITORS.skills, { slug: STEP_SKILL, roles: [] }],
    }));
    try {
      const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {} }, { kind: "user", id: operatorId });
      const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId)).orderBy(pipelineStages.position);
      const [skill] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, made.teamId), eq(skills.slug, STEP_SKILL)));
      expect(skill).toBeDefined();
      expect(stages.map((stage) => stage.skillId)).toEqual([skill!.id, ...WATCH_COMPETITORS.steps.slice(1).map(() => null)]);
      expect(await ctx.db.select().from(agentSkills).where(eq(agentSkills.skillId, skill!.id))).toEqual([]);
      // The lead reads it in a run of a task of that stage, and in no other run.
      const slugs = async (stageSkillId: string | null) => (await ctx.services.skills.forAgent(companyId, made.agentIds[0]!, { stageSkillId })).map((one) => one.slug);
      expect(await slugs(null)).not.toContain(STEP_SKILL);
      expect(await slugs(skill!.id)).toContain(STEP_SKILL);
    } finally {
      restore();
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
  ["automate-seo-strategy", { agents: 1, team: 4, routines: 2, tasks: 2, documents: 7, skills: 20, measures: 4, rules: 12, holds: 1, stages: 5, types: 1 }],
  ["get-recommended-in-ai-tools", { agents: 1, team: 3, routines: 3, tasks: 2, documents: 4, skills: 11, measures: 2, rules: 12, holds: 1, stages: 5, types: 1 }],
  ["publish-long-form-content", { agents: 1, team: 3, routines: 3, tasks: 2, documents: 4, skills: 11, measures: 2, rules: 12, holds: 1, stages: 6, types: 1 }],
  ["distribute-content-on-social", { agents: 1, team: 2, routines: 2, tasks: 3, documents: 4, skills: 12, measures: 1, rules: 13, holds: 1, stages: 5, types: 1 }],
  ["turn-visitors-into-customers", { agents: 1, team: 3, routines: 3, tasks: 2, documents: 3, skills: 11, measures: 3, rules: 14, holds: 0, stages: 3, types: 1 }],
  ["book-qualified-meetings", { agents: 1, team: 2, routines: 5, tasks: 3, documents: 4, skills: 11, measures: 4, rules: 13, holds: 0, stages: 6, types: 1 }],
  ["run-social-media", { agents: 1, team: 5, routines: 2, tasks: 2, documents: 4, skills: 12, measures: 3, rules: 13, holds: 1, stages: 4, types: 1 }],
  ["write-and-send-the-newsletter", { agents: 1, team: 3, routines: 2, tasks: 2, documents: 3, skills: 11, measures: 4, rules: 13, holds: 1, stages: 4, types: 1 }],
  ["answer-support-tickets", { agents: 1, team: 4, routines: 4, tasks: 3, documents: 3, skills: 10, measures: 4, rules: 14, holds: 0, stages: 4, types: 1 }],
  ["keep-documentation-up-to-date", { agents: 1, team: 4, routines: 4, tasks: 2, documents: 4, skills: 10, measures: 3, rules: 12, holds: 1, stages: 4, types: 1 }],
  ["process-vendor-invoices", { agents: 1, team: 2, routines: 5, tasks: 5, documents: 4, skills: 10, measures: 4, rules: 14, holds: 0, stages: 6, types: 1 }],
  ["screen-and-schedule-job-applicants", { agents: 1, team: 3, routines: 5, tasks: 4, documents: 4, skills: 10, measures: 3, rules: 14, holds: 0, stages: 5, types: 1 }],
  ["onboard-new-employees", { agents: 1, team: 2, routines: 4, tasks: 3, documents: 3, skills: 10, measures: 3, rules: 13, holds: 0, stages: 5, types: 1 }],
  ["watch-competitors", { agents: 1, team: 3, routines: 4, tasks: 1, documents: 4, skills: 11, measures: 1, rules: 12, holds: 1, stages: 4, types: 1 }],
  ["look-for-investment-opportunities", { agents: 1, team: 3, routines: 4, tasks: 2, documents: 4, skills: 11, measures: 3, rules: 13, holds: 1, stages: 6, types: 2 }],
];

/**
 * The four numbers the catalog declares that this server has no count for.
 *
 * They follow the `amount-outstanding` pattern P4.3 set: the measure is declared, no count is added, and a
 * recount is refused with a sentence. Three are sums over a money field an agent copied. The fourth is a
 * figure a sending tool has to report, and no sending tool in the connector catalogue carries a method.
 */
const NO_COUNT_YET = ["amount-outstanding", "amount-approved-this-month", "amount-committed", "open-rate"];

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
      expect(teamSizeOf(findSolution(key)!)).toBe(left.team);

      const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId));
      expect(stages).toHaveLength(left.stages);

      const built = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
      expect(built.solutionKey).toBe(key);
      // No question and no tool holds the start, also for an entry with a required tool. Every entry starts at install.
      expect(built.status).toBe("running");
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
   * This checks that a solution's REPORTS declaration and its bound count operation agree. A number read through a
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
    expect(stages).toHaveLength(5);
    // The function keeps pointing at the same pipeline.
    const [row] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(row?.pipelineId).toBe(made.pipelineId);
  });

  it("gives each of the 5 stages of an article the team's copy of the skill of its step", async () => {
    const made = await install("automate-seo-strategy");
    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId)).orderBy(pipelineStages.position);
    const ofTeam = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, made.teamId)));
    const skillOf = (id: string | null) => ofTeam.find((skill) => skill.id === id);
    expect(stages.map((stage) => [stage.key, skillOf(stage.skillId)?.slug, skillOf(stage.skillId)?.enabled])).toEqual([
      ["brief", "briefing-a-search-page", true],
      ["outline", "outlining-a-search-page", true],
      ["draft", "drafting-a-search-page", true],
      ["review", "reviewing-a-search-page", true],
      ["published", "publishing-a-search-page", true],
    ]);
  });

  it("installs the support entry with testing off", async () => {
    const made = await install("answer-support-tickets");
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).traits.hasArms).toBe(false);
  });

  it("installs the SEO entry with testing off, and once testing is on every agent of the team reads the skill that teaches it", async () => {
    const made = await install("automate-seo-strategy");
    const fn = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
    expect(fn.traits.hasArms).toBe(false);
    const types = await typesOfFunction(made);
    expect(types[0]?.fields.filter((field) => field.choice).map((field) => field.name)).toEqual(["page-kind"]);
    await open(made, "automate-seo-strategy");
    await ctx.services.businessFunctions.patch(companyId, made.businessFunctionId, { traits: { ...fn.traits, hasArms: true } });
    // The skill is built in. The entry gives it to no role.
    const team = await ctx.db.select({ id: agents.id }).from(agents).where(eq(agents.companyId, companyId));
    expect(team.length).toBeGreaterThan(1);
    for (const agent of team) expect((await ctx.services.skills.forAgent(companyId, agent.id)).map((skill) => skill.slug)).toContain("testing-two-values-of-a-choice");
  });

  it("gives the tracked type the pipeline when the entry produces nothing", async () => {
    const made = await install("answer-support-tickets");
    const types = await typesOfFunction(made);
    expect(types.map((type) => [type.key, type.pipelineId])).toEqual([["ticket", made.pipelineId]]);
  });

  /** A type declared after the install gets its own two stages, Open and Done. `business-functions.test.ts` reads them. */
  it("gives a type declared after the install its own pipeline", async () => {
    const made = await install("automate-seo-strategy");
    await ctx.services.businessFunctions.addDeliverableType(companyId, made.businessFunctionId, { key: "brief", label: "Brief", fields: [], completedBy: null, deliverableMedia: null, maxBytes: null, isDeliverable: false, resultAfterHours: null }, { kind: "user", id: operatorId });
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

  /**
   * Task 9.4: the work starts when the person accepts the plan. Plan 2026-12-01, task 3.7: the install gives the lead
   * the discovery with the boss, the first getting-started step, and no other agent a task.
   */
  it("gives the lead the discovery at install, and no agent any other task", async () => {
    const rows = await ctx.db.select().from(tasks).where(and(isNull(tasks.conversationAgentId),eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent")));
    expect(rows.map((row) => [row.title, row.assigneeId, row.status])).toEqual([[RUN_A_YOUTUBE_CHANNEL.gettingStarted[0]!.goal, made.agentIds[0], "todo"]]);
  });

  /** P24: nobody set a priority on these tasks, so they carry none. Priority 1 is urgent. */
  it("gives each of those tasks no priority", async () => {
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId),isNull(tasks.conversationAgentId)));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.priority, row.title).toBe(0);
  });

  /** B16: the person never wrote these lines. The catalog entry wrote them, so the product signs them. */
  it("signs each of those tasks with the system, and names the entry on the task", async () => {
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId),isNull(tasks.conversationAgentId)));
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
    expect(answers?.title).toBe("What the boss told the team");
  });

  it("writes each answer into the answers document, under the question it answers, and closes its task", () => withEntry(SEO_HELD, async () => {
    // The synthetic legacy entry has a different skill source from the installed channel.
    // Give it a separate team so this test reaches the setup question.
    const seo = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, team: { kind: "new", name: "Editorial" } }, { kind: "user", id: operatorId });
    const owed = await setupRequestsOf(ctx, companyId, seo.businessFunctionId);
    const question = owed.find(({ task }) => task.title === HOLDING_JOB.title)!;
    await answerSetupRequest(ctx, companyId, question.request, "https://example.com");
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, question.task.id));
    expect(task).toMatchObject({ status: "done", resolution: "https://example.com" });
    const docs = await ctx.services.documents.list(companyId, "pipeline", seo.pipelineId);
    const detail = await ctx.services.documents.get(companyId, docs.find((doc) => doc.key === "answers")!.id);
    expect(detail.currentRevision.body).toContain(`## ${HOLDING_JOB.title}\nhttps://example.com`);
  }));

  /** A function still setting up has answered nothing, so nothing is pulled forward. */
  it("leaves the schedules alone while the function is still setting up", () => withEntry(holdTheStart("watch-competitors"), async () => {
    // The job of this copy blocks, so the function still owes the person that.
    const held = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "", variables: {} }, { kind: "user", id: operatorId });
    expect((await ctx.services.businessFunctions.get(companyId, held.businessFunctionId)).status).toBe("setting_up");
    const triggers = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).innerJoin(routines, eq(routines.id, routineTriggers.routineId)).where(eq(routines.businessFunctionId, held.businessFunctionId));
    expect(triggers.length).toBeGreaterThan(0);
    for (const trigger of triggers) expect(trigger.nextDueAt?.getTime()).toBeGreaterThan(Date.now());
  }));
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
  ])("makes the daily routines due at once when the last setup work item is answered, at %s in Chicago", (_when, clock) => withEntry(holdTheStart(RUN_A_YOUTUBE_CHANNEL), async () => {
    // Only `Date`. The database driver and the test runner keep their real timers.
    vi.useFakeTimers({ toFake: ["Date"], now: clock });
    // The job of this copy holds the start, so the function starts on the answer.
    const made = await pick();
    const before = await ctx.db.select().from(routineTriggers);
    for (const trigger of before) expect(trigger.nextDueAt?.getTime()).toBeGreaterThan(clock.getTime());

    await settleSetup(ctx, companyId, made.businessFunctionId);
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");

    const after = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt, name: routines.name }).from(routineTriggers).innerJoin(routines, eq(routines.id, routineTriggers.routineId));
    const due = new Set(after.filter((row) => row.nextDueAt !== null && row.nextDueAt.getTime() <= clock.getTime()).map((row) => row.name));
    // The daily one. A routine that runs on some days only is in or out depending on the date, so this
    // says nothing about those.
    for (const name of ["Studio reading"]) expect(due.has(name), name).toBe(true);
    // Every routine the function owns, and nothing else: the catch-up never touches another function's work.
    // Plan 2026-11-24, Part C: the function also owns Plan the schedule.
    expect(after).toHaveLength(RUN_A_YOUTUBE_CHANNEL.routines.length + 1);
  }));
});

/**
 * Work that reads the answers waits for them.
 *
 * Run three: the Writer started at 22:22:55 and the second answer arrived at 22:23:28. So no card said where
 * we lose.
 */
describe("work that reads the answers", () => {
  const SETUP_DONE = 'Setup is done. Every answer is in "What the boss told the team".';
  const actor = () => ({ kind: "user" as const, id: operatorId });
  const MISSION_TASK = "Write the plan";
  /** The tasks an agent holds, without the lead's plan task. */
  const agentTasks = async (made: SolutionInstantiated) => {
    const rows = await ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, made.businessFunctionId), eq(tasks.assigneeKind, "agent")));
    return rows.filter((row) => row.title !== MISSION_TASK);
  };
  const wakesOf = (taskId: string) => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
  const settle = async () => {
    const fns = await ctx.db.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.companyId, companyId));
    for (const fn of fns) await settleSetup(ctx, companyId, fn.id);
  };

  /** Setup adds no text to a routine. The method of the weekly review is in the skill that the routine gives. */
  it("writes the instruction of each routine as the entry has it, and gives the weekly review the skill for the plan", async () => {
    await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    const installed = await ctx.services.routines.list(companyId);
    const entry = findSolution("watch-competitors")!;
    for (const routine of installed.filter((row) => row.name !== "Plan the schedule")) {
      const declared = entry.routines.find((candidate) => candidate.name === routine.name)!;
      expect(routine.instructions, routine.name).toBe(declared.instruction);
    }
    expect(installed.find((routine) => routine.name === "Weekly review")!.skills.map((skill) => skill.slug)).toEqual(["changing-the-plan"]);
  });

  /** Part E: a task written for the next stage waits for that stage. The end of setup does not start it. */
  it("the end of setup leaves a waiting task in backlog", () => withEntry(WATCH_HELD, async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("setting_up");
    const [agent] = await ctx.db.select({ id: agents.id }).from(agents).where(eq(agents.companyId, companyId)).limit(1);
    const written = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Draft the card", description: "1. Read the fact sheet.", status: "backlog", priority: 0, assignee: { kind: "agent", id: agent!.id }, parentTaskId: null, dueDate: null, businessFunctionId: made.businessFunctionId }, actor(), { silentAssign: true, waitsForStage: true }),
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
    expect(await agentTasks(made)).toEqual([]);
    await settle();
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");
    expect(await agentTasks(made)).toEqual([]);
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

  it("gives the lead one task to write the plan when the last answer is saved", () => withEntry(WATCH_HELD, async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    expect((await missionTasks(made)).rows).toHaveLength(0);

    await settle();
    const { leadAgentId, rows } = await missionTasks(made);
    expect(leadAgentId).not.toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ assigneeKind: "agent", assigneeId: leadAgentId, status: "todo" });
    expect(rows[0]?.description).toContain('"What the boss told the team"');
    expectFactLines(rows[0]!.description, "writing-the-first-plan");
    // The prompt of the lead gives the id of the function. The task, which the boss reads, does not.
    expect(rows[0]?.description).not.toContain(made.businessFunctionId);
    expect(await wakesOf(rows[0]!.id)).toHaveLength(1);

    // A second start finds the function running, so the lead gets no second task.
    expect(await ctx.db.transaction((tx) => ctx.services.setup.startFunctionIfNothingOwed(tx, companyId, made.businessFunctionId))).toBe(false);
    expect((await missionTasks(made)).rows).toHaveLength(1);
  }));

  /** Two last answers at the same time start the function once. The lock on the function row orders them. */
  it("starts the function once when the last two answers arrive together", () => withEntry(WATCH_WITH_JOB, async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor());
    // Part 1: this copy of watch-competitors holds its start on one job. So the other job blocks here too, and
    // the two answers are both last.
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
    // The job that holds the start, and the optional job.
    expect(owed.map(({ request }) => request.payload.optional === true).sort()).toEqual([false, true]);
    // The answers document takes the company lock, which hides the race.
    await ctx.db.delete(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, made.pipelineId), eq(documents.key, "answers")));
    await Promise.all(owed.map(({ request }) => answerSetupRequest(ctx, companyId, request)));
    expect((await ctx.services.businessFunctions.get(companyId, made.businessFunctionId)).status).toBe("running");
    expect((await missionTasks(made)).rows).toHaveLength(1);
  }));

  /** M7: a team with no lead has nobody to write the plan. Setup still finishes, and a warning names the function. */
  it("gives no plan task to a function with no lead, and throws nothing", () => withEntry(WATCH_HELD, async () => {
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
  it("gives the lead the plan task at once when the function asks the boss nothing", async () => {
    // The same entry with nothing to ask. It keeps its key, because the skills it ships are found by the key.
    const restore = overrideTestEntry(Solution.parse({ ...WATCH_COMPETITORS, startingWork: { ...WATCH_COMPETITORS.startingWork, asks: [], connections: [] } }));
    try {
      const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {} }, actor());
      expect(await agentTasks(made)).toEqual([]);
      // No answer will come, so the lead writes the plan at once.
      const { leadAgentId, rows } = await missionTasks(made);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ assigneeId: leadAgentId, status: "todo" });
    } finally {
      restore();
    }
  });
});

/** An entry names the measures it suggests for the north star. The install declares them and sets no north star. */
describe("the measures an entry suggests for the north star", () => {
  const actor = () => ({ kind: "user" as const, id: operatorId });
  const install = (input: Partial<SolutionInstantiate> = {}) => ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, ...input }, actor());
  const withMeasures = Solution.parse({ ...WATCH_COMPETITORS, northStar: { measures: [{ key: "battlecards-published", definition: "Each card that went out to the sellers" }] } });

  it("declares the entry's measures, sets no north star, and asks nobody for it", () => withEntry(withMeasures, async () => {
    const made = await install({ answers: { "your-site": "https://example.com" } });
    const declared = await ctx.services.facts.listMeasures(companyId, made.businessFunctionId);
    expect(declared.map((measure) => measure.key)).toContain("battlecards-published");
    expect(await ctx.services.northStars.get(companyId, made.businessFunctionId)).toBeNull();
    expect(await setupRequestsOf(ctx, companyId, made.businessFunctionId)).toEqual([]);
  }));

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
  it("asks a job that blocks as a blocking task, and Search Console as an optional connect task", () => withEntry(SEO_HELD, async () => {
    const made = await install("automate-seo-strategy");
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    expect(owed.map(({ task }) => task.title).sort()).toEqual([HOLDING_JOB.title, "Connect search performance"]);
    const site = owed.find(({ task }) => task.title === HOLDING_JOB.title)!;
    expect(site.request.payload).toMatchObject({ setup: true });
    expect(site.request.payload.optional).toBeUndefined();
    const connect = owed.find(({ task }) => task.setupSlotKey === "search-console")!;
    expect(connect.request.payload).toMatchObject({ setup: true, optional: true });
  }));

  it("starts a function with a required tool at install, offers the tool as optional, and gives the lead the entry's name, the channel and what to do with it", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "", variables: {}, answers: { "your-channel": "@woodshop" } }, actor());
    expect(await statusOf(made)).toBe("running");
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    expect(owed.map(({ task, request }) => [task.setupSlotKey, request.payload.optional])).toEqual([["google", true]]);
    // The lead starts on the discovery. The plan task opens when the boss confirms the north star.
    expect(await planTasks(made)).toEqual([]);
    await confirmNorthStar(ctx, companyId, made.businessFunctionId);
    const [plan] = await planTasks(made);
    expect(plan).toMatchObject({ assigneeKind: "agent", status: "todo" });
    expect(plan!.description).toContain(`  > The boss picked the entry "Run a YouTube channel" from the catalog.\n  >\n  > The catalog describes the entry like this: "${RUN_A_YOUTUBE_CHANNEL.identity.oneLine}" These are the words of the catalog. The boss did not write them.`);
    expect(plan!.description).toContain("  > @woodshop");
    expect(plan!.description).toContain("  > What the lead does with the answer: With a channel, the lead studies the boss's own videos and numbers first.");
    expect(plan!.description).not.toMatch(/already have this account|did not say whether/);
  });

  it("makes no task for a suggested slot", async () => {
    const made = await install("automate-seo-strategy");
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.businessFunctionId, made.businessFunctionId));
    expect(rows.map((row) => row.setupSlotKey).filter((key) => key !== null)).toEqual(["search-console"]);
  });

  it("starts the SEO function when the job is done, and gives the lead the plan", () => withEntry(SEO_HELD, async () => {
    const made = await install("automate-seo-strategy");
    expect(await statusOf(made)).toBe("setting_up");
    const site = (await setupRequestsOf(ctx, companyId, made.businessFunctionId)).find(({ task }) => task.title === HOLDING_JOB.title)!;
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
    const site = owed.find(({ task }) => task.title === HOLDING_JOB.title)!;
    await answerSetupRequest(ctx, companyId, site.request, "https://example.com");
    expect(await statusOf(made)).toBe("running");
  }));

  it("starts a function at install when nothing blocks, and catches up its routines", async () => {
    // Monday 2026-11-02 at 12:00 in Chicago. The Monday 06:00 and 09:00 routines fired since this time yesterday.
    // The person who installs is in Chicago, so the routines run on Chicago time.
    await ctx.db.update(users).set({ timezone: "America/Chicago" }).where(eq(users.id, operatorId));
    const clock = instantOf({ year: 2026, month: 11, day: 2, hour: 12, minute: 0 }, "America/Chicago");
    vi.useFakeTimers({ toFake: ["Date"], now: clock });
    try {
      // The catalog's own entry: it holds nothing.
      const made = await install(WATCH_COMPETITORS.key);
      expect(await statusOf(made)).toBe("running");
      expect(await planTasks(made)).toHaveLength(1);
      // A quick question is a field of the Start form, so it is no task.
      expect(await setupRequestsOf(ctx, companyId, made.businessFunctionId)).toHaveLength(0);
      const after = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt, name: routines.name }).from(routineTriggers).innerJoin(routines, eq(routines.id, routineTriggers.routineId)).where(eq(routines.businessFunctionId, made.businessFunctionId));
      const due = after.filter((row) => row.nextDueAt !== null && row.nextDueAt.getTime() <= clock.getTime());
      expect(due.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes an optional task answered later and writes the answer, and starts nothing", () => withEntry(SEO_HELD, async () => {
    const made = await install("automate-seo-strategy");
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    await answerSetupRequest(ctx, companyId, owed.find(({ task }) => task.title === HOLDING_JOB.title)!.request, "https://example.com");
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

  it("makes a new team with the name the boss gave", async () => {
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

  it("puts the function in the existing team the boss picked", async () => {
    const sales = await install("book-qualified-meetings");
    const made = await install("automate-seo-strategy", {
      team: { kind: "existing", teamId: sales.teamId }, variables: { team_name: "Ignored" },
    });
    expect(made.teamId).toBe(sales.teamId);
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.id, (await fnOf(made.businessFunctionId)).leadAgentId!));
    expect(lead!.charter).toContain("Editor for Sales team.");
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

  it("uses the requested custom name and its collision suffix in the lead charter", async () => {
    const input = { name: "Maintain beds", want: "Plan planting.", variables: { team_name: " Gardening " } };
    for (const name of ["Gardening", "Gardening 2"]) {
      const made = await install("start-from-nothing", input);
      const team = await teamOf(made.teamId);
      expect(team.name).toBe(name);
      expect(team.slug).toBe(name.toLowerCase().replace(" ", "-"));
      const [lead] = await ctx.db.select().from(agents).where(eq(agents.id, team.leadAgentId!));
      expect(lead!.charter).toContain(`You lead ${name}.`);
      const messages = await listCommentsForTask(ctx.db, companyId, made.introductionTaskId!);
      const [subject] = await ctx.db.select().from(tasks).where(eq(tasks.id, made.introductionTaskId!));
      expect(subject!.title).toBe(`Getting started with ${name}`);
      expect(messages[0]?.body).toContain(input.want);
    }
  });

  it("uses the chosen team for both the lead and subsequent catalog hires", async () => {
    const made = await install("automate-seo-strategy", {
      name: "Search", variables: { team_name: "Ignored" }, team: { kind: "new", name: "Growth team" },
    });
    const team = await teamOf(made.teamId);
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.id, team.leadAgentId!));
    expect(lead!.charter).toContain("Editor for Growth team.");
    const writer = await ctx.services.solutions.roleHires.prepare(companyId, lead!.id, "writer");
    expect(writer.charter).toContain("Writer for Growth team.");
    expect(writer.businessFunctionId).toBe(made.businessFunctionId);
  });

  it("makes a new team for each Build your own", async () => {
    const first = await install("start-from-nothing", { want: "Sort the mail each morning." });
    const second = await install("start-from-nothing", { want: "Answer the phone." });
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
  // These read the job that holds the start, and a job that does not block.
  let restoreEntry: () => void;
  beforeEach(() => {
    restoreEntry = overrideTestEntry(WATCH_WITH_JOB);
  });
  afterEach(() => {
    restoreEntry();
  });
  const install = () => ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "", variables: {} }, { kind: "user", id: operatorId });
  const SITE = HOLDING_JOB.title;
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
    // Legacy activity used transaction time for both writes and did not record the started task ID.
    const legacy = await ctx.db.execute(sql`
      update flywheel.task_activity as answer
      set data = answer.data - 'startedTaskId', created_at = creation.created_at
      from flywheel.task_activity as creation
      where answer.task_id = ${site.task.id} and answer.kind = 'question_answered'
        and creation.task_id = (answer.data->>'startedTaskId')::uuid and creation.kind = 'created'
      returning answer.id
    `);
    expect(legacy).toHaveLength(1);
    expect((await ctx.services.interactions.outcome(companyId, site.task.id)).started?.title).toBe("Write the plan");
  });

  it("names the question the team waits for when the answer starts nothing", async () => {
    // The job blocks in this copy of the entry. It keeps its key, because its skills are found by the key.
    const restore = overrideTestEntry(Solution.parse({ ...WATCH_WITH_JOB, startingWork: { ...WATCH_WITH_JOB.startingWork, jobs: WATCH_WITH_JOB.startingWork.jobs.map((job) => ({ ...job, blocks: true })) } }));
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
      restore();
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

it("welcomes a custom team with the actual assignment before the lead starts", async () => {
  const want = "Create and maintain competitive sales battlecards for Hindsight, the agent memory product from Vectorize, against Mem0, Zep and Letta. Help our sales team answer buyer questions with current, verifiable evidence.";
  const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", {
    name: "", team: { kind: "new", name: "Competitive intelligence" }, variables: {}, want,
    additionalInstructions: "Keep the work internal. Use public research. Do not contact anyone or publish externally.",
  }, { kind: "user", id: operatorId });
  const messages = await listCommentsForTask(ctx.db, companyId, made.introductionTaskId!);
  expect(messages).toHaveLength(1);
  const intro = messages[0]!.body;
  const [subject] = await ctx.db.select().from(tasks).where(eq(tasks.id, made.introductionTaskId!));
  expect(subject!.title).toContain("Competitive intelligence");
  expect(intro).not.toContain("Competitive intelligence");
  expect(intro).toContain("competitive sales battlecards for Hindsight");
  expect(intro).toContain("Mem0, Zep and Letta");
  expect(intro).not.toContain("New team");
  expect(intro).not.toContain("Keep the work internal");
  expect(intro).toContain("plan");
});

it("keeps a long multi-line assignment brief and treats its Markdown as text", async () => {
  const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", {
    name: "", variables: {}, team: { kind: "new", name: "Operations" },
    want: "  Review the purchase orders\n![image](https://example.org/img) " + "pending review ".repeat(90),
  }, { kind: "user", id: operatorId });
  const [message] = await listCommentsForTask(ctx.db, companyId, made.introductionTaskId!);
  expect(message!.body).toContain("Review the purchase orders");
  expect(message!.body).not.toContain("![image](");
  expect(message!.body.length).toBeLessThan(700);
  expect(message!.body).not.toContain("[agent profile]");
});

it("omits the temporary team name from the introduction when no name was chosen", async () => {
  const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", {
    name: "", variables: {}, want: "Review customer feedback every Friday.",
  }, { kind: "user", id: operatorId });
  const [subject] = await ctx.db.select().from(tasks).where(eq(tasks.id, made.introductionTaskId!));
  const [message] = await listCommentsForTask(ctx.db, companyId, made.introductionTaskId!);
  expect(subject!.title).toBe("Getting started");
  expect(message!.body).not.toContain("New team");
  expect(message!.body).toContain("Review customer feedback every Friday.");
});

it.each([
  ["watch-competitors", "Generate competitive battlecards for the Hindsight sales team to help them win competitive deals against mem0, zep, and letta."],
  ["run-a-youtube-channel", "Help first-time gardeners grow vegetables on a balcony."],
])("uses the submitted brief in the %s welcome and Inbox preview when the form sends an empty want", async (key, additionalInstructions) => {
  const made = await ctx.services.solutions.instantiate(companyId, key, {
    name: "", variables: {}, want: "", answers: {}, additionalInstructions,
  }, { kind: "user", id: operatorId });
  const base = `/api/v1/companies/${companyId}/mailbox/threads`;
  const page = await (await ctx.request("GET", base)).json();
  const intro = page.items.find((item: { id: string }) => item.id === made.introductionTaskId);
  expect(intro.preview.indexOf(additionalInstructions.slice(0, 40))).toBeLessThan(30);
  expect(intro.preview).toContain(additionalInstructions.slice(0, 40));
  const thread = await (await ctx.request("GET", base + "/" + made.introductionTaskId)).json();
  expect(thread.items).toHaveLength(1);
  expect(thread.items[0].body).toContain(additionalInstructions);
  expect(thread.items[0].body).toContain("plan");
});

it("uses the catalog function when the user did not provide an assignment", async () => {
  const made = await pick();
  const [message] = await listCommentsForTask(ctx.db, companyId, made.introductionTaskId!);
  expect(message!.body).toContain("your YouTube channel");
});

it("introduces the lead in a replyable inbox subject before any run", async () => {
  const made = await pick();
  expect(made.introductionTaskId).toBeTruthy();
  const messages = await listCommentsForTask(ctx.db, companyId, made.introductionTaskId!);
  expect(messages[0]?.body).toContain("You don’t need to reply now");
  expect(messages[0]?.body).not.toContain("Hi boss");
  expect(messages[0]?.body).toContain("inbox");
  expect(messages[0]?.authorKind).toBe("agent");
  expect(messages[0]?.body).not.toContain(`[agent profile](/c/${made.organizationSlug}/agents/${messages[0]?.authorId})`);
});

it("keeps subjects separate and delivers a retried boss reply only once", async () => {
  const made = await pick();
  const base = "/api/v1/companies/" + companyId + "/mailbox/threads";
  const inbox = await ctx.request("GET", base);
  expect(inbox.status).toBe(200);
  const intro = (await inbox.json()).items.find((r: { id: string }) => r.id === made.introductionTaskId);
  expect(intro.unread).toBe(true);
  const draft = { subject: "Audience", agentId: intro.agentId, body: "Focus on founders", deliveryKey: crypto.randomUUID() };
  const sent = await ctx.request("POST", base, draft);
  expect(sent.status, await sent.clone().text()).toBe(200);
  const { id } = await sent.json();
  expect(id).not.toBe(intro.id);
  expect(await (await ctx.request("POST", base, draft)).json()).toEqual({ id });
  const reply = { body: "Founders hiring their first team", deliveryKey: crypto.randomUUID() };
  expect((await ctx.request("POST", base + "/" + id, reply)).status).toBe(200);
  expect((await ctx.request("POST", base + "/" + id, reply)).status).toBe(200);
  expect((await (await ctx.request("GET", base + "/" + id)).json()).items.map((r: { body: string }) => r.body)).toEqual([draft.body, reply.body]);
  await ctx.services.tasks.addComment(companyId, id, { body: "I’ll use that audience for the pilot." }, { kind: "agent", id: intro.agentId });
  const afterReply = (await (await ctx.request("GET", base)).json()).items.find((r: { id: string }) => r.id === id);
  expect(afterReply).toMatchObject({ subject: "Audience", unread: true, preview: "I’ll use that audience for the pilot." });
  const messages = await (await ctx.request("GET", base + "/" + id)).json();
  expect(messages.items.at(-1)).toMatchObject({ body: afterReply.preview, author: { kind: "agent", id: intro.agentId } });
});

it("delivers optional feedback once and rejects replies after the window closes", async () => {
  const made = await pick();
  const taskId = made.introductionTaskId!;
  const [intro] = await listCommentsForTask(ctx.db, companyId, taskId);
  const invite = (closesAt: string) =>
    ctx.services.interactions.ask(companyId, intro!.authorId!, taskId, null, {
      kind: "questions",
      title: "Which audience should we start with?",
      payload: {
        blocksTask: false,
        feedback: { currentCourse: "I’m planning the first video for founders.", closesAt },
        questions: [
          {
            id: "audience",
            prompt: "Would another audience be a better fit?",
            selectionMode: "single",
            required: false,
            allowOther: true,
            options: [
              { id: "yes", label: "Yes" },
              { id: "no", label: "No" },
            ],
          },
        ],
      },
    });
  const path = "/api/v1/companies/" + companyId + "/mailbox/feedback";
  const active = await invite(new Date(Date.now() + 86400000).toISOString());
  const otherBoss = crypto.randomUUID();
  const privateMail = createMailThreads(ctx.db, ctx.services.tasks);
  expect(await privateMail.list(companyId, otherBoss)).toEqual([]);
  await expect(privateMail.messages(companyId, otherBoss, taskId)).rejects.toThrow("Conversation not found");
  await expect(privateMail.reply(companyId, otherBoss, taskId, { body: "Private reply", deliveryKey: crypto.randomUUID() })).rejects.toThrow("Conversation not found");
  const feedback = createMailFeedback(ctx.db, ctx.services.tasks);
  expect((await feedback.list(companyId, otherBoss)).map((item) => item.id)).not.toContain(active.id);
  await expect(feedback.respond(companyId, otherBoss, active.id, "Other recipient")).rejects.toThrow("Feedback invitation not found");

  const read = async () => {
    const response = await ctx.request("GET", path);
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()).items as Array<{ id: string; outcome: string | null }>;
  };
  expect(await read()).toContainEqual(expect.objectContaining({ id: active.id, outcome: null }));
  const answers = await Promise.all([1, 2].map(() => ctx.request("POST", path + "/" + active.id, { body: "Start with first-time founders." })));
  for (const answer of answers) expect(answer.status, await answer.clone().text()).toBe(204);
  expect((await listCommentsForTask(ctx.db, companyId, taskId)).filter((c) => c.body === "Start with first-time founders.")).toHaveLength(1);
  const expired = await invite(new Date(Date.now() - 60000).toISOString());
  expect((await ctx.request("POST", path + "/" + expired.id, { body: "Late answer" })).status).toBe(409);
  const dismiss = await invite(new Date(Date.now() + 86400000).toISOString());
  expect((await ctx.request("POST", path + "/" + dismiss.id, { body: null })).status).toBe(204);
  expect(await read()).toContainEqual(expect.objectContaining({ id: dismiss.id, outcome: "dismissed" }));
});

it("returns the original catalog introduction after a retried start", async () => {
  const input = { name: "Channel", variables: { team_name: "Studio" }, deliveryKey: crypto.randomUUID() };
  const start = () => ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", input, { kind: "user", id: operatorId });
  const [first, second] = await Promise.all([start(), start()]);
  expect(second).toEqual(first);
  expect(await listCommentsForTask(ctx.db, companyId, first.introductionTaskId!)).toHaveLength(1);
});

it("checks single-owner eligibility by declarations, including the number of lead instances", async () => {
  const { supportsAssignmentDelivery } = await import("../../src/services/single-owner");
  const blank = findSolution("start-from-nothing")!;
  const custom = { ...blank, key: "internal-brief" };
  expect(supportsAssignmentDelivery(custom)).toBe(true);
  const lead = custom.roles[0]!;
  expect(supportsAssignmentDelivery({ ...custom, roles: [{ ...lead, count: 2, models: [...lead.models, ...lead.models] }] })).toBe(false);
});

it("saves separate inbox results on the team without dispatching more production tasks", async () => {
  const { mkdir, writeFile, realpath, rm, symlink, mkdtemp } = await import("node:fs/promises");
  const { agentWorkDir } = await import("../../src/runtime/workdir");
  const root = await mkdtemp((await import("node:os")).tmpdir() + "/inbox-results-");
  const instanceDir = root + "/alias";
  await mkdir(root + "/actual");
  await symlink(root + "/actual", instanceDir);
  const lab = await createTestContext({ instanceDir }, { databaseSuffix: "inboxresults" });
  try {
    const company = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(
      company.id,
      "start-from-nothing",
      {
        want: "Prepare a field kit for new technicians.",
        name: "Field onboarding",
        variables: {},
      },
      { kind: "user", id: lab.operator.id },
    );
    const agentId = made.agentIds[0]!;
    const { id: taskId } = await lab.services.mail.compose(company.id, lab.operator.id, {
      agentId,
      subject: "Extra references",
      body: "Save a checklist and a printable map.",
      deliveryKey: newId(),
    });
    const [mail] = await lab.db.select().from(tasks).where(eq(tasks.id, taskId));
    const [initial] = await lab.db.select().from(tasks).where(eq(tasks.id, made.taskIds[0]!));
    expect.soft(mail!.issuingNamespaceId).toBe(initial!.issuingNamespaceId);
    expect(mail!.workProductId).toBeNull();
    const key = await lab.services.keys.issueForAgent(company.id, agentId, "test", "standing");
    const headers = boundAgent(key.token, (await startRun(lab, company.id, agentId, taskId)).id);
    const extra = {
      additionalResult: true,
      title: "Safety checklist",
      body: "Bring boots.",
      note: "Ready",
      operationId: newId(),
      baseRevisionId: null,
    };
    const write = () => lab.request("PUT", "/api/v1/agents/me/deliverable", extra, headers);
    const response = await write();
    expect.soft(response.status, await response.clone().text()).toBe(200);
    const created = await lab.request(
      "POST",
      "/api/v1/agents/me/work-products",
      {
        functionId: made.businessFunctionId,
        title: "Site map",
        fields: {},
      },
      headers,
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const workProductId = (await created.json()).id;
    const other = await lab.services.mail.compose(company.id, lab.operator.id, {
      agentId, subject: "Other thread", body: "Prepare a separate checklist.", deliveryKey: newId(),
    });
    const outsider = boundAgent(key.token, (await startRun(lab, company.id, agentId, other.id)).id);
    const path = "/api/v1/agents/me/deliverable?workProductId=" + (await response.json()).workProductId;
    expect((await lab.request("GET", path, undefined, headers)).status).toBe(200);
    expect.soft((await lab.request("GET", path, undefined, outsider)).status).toBe(404);
    const productPath = "/api/v1/agents/me/work-products/" + workProductId;
    expect.soft((await lab.request("GET", productPath, undefined, outsider)).status).toBe(404);
    expect.soft((await lab.request("PATCH", productPath, { title: "Wrong thread" }, outsider)).status).toBe(404);
    const foreignWrite = await lab.request("PUT", "/api/v1/agents/me/deliverable",
      { workProductId, body: "Wrong thread", note: "Draft", operationId: newId(), baseRevisionId: null }, outsider);
    expect(foreignWrite.status).toBe(404);
    const dir = agentWorkDir({ instanceDir, companyId: company.id, taskId });
    await mkdir(dir, { recursive: true });
    try {
      await writeFile(dir + "/map.html", "<!doctype html><h1>Site map</h1>");
      const upload = await lab.request(
        "POST",
        "/api/v1/agents/me/artifacts",
        {
          title: "Site map",
          workProductId,
          deliverable: true,
          path: await realpath(dir + "/map.html"),
          baseRevisionId: null,
          operationId: newId(),
          text: "Printable site map",
        },
        headers,
      );
      expect(upload.status, await upload.clone().text()).toBe(201);
      const { asset } = await upload.json();
      const download = await lab.app.request("/api/v1/assets/" + asset.id + "/content");
      expect(download.headers.get("content-disposition")).toContain("attachment");
      expect(await download.text()).toBe("<!doctype html><h1>Site map</h1>");
      expect(asset).toMatchObject({ filename: "map.html", contentType: "application/octet-stream" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    expect((await write()).status).toBe(200);
    const results = await lab.db.select().from(workProducts).where(eq(workProducts.createdByTaskId, taskId));
    expect(results).toHaveLength(2);
    const library = await lab.services.workProducts.list(company.id, { library: true, functionId: made.businessFunctionId, limit: 20 });
    expect(library.items.map((item) => item.id).sort()).toEqual(results.map((r) => r.id).sort());
    for (const result of results) {
      expect(await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, result.id))).toMatchObject([
        { terminalOutcome: "completed" },
      ]);
    }
    for (const result of results)
      expect(result).toMatchObject({ closedAt: expect.any(Date), approvedRevisionId: expect.any(String), sentOutAt: null });
    expect(
      (await lab.db.select().from(tasks).where(eq(tasks.companyId, company.id))).filter(
        (t) => results.some((w) => w.id === t.workProductId) && t.workProductStageId,
      ),
    ).toHaveLength(0);
  } finally {
    await lab.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("a specialist saves independent results on a delegated task and completion pins the revisions", async () => {
  const lab = await createTestContext({}, { databaseSuffix: "delegatedresults" });
  try {
    const company = await createCompany(lab);
    const actor = { kind: "user" as const, id: lab.operator.id };
    const made = await lab.services.solutions.instantiate(company.id, "start-from-nothing",
      { want: "Prepare a field kit for new technicians.", name: "Field onboarding", variables: {} }, actor);
    const author = await hireAgent(lab, company.id, { name: "Technician", title: "Technician", teamId: made.teamId });
    await lab.db.update(agents).set({ teamId: made.teamId }).where(eq(agents.id, author.id));
    const job = await createTask(lab, company.id, { title: "Field kit", status: "in_progress", resultAudience: "recipient",
      parentTaskId: made.taskIds[0], businessFunctionId: made.businessFunctionId, assignee: { kind: "agent", id: author.id } });
    const reassign = (id: string) => lab.services.tasks.patch(company.id, job.id, { assignee: { kind: "agent", id } }, actor);
    await reassign(made.agentIds[0]!);
    await reassign(author.id);
    const headers = boundAgent(author.apiKey.token, (await startRun(lab, company.id, author.id, job.id)).id);
    const search = () => lab.request("POST", "/api/v1/agents/me/similar-work", { description: "field safety training" }, headers);
    expect((await search()).status).toBe(403);
    await lab.db.update(tasks).set({ createdByKind: "agent", createdById: made.agentIds[0]! }).where(eq(tasks.id, job.id));
    const matches = await search();
    expect(matches.status, await matches.clone().text()).toBe(200);
    const read = () => lab.db.select().from(workProducts).where(eq(workProducts.createdByTaskId, job.id));
    for (const title of ["Site map", "Safety checklist"]) {
      const input = { additionalResult: true, title, body: "Check the gate.", note: "Draft", operationId: newId(), baseRevisionId: null };
      const write = () => lab.request("PUT", "/api/v1/agents/me/deliverable", input, headers);
      const result = await write();
      expect(result.status, await result.clone().text()).toBe(200);
      expect((await write()).status).toBe(200);
      const implicit = await lab.request("GET", "/api/v1/agents/me/deliverable", undefined, headers);
      const results = await read();
      if (results.length === 1) {
        expect(implicit.status).toBe(200);
        expect(await implicit.json()).toMatchObject({ workProductId: results[0]!.id, producerTaskId: job.id });
      } else {
        expect(implicit.status).toBe(400);
      }
    }
    expect(await read()).toHaveLength(2);
    expect((await read()).every(x => !x.closedAt)).toBe(true);
    const memory = (id: string) => lab.request("GET", "/api/v1/agents/me/similar-work/" + id + "/context", undefined, headers);
    const own = await memory((await read())[0]!.id);
    expect(own.status, await own.clone().text()).toBe(200);
    expect((await memory(newId())).status).toBe(403);
    const { readDashboardLifecycle } = await import("../../src/services/function-dashboard");
    await lab.db.update(tasks).set({ status: "blocked", blockedReasonCode: "dependency" }).where(eq(tasks.id, made.taskIds[0]!));
    const dashboard = () => readDashboardLifecycle(lab.db, company.id, made.businessFunctionId);
    expect((await dashboard()).delivery).toMatchObject({ phase: "working", outputs: [
      { title: "Site map" }, { title: "Safety checklist" },
    ] });
    const board = await lab.services.workProducts.list(company.id, { functionId: made.businessFunctionId, limit: 20 });
    expect(board.items.map(item => item.workingNow?.agent.id)).toEqual([author.id, author.id]);
    await lab.db.update(tasks).set({ blockedReasonCode: "deferred" }).where(eq(tasks.id, made.taskIds[0]!));
    expect((await dashboard()).delivery?.phase).toBe("blocked");
    await lab.services.tasks.patch(company.id, job.id, { status: "done" }, actor);
    const saved = await read();
    expect(saved.every(x => x.closedAt && !x.sentOutAt && x.approvedRevisionId)).toBe(true);
    expect(saved.every(x => !x.firstDeliveredAt)).toBe(true);
    expect(await lab.db.select().from(workProductLookbacks).where(inArray(workProductLookbacks.workProductId, saved.map(x => x.id)))).toHaveLength(0);
    expect((await lab.services.workProducts.list(company.id, { library: true, limit: 10 })).items).toHaveLength(0);
    const lead = made.agentIds[0]!, parentId = made.taskIds[0]!;
    const leadKey = await lab.services.keys.issueForAgent(company.id, lead, "test", "standing");
    await lab.db.update(tasks).set({status:"in_progress",blockedReasonCode:null}).where(eq(tasks.id,parentId));
    const session = async (agent = lead, taskId = parentId, token = leadKey.token) => {
      const run = await startRun(lab, company.id, agent, taskId);
      return {
        end: () => finishRun(lab, run.id),
        send: async (body: Record<string, unknown>, status = 200) => {
          const res = await lab.request("POST", "/api/v1/agents/me/assignment-delivery", body, boundAgent(token, run.id));
          expect(res.status, await res.clone().text()).toBe(status);
          return res.json();
        }
      };
    };
    const missing = await createTask(lab, company.id, {title:"Supply manifest", parentTaskId:parentId,
      resultAudience:"recipient", returnMode:"record", businessFunctionId:made.businessFunctionId});
    const owner = await session();
    const spec = { version: 1, responsibility: {kind:"bounded" as const}, outcome: "Equip technicians", recipient: "Technicians", intendedUse: "Field safety",
      agentIds: [author.id], outputs: [] };
    await owner.send({ action:"set_delivery_spec", spec, operationId:newId(),baseRevisionId:null,reason:"Field kit" });
    await expect(lab.services.tasks.patch(company.id, parentId, { assignee: { kind: "agent", id: author.id } }, actor))
      .rejects.toThrow(/worker/);
    const request = { action: "request_delivery_review" };
    await owner.send(request,409);
    await lab.services.tasks.patch(company.id, missing.id, {status:"cancelled"}, actor);
    await owner.send(request);
    await owner.end();
    const reviewer = await session();
    const accept = { action:"record_delivery_review", reviewedKind:"bounded", decision:"accept", requirements:["outputs","team"], assessment:"Read both kit items." };
    const home = await (await import("../../src/services/function-dashboard")).readDashboardLifecycle(lab.db,company.id,made.businessFunctionId);
    expect(home.delivery?.outputs.map(o=>o.workProductId).sort()).toEqual(saved.map(w=>w.id).sort());
    const {items} = await reviewer.send({action:"read_delivery"});
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.reference).toBe(true);
      await reviewer.send(accept,409);
      await reviewer.send({action:"read_delivery",key:item.key});
    }
    await reviewer.send(accept);
    await reviewer.end();
    const first = saved[0]!;
    const correction = { workProductId: first.id, title: "Two entrances", baseRevisionId: first.approvedRevisionId,
      operationId: newId(), body: "Check both gates.", note: "Include the second entrance." };
    const revise = (key: Record<string, string>) => lab.request("PUT", "/api/v1/agents/me/deliverable", correction, key);
    const rejected = await revise(headers);
    expect(rejected.status).toBe(403);
    expect(await rejected.json()).toMatchObject({ error: { code: "run_not_active" } });
    await lab.services.tasks.patch(company.id, job.id, { status: "todo" }, actor);
    await lab.services.tasks.patch(company.id, job.id, { status: "in_progress" }, actor);
    const correctionHeaders = boundAgent(author.apiKey.token, (await startRun(lab, company.id, author.id, job.id)).id);
    const corrected = await revise(correctionHeaders);
    expect(corrected.status, await corrected.clone().text()).toBe(200);
    const updatedResult = await corrected.json();
    expect(updatedResult).toMatchObject({ workProductTitle: correction.title, deliverable: { title: correction.title } });
    const version = updatedResult.bodyRevisionId;
    expect(version).not.toBe(first.approvedRevisionId);
    expect((await revise(correctionHeaders)).status).toBe(200);
    const reader = await startRun(lab, company.id, lead, parentId);
    const pinned = (suffix = "") => lab.request("GET", "/api/v1/agents/me/deliverable?workProductId=" + first.id + suffix,
      undefined, boundAgent(leadKey.token, reader.id));
    expect.soft(await (await pinned()).json()).toMatchObject({
      bodyRevisionId: first.approvedRevisionId,
      deliverable: { body: "Check the gate.", revisions: [{ id: first.approvedRevisionId }] },
    });
    const detail = await lab.request("GET", "/api/v1/agents/me/work-products/" + first.id,
      undefined, boundAgent(leadKey.token, reader.id));
    expect.soft((await detail.json()).deliverable.body).toBe("Check the gate.");
    expect((await pinned("&revision=2")).status).toBe(404);
    await finishRun(lab, reader.id);
    expect((await read()).find(w => w.id === first.id)?.approvedRevisionId).toBe(first.approvedRevisionId);
    await lab.services.tasks.patch(company.id, job.id, { status: "done" }, actor);
    expect(await read()).toHaveLength(2);
    expect((await read()).find(w => w.id === first.id)).toMatchObject({ approvedRevisionId: version, sentOutAt: null });
    const { workProductMemoryCases: cases } = await import("@hindsightai/db");
    const { isWorkMemoryCurrent } = await import("../../src/services/work-product-memory");
    const accounts = await lab.db.select().from(cases).where(eq(cases.workProductId, first.id));
    expect(accounts.length).toBeGreaterThan(0);
    for (const account of accounts) expect(await isWorkMemoryCurrent(lab.db, account)).toBe(true);
    const { captureLookbackWithin } = await import("../../src/services/work-product-lookbacks");
    expect(await lab.db.transaction(tx => captureLookbackWithin(tx, first))).toBe(false);
    const finish = () => lab.db.transaction(tx => lab.services.tasks.doneWithin(tx, company.id, parentId, "Ready", {kind:"agent",id:lead}));
    await expect(finish()).rejects.toThrow(/changed/i);
    const resubmit = await session();
    await resubmit.send(request);
    await resubmit.end();
    const check = await session();
    for (const item of items) await check.send({action:"read_delivery",key:item.key});
    await check.send(accept);
    await check.end();
    await finish();
    const receipts = await lab.db.select().from(workProductLookbacks).where(inArray(workProductLookbacks.workProductId, saved.map(x => x.id)));
    expect(receipts).toHaveLength(2);
    const { lookbackEvidence } = await import("../../src/services/work-product-lookbacks");
    expect((await lookbackEvidence(lab.db, receipts[0]!)).sourceRefs).toContain("task:" + job.id);
    expect((await read()).find(w => w.id === first.id)?.firstDeliveredRevisionId).toBe(version);
    const [thread] = await lab.db.select().from(inboxSubjects).where(eq(inboxSubjects.assignmentId, parentId));
    const receiptsForThread = async () => (await lab.db.select().from(taskComments).where(eq(taskComments.taskId, thread!.taskId)))
      .flatMap(row => row.deliveredWork ? [row.deliveredWork] : []);
    const links = await receiptsForThread();
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveLength(2);
    expect(links[0]).toContainEqual(expect.objectContaining({ workProductId: first.id, revisionId: version, title: correction.title }));
    await lab.services.tasks.patch(company.id, job.id, {status:"todo", parentTaskId:null, returnMode:"record"}, actor);
    await lab.services.tasks.patch(company.id, job.id, {status:"in_progress"}, actor);
    expect((await dashboard()).delivery?.identifier).toBe(job.identifier);
    await expect(reassign(lead)).rejects.toThrow(/worker/);
    const specialist = () => session(author.id, job.id, author.apiKey.token);
    const edit = await specialist();
    // Detaching a specialist task does not turn it into a new commission.
    const detached = await edit.send({action:"read_delivery"});
    expect(detached.responsibilityVersion).toBeNull();
    const children = detached.items;
    const outputs = children.map((i: {key:string; title:string}) => ({key:i.key,title:i.title,purpose:"Field use",completionCriteria:["Both exits"]}));
    const key = children.find((i: {workProductId:string}) => i.workProductId === first.id).key;
    const retitled = "North and south exits";
    outputs.find((o: { key: string }) => o.key === key).title = retitled;
    await edit.send({action:"save_work_product",key,title:retitled,baseRevisionId:version,operationId:newId(),
      initialSpec:{version:1,outcome:spec.outcome,recipient:spec.recipient,intendedUse:spec.intendedUse,outputs},body:"Use the north and south exits.",note:"Name exits."});
    await edit.send(request);
    await edit.end();
    expect(await receiptsForThread()).toEqual(links);
    const verify = await specialist();
    for (const item of children) await verify.send({action:"read_delivery",key:item.key});
    await verify.send({action:"record_delivery_review",decision:"accept",assessment:accept.assessment,requirements:["outputs"]});
    await verify.end();
    await lab.services.tasks.patch(company.id,job.id,{status:"done"},actor);
    const updatedLinks = await receiptsForThread();
    expect(updatedLinks).toHaveLength(2);
    expect(updatedLinks).toContainEqual(links[0]);
    expect(updatedLinks).toContainEqual([expect.objectContaining({workProductId:first.id,title:retitled,revisionId:expect.not.stringMatching(version)})]);
    expect((await lab.services.tasks.get(company.id,parentId)).status).toBe("done");
  } finally { await lab.close(); }
});
