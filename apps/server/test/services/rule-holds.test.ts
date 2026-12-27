import { videoFixture } from "../support/media-fixture";
import { and, eq } from "drizzle-orm";
import { newId } from "@hindsightai/db";
import { agents, requestThreads, requestThreadAttempts, workProducts, workProductActivity, agentWakeupRequests, artifacts, businessFunctions, companies, deliverableTypes, rules, taskActivity, taskComments, taskInteractions, toolPermissions } from "@hindsightai/db";
import { PACING_DEFAULTS, RULE_CANNOT_ALLOW_A_TOOL, SERVER_HELD_ACTS, type Rule, type RuleSetting, type Task } from "@hindsightai/shared";
import { deliverableBase, aConnection, aWorkProduct, aWrittenTask, asAgent, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, finishRun, hireAgent, stagesForType, startRun, writeNextTask } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import * as rulesRepo from "../../src/repos/rules";
import type { ToolPermissionRow } from "../../src/repos/tool-permissions";
import { listOverdueRuleRequests } from "../../src/repos/interactions";
import { workProductOfTask } from "../../src/repos/function-of-task";
import { RULE_CHANGED, RULE_REMOVED } from "../../src/services/rules";
import { NEW_ACT, QUIET_DAYS_AFTER_AN_OFFER_30, createRuleHoldService, dropTakenAllows, giveBackPlace, holdsToolCall, offerFor, positionOf, recordDecisionWithin } from "../../src/services/rule-holds";

/**
 * A rule holds a deliverable.
 *
 * Three questions. What the rule answers an act path. What the server does to an agent that sends out a
 * deliverable a rule holds. And what a person's decision, or no decision, does next.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let operatorId: string;

beforeAll(async () => {
  // Its own database: a pick is one transaction of some forty statements and holds the company row lock across
  // every one of them. A suite sharing the database would stall on its own truncate while that lock is held.
  ctx = await createTestContext({}, { databaseSuffix: "rule_holds" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
  operatorId = ctx.operator.id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const approveShown = async (requestId: string, body: Record<string, unknown> = {}) => {
  const [source] = await ctx.db.select({ payload: taskInteractions.payload }).from(taskInteractions).where(eq(taskInteractions.id, requestId));
  return ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {
    ...body, ...(source?.payload.revisionId ? { shownRevision: source.payload.revisionId } : {}),
  });
};


/** The default count of clean approvals before an offer. A function or the organization can set another. */
const CLEAN = PACING_DEFAULTS.cleanApprovalsBeforeOffer;
const person = () => ({ kind: "user" as const, id: operatorId });

/** The words the server uses for the act. The type's label names the deliverable. */
const SEND_OUT = "Send out the short video";
const HOLD_EVERY_ONE = "Hold every short video for my approval before it goes out.";

/** The agent that owns the Make stage of the channel `theChannel` made last. */
let maker: { id: string; apiKey: { token: string } };

/**
 * The channel, with the one type a short video is. A short video is a deliverable.
 *
 * Spec 2026-11-03: the type has two stages. Make, owned by the Maker, then Published. The done of the Make task
 * sends the video out, so that done is the one a rule holds.
 */
async function theChannel(name = "Example channel", slug = "example-channel") {
  const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, {
    teamId,
    name,
    slug,
    traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
    deliverableTypes: [{ key: "short-video", label: "Short video", completedBy: "publish", isDeliverable: true, fields: [] }],
  });
  const typeId = made.deliverableTypes[0]!.id;
  maker = (await hireAgent(ctx, companyId, { role: "designer", name: "Maker" })) as typeof maker;
  await ctx.db.update(agents).set({ teamId }).where(eq(agents.id, maker.id));
  await stagesForType(ctx, companyId, typeId, [{ key: "make", name: "Make", ownerAgentId: maker.id }, { key: "published", name: "Published" }]);
  return { functionId: made.id, typeId };
}

/** One video: a work product in Make. Answers the Make task, whose done sends the video out. */
async function aVideo(functionId: string, typeId: string, title = "Why bridges stand up"): Promise<Task> {
  const { task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title });
  if (!task) throw new Error("the Make stage opened no task");
  await ctx.services.documents.create(companyId, { ownerKind: "work_product", ownerId: task.workProductId!, key: "deliverable", title, body: "Final copy" }, person());
  return task;
}

/** An agent with a key, which is the only caller a rule holds. */
async function aPublisher(): Promise<Record<string, string>> {
  const agent = (await hireAgent(ctx, companyId, { role: "designer", name: "Publisher" })) as { apiKey: { token: string } };
  return asAgent(agent.apiKey.token);
}

/** A person writes the rule that holds the deliverable. */
const writeHold = (functionId: string | null, setting: RuleSetting | null = null, text = HOLD_EVERY_ONE) =>
  ctx.services.rules.create(companyId, { businessFunctionId: functionId, text, act: "send_out_deliverable", setting }, person());

const currentRule = async (functionId: string): Promise<Rule> => {
  const found = (await ctx.services.rules.list(companyId, functionId)).find((rule) => rule.act === "send_out_deliverable");
  if (!found) throw new Error("no rule holds the deliverable");
  return found;
};

const pickTheChannel = () =>
  ctx.services.solutions.instantiate(
    companyId,
    "run-a-youtube-channel",
    { name: "Example channel", want: "Produce a video each week.", variables: { team_name: "Media Network", handle: "@examplechannel", subject: "how things work", format: "one format", goal: "a steady audience" } },
    person(),
  );

/** One video task, in the function of its type. */
const aVideoTask = async (typeId: string, title = "Why bridges stand up") => {
  const [type] = await ctx.db.select({ functionId: deliverableTypes.businessFunctionId }).from(deliverableTypes).where(eq(deliverableTypes.id, typeId));
  return aVideo(type!.functionId, typeId, title);
};

/** The agent marks the task done, which sends a deliverable out. */
const done = (taskId: string, key: Record<string, string>, body: Record<string, unknown> = {}) => ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "done", ...body }, key);

describe("where a deliverable sits", () => {
  /** The count is of deliverables, so tasks filed only to move the identifier do not move it. */
  it("counts the deliverables of its type that went out or were held, and no other task", async () => {
    const { functionId, typeId } = await theChannel();
    const first = await aVideo(functionId, typeId, "Video 1");
    expect(await positionOf(ctx.db, companyId, first)).toBe(1);
    for (let i = 0; i < 4; i += 1) {
      const filler = await ctx.request("POST", `${base()}/tasks`, { title: `Filler ${i}`, businessFunctionId: functionId });
      await ctx.request("PATCH", `${base()}/tasks/${(await filler.json()).id}`, { status: "done" });
    }
    // An open video that has not gone out does not count either.
    await aVideo(functionId, typeId, "Video draft");
    expect(await positionOf(ctx.db, companyId, first)).toBe(1);
    await ctx.request("PATCH", `${base()}/tasks/${first.id}`, { status: "done" });
    const second = await aVideo(functionId, typeId, "Video 2");
    expect(await positionOf(ctx.db, companyId, second)).toBe(2);
    expect(await positionOf(ctx.db, companyId, { id: second.id, businessFunctionId: functionId, workProductId: null })).toBeNull();
  });
});

describe("picking a solution", () => {
  it("writes one rule that holds every video, with a count of zero and no offer", async () => {
    const made = await pickTheChannel();
    const holds = (await ctx.services.rules.list(companyId, made.businessFunctionId)).filter((rule) => rule.act === "send_out_deliverable");
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({ source: "entry", status: "active", setting: null, cleanInARow: 0, changesAsked: 0, lastOfferedAt: null, offers: [] });
  });
});

describe("what the rule answers", () => {
  it("allows with no rule, waits on every one, and allows again once the boss drops the rule", async () => {
    const { functionId, typeId } = await theChannel();
    const video = await aVideo(functionId, typeId);
    expect(await ctx.services.ruleHolds.check(companyId, functionId, video.id)).toBe("allow");
    const rule = await writeHold(functionId);
    expect(await ctx.services.ruleHolds.check(companyId, functionId, video.id)).toBe("wait");
    await ctx.services.rules.drop(companyId, rule.id, person());
    expect(await ctx.services.ruleHolds.check(companyId, functionId, video.id)).toBe("allow");
  });

  it("lets four of five through on a sample of one in five, and waits on the fifth", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId, { sampleOneIn: 5 }, "Hold one short video in five for my approval before it goes out.");
    const answers: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const video = await aVideo(functionId, typeId, `Video ${i}`);
      expect(await positionOf(ctx.db, companyId, video)).toBe(i);
      answers.push(await ctx.services.ruleHolds.check(companyId, functionId, video.id));
      // The person sends it out, so the next video is the next one in the count.
      await ctx.request("PATCH", `${base()}/tasks/${video.id}`, { status: "done" });
    }
    expect(answers).toEqual(["sample_allow", "sample_allow", "sample_allow", "sample_allow", "wait"]);
  });

  /** A sample that cannot place the task has to ask. The alternative lets every act through. */
  it("waits on a sample with no task to place", async () => {
    const { functionId } = await theChannel();
    await writeHold(functionId, { sampleOneIn: 5 });
    expect(await ctx.services.ruleHolds.check(companyId, functionId, null)).toBe("wait");
  });

  it("holds with a rule for every team, and the stricter of two rules wins", async () => {
    const { functionId, typeId } = await theChannel();
    const video = await aVideo(functionId, typeId, "Video 1");
    await writeHold(functionId, { sampleOneIn: 5 });
    expect(await ctx.services.ruleHolds.check(companyId, functionId, video.id)).toBe("sample_allow");
    await writeHold(null);
    expect(await ctx.services.ruleHolds.check(companyId, functionId, video.id)).toBe("wait");
  });

  /** A proposal waits for a person. Until a person accepts it, no agent obeys it. */
  it("does not hold with a rule an agent proposed and nobody accepted", async () => {
    const { functionId, typeId } = await theChannel();
    const video = await aVideo(functionId, typeId);
    const agent = (await hireAgent(ctx, companyId, { role: "designer", name: "Proposer" })) as { id: string };
    await ctx.services.rules.propose(companyId, { businessFunctionId: functionId, text: HOLD_EVERY_ONE, act: "send_out_deliverable", reason: "The last video had a typo." }, { kind: "agent", id: agent.id }, null);
    expect(await ctx.services.ruleHolds.check(companyId, functionId, video.id)).toBe("allow");
  });
});

/**
 * When the product offers to change the rule to a sample.
 *
 * The offer reads the record and answers what to offer. It writes nothing. A person changes the rule, and
 * nothing else does.
 */
describe("the offer to hold a sample", () => {
  const at = "2026-10-29T12:00:00.000Z";
  const day = 24 * 60 * 60 * 1000;

  const record = (over: Partial<rulesRepo.RuleRecord> = {}): rulesRepo.RuleRecord => ({
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f01",
    companyId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f03",
    businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f02",
    text: HOLD_EVERY_ONE,
    reason: null,
    act: "send_out_deliverable",
    setting: null,
    effect: "hold",
    tool: null,
    source: "entry",
    status: "active",
    cleanInARow: CLEAN,
    changesAsked: 0,
    lastOfferedAt: null,
    stageKey: null,
    roleKey: null,
    checkQuestion: null,
    replacesRuleId: null,
    retiredAt: null,
    createdBy: { kind: "user", id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f04" },
    createdAt: at,
    updatedAt: at,
    ...over,
  });
  const SAMPLE = { kind: "sample", setting: { sampleOneIn: 5 } };
  const STOP = { kind: "stop" };

  /** Part 1, Task 9: spec 7.5. The offer comes after 5 clean approvals in a row. */
  it("offers after 5 clean approvals in a row", () => {
    expect(CLEAN).toBe(5);
  });

  it("offers a sample of one in five and to stop asking once the count reaches the threshold, and nothing below it", () => {
    expect(offerFor(record(), CLEAN)).toEqual([SAMPLE, STOP]);
    expect(offerFor(record({ cleanInARow: CLEAN - 1 }), CLEAN)).toEqual([]);
    // A rule on a sample already holds a sample. Only the stop is left to offer.
    expect(offerFor(record({ setting: { sampleOneIn: 5 } }), CLEAN)).toEqual([STOP]);
    // The offer keeps the other parts of the setting.
    expect(offerFor(record({ setting: { publishAfterHours: 24 } }), CLEAN)).toEqual([{ kind: "sample", setting: { publishAfterHours: 24, sampleOneIn: 5 } }, STOP]);
  });

  /** Part E2: every hold offers to stop asking. Only a deliverable also offers a sample. */
  it("offers to stop on every act the server holds, and a sample only on a deliverable", () => {
    for (const act of SERVER_HELD_ACTS) {
      const sequence = act === "send_out_deliverable";
      expect(offerFor(record({ act }), CLEAN), act).toEqual(sequence ? [SAMPLE, STOP] : [STOP]);
    }
  });

  it("offers to allow the tool of the last approval on a tool-call hold", () => {
    const tool = { applicationKey: "notion", connectionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f05", toolName: "delete_page" };
    const lastApprovedTool = { tool, text: "The team may use Delete page in Notion without asking." };
    expect(offerFor({ ...record({ act: "delete_outside" }), lastApprovedTool }, CLEAN)).toEqual([{ kind: "allow_tool", ...lastApprovedTool }, STOP]);
    expect(offerFor({ ...record({ act: "new_kind_of_act" }), lastApprovedTool }, CLEAN)).toEqual([{ kind: "allow_tool", ...lastApprovedTool }, STOP]);
    // The last approval named no tool a rule can allow.
    expect(offerFor({ ...record({ act: "delete_outside" }), lastApprovedTool: null }, CLEAN)).toEqual([STOP]);
  });

  /** Part E3 and Task A5: a person who already set the tool to Allow is not asked to allow it again. */
  it("drops the offer to allow a tool that the boss's Allow row in the scope of the hold already allows", () => {
    const tool = { applicationKey: "notion", connectionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f05", toolName: "delete_page" };
    const hold: Rule = { ...record({ act: "delete_outside" }), offers: [{ kind: "allow_tool", tool, text: "The team may use Delete page in Notion without asking." }, { kind: "stop" }], offer: null };
    const row = (over: Partial<ToolPermissionRow>): ToolPermissionRow => ({
      id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f10",
      companyId: hold.companyId,
      businessFunctionId: hold.businessFunctionId,
      connectionId: tool.connectionId,
      toolName: tool.toolName,
      permission: "allow",
      setByKind: "person",
      setById: null,
      createdAt: new Date(at),
      updatedAt: new Date(at),
      ...over,
    });
    expect(dropTakenAllows(hold, []).offers).toEqual(hold.offers);
    expect(dropTakenAllows(hold, [row({})]).offers).toEqual([STOP]);
    // A row for every team and a row for every tool of the connection allow the tool too.
    expect(dropTakenAllows(hold, [row({ businessFunctionId: null })]).offers).toEqual([STOP]);
    expect(dropTakenAllows(hold, [row({ toolName: "*" })]).offers).toEqual([STOP]);
    // A row of another function, another tool, another connection, or a row that asks does not allow it.
    expect(dropTakenAllows(hold, [row({ businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f09" })]).offers).toEqual(hold.offers);
    expect(dropTakenAllows(hold, [row({ toolName: "create_page" })]).offers).toEqual(hold.offers);
    expect(dropTakenAllows(hold, [row({ connectionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f11" })]).offers).toEqual(hold.offers);
    expect(dropTakenAllows(hold, [row({ permission: "ask" })]).offers).toEqual(hold.offers);
    // An Off row for every team wins over the team's Allow row, so the tool is not allowed.
    expect(dropTakenAllows(hold, [row({}), row({ businessFunctionId: null, permission: "off" })]).offers).toEqual(hold.offers);
    // An organization rule reads only the rows for every team.
    const everyTeam: Rule = { ...hold, businessFunctionId: null };
    expect(dropTakenAllows(everyTeam, [row({})]).offers).toEqual(everyTeam.offers);
    expect(dropTakenAllows(everyTeam, [row({ businessFunctionId: null })]).offers).toEqual([STOP]);
  });

  it("offers nothing on a rule the server does not hold, an allow rule, or a rule that is not active", () => {
    expect(offerFor(record({ act: "spend" }), CLEAN)).toEqual([]);
    expect(offerFor(record({ act: null }), CLEAN)).toEqual([]);
    expect(offerFor(record({ act: null, effect: "allow", tool: { applicationKey: "notion", connectionId: null, toolName: null } }), CLEAN)).toEqual([]);
    expect(offerFor(record({ status: "proposed" }), CLEAN)).toEqual([]);
    expect(offerFor(record({ retiredAt: at }), CLEAN)).toEqual([]);
  });

  it("waits 30 days after it offers, and asks again after that", () => {
    const now = new Date(at);
    const asked = (daysAgo: number) => new Date(now.getTime() - daysAgo * day).toISOString();
    expect(offerFor(record({ lastOfferedAt: asked(1) }), CLEAN, now)).toEqual([]);
    expect(offerFor(record({ lastOfferedAt: asked(QUIET_DAYS_AFTER_AN_OFFER_30 - 1) }), CLEAN, now)).toEqual([]);
    expect(offerFor(record({ lastOfferedAt: asked(QUIET_DAYS_AFTER_AN_OFFER_30 + 1) }), CLEAN, now)).toEqual([SAMPLE, STOP]);
  });

  it("lists the offer on the rule once the record earns it", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId);
    expect(await currentRule(functionId)).toMatchObject({ offers: [], offer: null });
    for (let i = 0; i < CLEAN; i += 1) await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    // `offer` is the old field. A web app older than 0.1.1 reads it during a rolling deploy.
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: CLEAN, offers: [{ kind: "sample", setting: { sampleOneIn: 5 } }, { kind: "stop" }], offer: { sampleOneIn: 5 } });
  });

  /** Plan 2026-11-17, Task B1: the count before an offer comes from the settings of the function. */
  it("offers after the count the function sets", async () => {
    const { functionId } = await theChannel();
    await ctx.db.update(businessFunctions).set({ pacing: { cleanApprovalsBeforeOffer: 2 } }).where(eq(businessFunctions.id, functionId));
    const rule = await writeHold(functionId);
    await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 1, offers: [] });
    const counted = await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    expect(counted?.offers).toEqual([SAMPLE, STOP]);
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 2, offers: [SAMPLE, STOP] });
    const waiting = (await ctx.services.waiting.list(companyId)).groups.flatMap((group) => group.rules);
    expect(waiting).toEqual([expect.objectContaining({ id: rule.id, cleanInARow: 2, offers: [SAMPLE, STOP] })]);
  });

  /** A function that sets no count takes the organization's count. */
  it("offers after the count the organization sets on a function that sets no count", async () => {
    const { functionId } = await theChannel();
    await ctx.db.update(companies).set({ pacing: { cleanApprovalsBeforeOffer: 3 } }).where(eq(companies.id, companyId));
    const rule = await writeHold(functionId);
    for (let i = 0; i < 2; i += 1) await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 2, offers: [] });
    await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 3, offers: [SAMPLE, STOP] });
  });

  /** The function's count wins over the organization's, also when the organization's is lower. */
  it("offers nothing below the count the function sets, when the organization sets a lower count", async () => {
    const { functionId } = await theChannel();
    await ctx.db.update(companies).set({ pacing: { cleanApprovalsBeforeOffer: 3 } }).where(eq(companies.id, companyId));
    await ctx.db.update(businessFunctions).set({ pacing: { cleanApprovalsBeforeOffer: 8 } }).where(eq(businessFunctions.id, functionId));
    const rule = await writeHold(functionId);
    for (let i = 0; i < 5; i += 1) await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 5, offers: [] });
    const waiting = (await ctx.services.waiting.list(companyId)).groups.flatMap((group) => group.rules);
    expect(waiting.find((found) => found.id === rule.id)).toBeUndefined();
  });

  /** A rule for every team has no function. The organization's settings give its count. */
  it("offers after the count the organization sets on a rule with no function", async () => {
    await ctx.db.update(companies).set({ pacing: { cleanApprovalsBeforeOffer: 3 } }).where(eq(companies.id, companyId));
    const rule = await writeHold(null);
    for (let i = 0; i < 2; i += 1) await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    const list = async () => (await ctx.services.rules.list(companyId)).find((found) => found.id === rule.id);
    expect(await list()).toMatchObject({ cleanInARow: 2, offers: [] });
    await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    expect(await list()).toMatchObject({ cleanInARow: 3, offers: [SAMPLE, STOP] });
    const waiting = (await ctx.services.waiting.list(companyId)).groups.flatMap((group) => group.rules);
    expect(waiting).toEqual([expect.objectContaining({ id: rule.id, cleanInARow: 3, offers: [SAMPLE, STOP] })]);
  });
});

/** Part E1: every hold the server makes counts the person's decisions on the rule that held it. */
describe("counting decisions", () => {
  it("counts a clean approval and a change on a rule of each act the server holds", async () => {
    const { functionId } = await theChannel();
    for (const act of SERVER_HELD_ACTS) {
      const rule = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: `Ask me before the act ${act}.`, act }, person());
      await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
      await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
      expect(await rulesRepo.findRule(ctx.db, companyId, rule.id), act).toMatchObject({ cleanInARow: 2, changesAsked: 0 });
      await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "change");
      expect(await rulesRepo.findRule(ctx.db, companyId, rule.id), act).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
    }
  });

  it("counts nothing on a rule with no act, on an allow rule, or on a dropped rule", async () => {
    const { functionId } = await theChannel();
    const prompt = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Write short titles." }, person());
    expect(await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, prompt.id, "clean")).toBeNull();
    const hold = await writeHold(functionId);
    await ctx.services.rules.drop(companyId, hold.id, person());
    expect(await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, hold.id, "clean")).toBeNull();
  });
});

describe("giving a place back", () => {
  it("gives back the last place only, so the next act takes it again", async () => {
    const { functionId } = await theChannel();
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me about one hire in three.", act: "hire_agent", setting: { sampleOneIn: 3 } }, person());
    expect(await rulesRepo.countOneAct(ctx.db, companyId, "hire_agent", functionId)).toBe(1);
    expect(await rulesRepo.countOneAct(ctx.db, companyId, "hire_agent", functionId)).toBe(2);
    // A later act took place 2, so place 1 does not go back.
    await giveBackPlace(ctx.db, companyId, rule.id, 1);
    expect(await rulesRepo.countOneAct(ctx.db, companyId, "hire_agent", functionId)).toBe(3);
    await giveBackPlace(ctx.db, companyId, rule.id, 3);
    expect(await rulesRepo.countOneAct(ctx.db, companyId, "hire_agent", functionId)).toBe(3);
    await giveBackPlace(ctx.db, companyId, rule.id, null);
    expect(await rulesRepo.countOneAct(ctx.db, companyId, "hire_agent", functionId)).toBe(4);
  });
});

/**
 * A person answering the offer.
 *
 * A person accepts by changing the rule to the setting the offer names. A person declines, and the product
 * waits before it asks again.
 */
describe("answering the offer", () => {
  async function earnedTheOffer() {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    for (let i = 0; i < CLEAN; i += 1) await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    return { functionId, typeId, rule };
  }

  it("holds a sample once the boss changes the rule to the offer, and the next video does not wait", async () => {
    const { typeId, rule } = await earnedTheOffer();
    const changed = await ctx.request("PATCH", `${base()}/rules/${rule.id}`, { text: "Hold one short video in five for my approval before it goes out.", setting: { sampleOneIn: 5 } });
    expect(changed.status, await changed.clone().text()).toBe(200);
    expect(await changed.json()).toMatchObject({ setting: { sampleOneIn: 5 }, cleanInARow: CLEAN, offers: [{ kind: "stop" }] });

    // The first video task is one of the four in five that go. The agent sends it out.
    const video = await aVideoTask(typeId, "The first one after the change");
    expect(await positionOf(ctx.db, companyId, video)).toBe(1);
    const res = await done(video.id, await aPublisher());
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).status).toBe("done");
  });

  it("leaves the rule and the count on a decline, and stops asking for 30 days", async () => {
    const { functionId, rule } = await earnedTheOffer();
    const declined = await ctx.request("POST", `${base()}/rules/${rule.id}/decline-offer`);
    expect(declined.status, await declined.clone().text()).toBe(200);
    const body = await declined.json();
    expect(body).toMatchObject({ id: rule.id, setting: null, cleanInARow: CLEAN, changesAsked: 0, offers: [] });
    expect(body.lastOfferedAt).not.toBeNull();
    expect(await currentRule(functionId)).toMatchObject({ id: rule.id, cleanInARow: CLEAN, offers: [] });
  });

  /** A rule waits for a person, so a person answers the offer. */
  it("refuses an agent that declines the offer", async () => {
    const { functionId, rule } = await earnedTheOffer();
    const refused = await ctx.request("POST", `${base()}/rules/${rule.id}/decline-offer`, undefined, await aPublisher());
    expect(refused.status).toBe(403);
    expect(await currentRule(functionId)).toMatchObject({ lastOfferedAt: null, offers: [{ kind: "sample", setting: { sampleOneIn: 5 } }, { kind: "stop" }] });
  });

  it("refuses a decline of an offer it is not making", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId);
    const refused = await ctx.request("POST", `${base()}/rules/${rule.id}/decline-offer`);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.code).toBe("no_offer");
  });
});

/**
 * Task A5: the offer to allow the tool of the last approval writes the tool's permission. It writes no allow rule.
 * A rule of one function writes the row for that function. A rule for every team offers the tool for every team, so
 * its row is for every team.
 */
describe("accepting the offer to allow a tool", () => {
  const rowsOf = () => ctx.db.select().from(toolPermissions).where(eq(toolPermissions.companyId, companyId));

  /** A hold of a new kind of act that the person approved, with no change, as often as an offer needs. */
  async function earnedTheAllow(functionId: string | null) {
    const { connection } = await aConnection(ctx, { companyId });
    const tool = { applicationKey: "notion", connectionId: connection.id, toolName: "delete_page" };
    const text = "The team may use Delete page in Notion (team) without asking.";
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before the team does a new kind of act.", act: "new_kind_of_act", setting: null }, person());
    for (let i = 0; i < CLEAN; i += 1) await recordDecisionWithin(ctx.db, silentLog, companyId, rule.id, "clean", { tool, text });
    return { rule, tool, connectionId: connection.id };
  }
  const accept = (ruleId: string, headers?: Record<string, string>) => ctx.request("POST", `${base()}/rules/${ruleId}/allow-tool`, undefined, headers);

  it("sets the tool to Allow for the rule's function, writes no allow rule, and offers the allow no more", async () => {
    const { functionId } = await theChannel();
    const { rule, connectionId } = await earnedTheAllow(functionId);
    const res = await accept(rule.id);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ id: rule.id, offers: [{ kind: "stop" }] });
    expect(await rowsOf()).toMatchObject([{ businessFunctionId: functionId, connectionId, toolName: "delete_page", permission: "allow", setByKind: "person", setById: operatorId }]);
    expect((await ctx.services.rules.list(companyId, functionId)).filter((one) => one.effect === "allow")).toEqual([]);
    // The rule is the same row. Its count stays.
    expect((await ctx.services.rules.list(companyId, functionId)).find((one) => one.id === rule.id)).toMatchObject({ cleanInARow: CLEAN, offers: [{ kind: "stop" }] });
  });

  it("sets the tool to Allow for every team on a rule for every team", async () => {
    await theChannel();
    const { rule, connectionId } = await earnedTheAllow(null);
    const res = await accept(rule.id);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await rowsOf()).toMatchObject([{ businessFunctionId: null, connectionId, toolName: "delete_page", permission: "allow" }]);
  });

  it("refuses an agent, and writes nothing", async () => {
    const { functionId } = await theChannel();
    const { rule } = await earnedTheAllow(functionId);
    expect((await accept(rule.id, await aPublisher())).status).toBe(403);
    expect(await rowsOf()).toEqual([]);
  });

  it("refuses a rule that offers no allow, and writes nothing", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId);
    const res = await accept(rule.id);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("no_offer");
    expect(await rowsOf()).toEqual([]);
  });
});

/**
 * Part 3, Tasks 3.3 and 3.14: done on a deliverable task sends it out.
 *
 * The rule of Part 1 holds it there. An agent that marks the task done gets a 409, the task stays in review, and an
 * `approve` request appears on the task. The person approves, and the task is done.
 */
describe("an agent marking a deliverable task done", () => {
  const taskOf = async (taskId: string) => (await (await ctx.request("GET", `${base()}/tasks/${taskId}`)).json()) as Task;
  const requestsOfCompany = () => ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId));
  const requestOf = async (id: string) => (await requestsOfCompany()).find((row) => row.id === id);
  const decide = (id: string, verb: "accept" | "reject" | "request-change", body: Record<string, unknown> = {}) => verb === "accept" ? approveShown(id, body) : ctx.request("POST", `${base()}/interactions/${id}/${verb}`, body);
  /** The agent is refused, which is the only way a request that carries the act is opened. */
  const refused = async (typeId: string, key: Record<string, string>, title?: string) => {
    const video = await aVideoTask(typeId, title);
    const res = await done(video.id, key);
    expect(res.status).toBe(409);
    return { video, requestId: String((await res.json()).error.details.requestId) };
  };

  const submitChanges = async (video: Task, requestId: string) => {
    const [attempt] = await ctx.db.select().from(requestThreadAttempts).where(eq(requestThreadAttempts.sourceId, requestId));
    const work = await ctx.services.workProducts.get(companyId, video.workProductId!);
    const revised = await ctx.services.documents.revise(companyId, work.deliverable!.documentId, { baseRevisionId: work.deliverable!.revisions[0]!.id, body: "Updated final copy." }, { kind: "agent", id: maker.id, runId: (await startRun(ctx, companyId, maker.id, video.id)).id });
    const [thread] = await ctx.db.select({ handoff: requestThreads.handoff }).from(requestThreads).where(eq(requestThreads.id, attempt!.threadId));
    return done(video.id, asAgent(maker.apiKey.token), { reviewOffer: {
      threadId: attempt!.threadId, expectedOwnerMessageId: thread?.handoff?.ownerMessageId, expectedAttemptId: attempt!.id, revisionId: revised.currentRevision.id,
      deliveryKey: newId(), subject: "Revised final copy", body: "The requested change is ready for review.",
    } });
  };

  it("requires a reviewable version before a held deliverable can enter delivery", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const { task, workProduct } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Unwritten draft" });
    const response = await done(task!.id, asAgent(maker.apiKey.token));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { details: { code: "review_material_required", revisionId: null } } });
    expect(await requestsOfCompany()).toHaveLength(0);
    const [stored] = await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id));
    expect(stored).toMatchObject({ approvedRevisionId: null, deliveryAuthorization: null, sentOutAt: null });
  });

  it("with a hold rule, the task stays in review and a pending approve request to send it out appears on it", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const video = await aVideoTask(typeId);
    const res = await done(video.id, await aPublisher());
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; message: string; details: { requestId: string; ruleId: string; taskId: string } } };
    expect(body.error.code).toBe("held");
    expect(body.error.message).toContain(`${SEND_OUT} waits for the boss. Approve moves it to Published, and it goes out. The rule says: ${HOLD_EVERY_ONE}`);
    expect(body.error.message).not.toContain(body.error.details.requestId);
    expect(body.error.details).toMatchObject({ ruleId: rule.id, taskId: video.id });

    const after = await taskOf(video.id);
    expect(after.status).toBe("in_review");
    expect(after.completedAt).toBeNull();
    expect(after.blockedReason).toMatchObject({ code: "approval_pending" });
    const [request] = await requestsOfCompany();
    expect(request).toMatchObject({ id: body.error.details.requestId, taskId: video.id, kind: "approve", status: "pending", title: "Review Why bridges stand up" });
    expect(request?.payload).toMatchObject({ effect: { kind: "send_out", taskId: video.id }, ruleId: rule.id, subject: { kind: "task_action", action: SEND_OUT, taskId: video.id } });
    expect(request?.pendingSince).toBeInstanceOf(Date);
  });

  /** Task 3.18: moved from the case hold. A sample places the task among the videos that went out. */
  it("sends out four of five on a sample of one in five, and waits on the fifth", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId, { sampleOneIn: 5 });
    const key = await aPublisher();
    const videos: Task[] = [];
    const codes: number[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const video = await aVideoTask(typeId, `Video ${i}`);
      videos.push(video);
      codes.push((await done(video.id, key)).status);
    }
    // Five tasks in a row hold one position that five divides.
    expect(videos).toHaveLength(5);
    expect(codes).toEqual([200, 200, 200, 200, 409]);
    expect(codes.filter((code) => code === 409)).toHaveLength(1);
    expect(await requestsOfCompany()).toHaveLength(1);
  });

  /** Task 3.18: moved from the case hold. An agent can never decide the request a rule opened. */
  it("refuses an agent that tries to approve the act it was refused", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const { video, requestId } = await refused(typeId, key);
    const answer = await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {}, key);
    expect(answer.status).toBe(403);
    expect((await answer.json()).error.code).toBe("operator_only");
    expect(await requestOf(requestId)).toMatchObject({ status: "pending" });
    expect((await taskOf(video.id)).status).toBe("in_review");
  });

  /** Task 3.18: moved from the case hold. A person changed the rule while the request waited. */
  it("counts the decision on the current row when the boss changed the rule after the request opened", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const { requestId } = await refused(typeId, await aPublisher(), "One");
    const changed = await ctx.services.rules.change(companyId, rule.id, { text: "Hold every short video for me before it goes out." }, person());
    expect((await decide(requestId, "accept")).status).toBe(200);
    expect(await currentRule(functionId)).toMatchObject({ id: changed.id, cleanInARow: 1 });
  });

  /** Task 3.18: moved from the case hold. A change retires the row at the same moment a decision counts. */
  it("writes no count on a replaced row, and the decision goes on the current row", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId);
    await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    const changed = await ctx.services.rules.change(companyId, rule.id, { text: "Hold every short video for me before it goes out." }, person());
    expect(changed).toMatchObject({ cleanInARow: 1 });
    expect(await rulesRepo.countOneClean(ctx.db, rule.id)).toBeNull();
    expect(await rulesRepo.countOneChange(ctx.db, rule.id)).toBeNull();
    expect(await rulesRepo.markOffered(ctx.db, rule.id, new Date())).toBeNull();
    await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    expect(await currentRule(functionId)).toMatchObject({ id: changed.id, cleanInARow: 2, changesAsked: 0 });
  });

  it("a second try waits on the request the first opened, and opens no second one", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const video = await aVideoTask(typeId);
    const first = await done(video.id, key);
    const second = await done(video.id, key);
    expect(second.status).toBe(409);
    expect((await second.json()).error.details.requestId).toBe((await first.json()).error.details.requestId);
    expect(await requestsOfCompany()).toHaveLength(1);
  });

  it("the boss approves, and the task is done with its resolution, and one clean approval counts", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const { video, requestId } = await refused(typeId, await aPublisher());

    const decided = await decide(requestId, "accept", { note: "Good one." });
    expect(decided.status, await decided.clone().text()).toBe(200);
    expect(await decided.json()).toMatchObject({ status: "accepted", result: { note: "Good one.", effectState: "done", effectError: null } });
    const after = await taskOf(video.id);
    expect(after.status).toBe("done");
    expect(after.completedAt).not.toBeNull();
    expect(after.resolution).toBe(`${SEND_OUT}. The boss approved it.`);
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 1, changesAsked: 0 });
  });

  it("a second approve of the same request is refused, and the act runs once", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const { requestId } = await refused(typeId, await aPublisher());
    expect((await decide(requestId, "accept")).status).toBe(200);
    expect((await decide(requestId, "accept")).status).toBe(409);
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 1 });
  });

  it("the agent's own resolution is the one the task keeps when the boss approves", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const video = await aVideoTask(typeId);
    const res = await done(video.id, await aPublisher(), { resolution: "Published the video on the channel at 09:00." });
    expect(res.status).toBe(409);
    expect((await taskOf(video.id)).resolution).toBe("Published the video on the channel at 09:00.");
    const requestId = String((await res.json()).error.details.requestId);
    expect((await decide(requestId, "accept", { note: "Good." })).status).toBe(200);
    expect(await taskOf(video.id)).toMatchObject({ status: "done", resolution: "Published the video on the channel at 09:00." });
  });

  it("counts three clean approvals, then a change asked, then two more: two in a row and one change", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const one = async (verb: "accept" | "request-change", title: string) => {
      const { requestId } = await refused(typeId, key, title);
      const res = await decide(requestId, verb, verb === "accept" ? {} : { note: "Cut the first ten seconds." });
      expect(res.status, await res.clone().text()).toBe(200);
    };
    for (const title of ["One", "Two", "Three"]) await one("accept", title);
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 3, changesAsked: 0 });
    await one("request-change", "Four");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
    for (const title of ["Five", "Six"]) await one("accept", title);
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 2, changesAsked: 1 });
  });

  it("asking for a change records the note, sends the task back to todo, and wakes the agent with the note", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const publisher = (await hireAgent(ctx, companyId, { role: "designer", name: "Publisher" })) as { id: string; apiKey: { token: string } };
    const { video, requestId } = await refused(typeId, asAgent(publisher.apiKey.token));

    const res = await decide(requestId, "request-change", { note: "Shorter, please." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "change_requested", result: { note: "Shorter, please." }, changesRequested: 1 });
    // Make is the first stage, so the video has no earlier stage to go back to. The Maker holds the task and reworks
    // it. The task leaves review.
    expect(await taskOf(video.id)).toMatchObject({ status: "todo", assignee: { kind: "agent", id: maker.id } });

    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, maker.id));
    const sentBack = wakes.find((wake) => wake.reason === "commented");
    expect(sentBack).toMatchObject({ taskId: video.id });
    expect(sentBack?.payload).toMatchObject({ sentBack: { interactionId: requestId, taskId: video.id, identifier: video.identifier, note: "Shorter, please." } });
    // A deliverable is sent out again by marking it done, so the wake names no tool to call.
    expect((sentBack?.payload as { sentBack: Record<string, unknown> }).sentBack.again).toBeUndefined();
  });

  it("refuses a change asked with no note", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const { requestId } = await refused(typeId, await aPublisher());
    expect((await decide(requestId, "request-change", { note: "" })).status).toBe(400);
  });

  it("the next try after a change puts the same request in front of the boss, pending again from now", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const { video, requestId } = await refused(typeId, key);
    const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await ctx.db.update(taskInteractions).set({ pendingSince: longAgo }).where(eq(taskInteractions.id, requestId));
    expect((await decide(requestId, "request-change", { note: "Shorter, please." })).status).toBe(200);

    const again = await submitChanges(video, requestId);
    expect(again.status, await again.clone().text()).toBe(409);
    expect((await again.json()).error.details.requestId).toBe(requestId);
    const rows = await requestsOfCompany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pending", result: null, changesRequested: 1 });
    expect(rows[0]!.pendingSince.getTime()).toBeGreaterThan(longAgo.getTime() + 60 * 60 * 1000);
  });

  it("leaves the task open on a refusal, says the act did not happen, and counts a change", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const { video, requestId } = await refused(typeId, await aPublisher());
    expect((await decide(requestId, "reject", { reason: "Wrong subject." })).status).toBe(200);
    expect(await requestOf(requestId)).toMatchObject({ status: "rejected", result: { note: "Wrong subject.", effectState: "failed", effectError: "The boss refused it, so the act did not happen." } });
    expect((await taskOf(video.id)).status).toBe("in_review");
    const [held] = await ctx.db.select().from(workProducts).where(eq(workProducts.id, video.workProductId!));
    expect(held).toMatchObject({ sentOutAt: null, closedAt: null });
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
  });

  /** A closed task owes the person nothing. The close withdraws the request, so a late approve finds nothing to decide. */
  it("withdraws the request when the boss cancels the task, and refuses a late approve", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const { video, requestId } = await refused(typeId, await aPublisher());
    // The person cancels the task by hand while the request waits.
    expect((await ctx.request("PATCH", `${base()}/tasks/${video.id}`, { status: "cancelled" })).status).toBe(200);
    expect(await requestOf(requestId)).toMatchObject({ status: "withdrawn" });
    expect((await decide(requestId, "accept")).status).toBe(409);
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 0 });
  });

  it("refuses an answer to questions on an approve request", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const { requestId } = await refused(typeId, await aPublisher());
    const res = await ctx.request("POST", `${base()}/interactions/${requestId}/respond`, { answers: [{ questionId: "q", optionIds: [] }] });
    expect(res.status).toBe(409);
  });

  it("with no hold rule, the task is done at once and no request opens", async () => {
    const { typeId } = await theChannel();
    const video = await aVideoTask(typeId);
    const res = await done(video.id, await aPublisher());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Task).status).toBe("done");
    expect(await requestsOfCompany()).toEqual([]);
  });

  it("owner completion opens the same delivery review as agent completion", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const video = await aVideoTask(typeId);
    const res = await ctx.request("PATCH", `${base()}/tasks/${video.id}`, { status: "done" });
    expect(res.status).toBe(409);
    expect(await requestsOfCompany()).toMatchObject([{ status: "pending", payload: { effect: { kind: "send_out", taskId: video.id } } }]);
  });

  it("a task with no deliverable type is not held", async () => {
    const { functionId } = await theChannel();
    await writeHold(functionId);
    const res = await ctx.request("POST", `${base()}/tasks`, { title: "Plan the week", businessFunctionId: functionId });
    const task = (await res.json()) as Task;
    expect((await done(task.id, await aPublisher())).status).toBe(200);
    expect(await requestsOfCompany()).toEqual([]);
  });

  describe("when nobody answers", () => {
    const HOURS_24 = 24;
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);
    const age = (requestId: string, hours: number) => ctx.db.update(taskInteractions).set({ createdAt: hoursAgo(hours), pendingSince: hoursAgo(hours) }).where(eq(taskInteractions.id, requestId));
    const waiting = async (setting: RuleSetting) => {
      const { functionId, typeId } = await theChannel();
      await writeHold(functionId, setting, "Hold every short video for a day before it goes out.");
      return { functionId, ...(await refused(typeId, await aPublisher())) };
    };

    it("sends the task out when the request waited longer than the rule allows, says why, and counts nothing", async () => {
      const { functionId, video, requestId } = await waiting({ publishAfterHours: HOURS_24 });
      await age(requestId, HOURS_24 + 1);
      expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(1);
      const sentence = `Nobody answered in ${HOURS_24} hours, so it went out as the rule says.`;
      expect(await taskOf(video.id)).toMatchObject({ status: "done", resolution: `${SEND_OUT}. ${sentence}` });
      expect(await requestOf(requestId)).toMatchObject({ status: "accepted", resolvedByKind: "system", result: { note: sentence, effectState: "done" } });
      expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 0 });
    });

    /** The read computes the due time from each rule, so old rows that are not due cannot fill a batch. */
    it("reads a due request past an older one that is not due yet", async () => {
      const { requestId: due } = await waiting({ publishAfterHours: HOURS_24 });
      const slow = await createBusinessFunctionWithNoGuardrails(ctx, companyId, {
        teamId,
        name: "Long videos",
        slug: "long-videos",
        traits: { reviewableOutput: true },
        deliverableTypes: [{ key: "long-video", label: "Long video", isDeliverable: true, fields: [] }],
      });
      await stagesForType(ctx, companyId, slow.deliverableTypes[0]!.id, [{ key: "make", name: "Make", ownerAgentId: maker.id }, { key: "published", name: "Published" }]);
      await writeHold(slow.id, { publishAfterHours: 72 }, "Hold every long video for three days before it goes out.");
      const { requestId: notYet } = await refused(slow.deliverableTypes[0]!.id, await aPublisher());
      await age(notYet, 48);
      await age(due, HOURS_24 + 1);
      const rows = await listOverdueRuleRequests(ctx.db, new Date(), 1);
      expect(rows.map((row) => row.id)).toEqual([due]);
    });

    it("leaves a request that has not waited long enough", async () => {
      const { requestId } = await waiting({ publishAfterHours: HOURS_24 });
      await age(requestId, HOURS_24 - 1);
      expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
      expect(await requestOf(requestId)).toMatchObject({ status: "pending" });
    });

    it("never sends out a task the boss sent back", async () => {
      const { requestId } = await waiting({ publishAfterHours: HOURS_24 });
      expect((await decide(requestId, "request-change", { note: "Cut it." })).status).toBe(200);
      await age(requestId, HOURS_24 + 1);
      expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
      expect(await requestOf(requestId)).toMatchObject({ status: "change_requested" });
    });

    it("does not send out on a rule with no hours", async () => {
      const { requestId } = await waiting({});
      await age(requestId, 1000);
      expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
      expect(await requestOf(requestId)).toMatchObject({ status: "pending" });
    });

    it("never overrides a change the boss asked between the read and the approve", async () => {
      const { video, requestId } = await waiting({ publishAfterHours: HOURS_24 });
      await age(requestId, HOURS_24 + 1);
      const real = ctx.services.interactions;
      const racing = createRuleHoldService({
        db: ctx.db,
        log: silentLog,
        requests: {
          governWithin: real.governWithin,
          publishExistingReviewWithin: real.publishExistingReviewWithin,
          approveIfStillPending: async (...args) => {
            await real.requestChange(companyId, requestId, { note: "Cut the first ten seconds." }, person());
            return real.approveIfStillPending(...args);
          },
        },
      });
      expect(await racing.sendOutOverdue(new Date())).toBe(0);
      expect(await requestOf(requestId)).toMatchObject({ status: "change_requested", result: { note: "Cut the first ten seconds.", effectState: "pending" } });
      // The change sends the task back to the agent, so it is not done.
      expect((await taskOf(video.id)).status).toBe("todo");
    });

    it("counts the wait again from the moment a sent-back request is made again", async () => {
      const key = await aPublisher();
      const { functionId, typeId } = await theChannel();
      await writeHold(functionId, { publishAfterHours: HOURS_24 }, "Hold every short video for a day before it goes out.");
      const { video, requestId } = await refused(typeId, key);
      await age(requestId, HOURS_24 + 1);
      expect((await decide(requestId, "request-change", { note: "Cut it." })).status).toBe(200);
      expect((await submitChanges(video, requestId)).status).toBe(409);
      expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
      expect(await requestOf(requestId)).toMatchObject({ status: "pending" });
      expect(await ctx.services.ruleHolds.sendOutOverdue(new Date(Date.now() + (HOURS_24 + 1) * 60 * 60 * 1000))).toBe(1);
    });
  });
});

/**
 * A page is a written type: its deliverable is a document, and it has no file. Draft, Review and Published each have
 * an owner. The done of the Review task sends the page out, so a rule holds that done.
 */
describe("an approval covers the version that the boss saw", () => {
  type Hired = { id: string; apiKey: { token: string } };
  const requestsOfCompany = () => ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId));
  const accept = (requestId: string) => approveShown(requestId);

  async function aPageInReview() {
    const hire = async (name: string) => (await hireAgent(ctx, companyId, { role: "designer", name })) as Hired;
    const [writer, reviewer, publisher] = [await hire("Writer"), await hire("Reviewer"), await hire("Publisher")];
    const pages = (await createTeam(ctx, companyId, { name: "Pages", slug: "pages-team", agentIds: [writer.id, reviewer.id, publisher.id] })).id;
    const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: pages, name: "Pages", slug: "pages", traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true }, deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
    const typeId = made.deliverableTypes[0]!.id;
    await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "review", name: "Review", ownerAgentId: reviewer.id }, { key: "published", name: "Published", ownerAgentId: publisher.id }]);
    await writeHold(made.id, null, "Hold every page for my approval before it goes out.");
    const { workProduct, task: draft } = await aWorkProduct(ctx, companyId, { functionId: made.id, typeId, title: "Vector database pricing" });
    const detail = () => ctx.services.workProducts.get(companyId, workProduct.id);
    const openTaskOf = async (agent: Hired) => (await detail()).tasks.items.find((item) => item.status === "todo" && item.assignee?.id === agent.id)!;
    /** The agent works its task in 1 run: the acts, then the task of the next stage, then the done. */
    const work = async (agent: Hired, taskId: string, nextStageKey: string, before: (key: Record<string, string>) => Promise<void> = async () => {}) => {
      const run = await startRun(ctx, companyId, agent.id, taskId);
      const key = boundAgent(agent.apiKey.token, run.id);
      await before(key);
      await writeNextTask(ctx, key, workProduct.id, nextStageKey);
      const res = await done(taskId, key, { resolution: "Done." });
      await finishRun(ctx, run.id);
      return res;
    };
    const version = (body: string) => async (key: Record<string, string>) => {
      expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { ...await deliverableBase(ctx, key, workProduct.id), workProductId: workProduct.id, body, note: body }, key)).status).toBe(200);
    };
    expect((await work(writer, draft!.id, "review", version("Version 1"))).status).toBe(200);
    return { workProduct, writer, reviewer, publisher, functionId: made.id, detail, openTaskOf, work, version };
  }

  it("holds a direct terminal move and owner completion on the same editable delivery review", async () => {
    const { workProduct, reviewer, detail, openTaskOf } = await aPageInReview();
    const task = await openTaskOf(reviewer);
    await aWrittenTask(ctx, companyId, workProduct.id, "published");
    const move = () => ctx.services.workProducts.move(companyId, workProduct.id, { stageKey: "published" }, person());
    await expect(move()).rejects.toMatchObject({ code: "held" });
    expect((await detail()).stage?.key).toBe("review");
    await expect(move()).rejects.toMatchObject({ code: "held" });
    expect((await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "done" })).status).toBe(409);
    const pending = (await requestsOfCompany()).filter(row => row.status === "pending");
    expect(pending).toHaveLength(1);
    expect((await approveShown(pending[0]!.id)).status).toBe(200);
    expect((await detail()).stage?.key).toBe("published");
  });

  it("keeps a pending handoff intact when the previous run closes the successor task", async () => {
    const { workProduct, reviewer, publisher, detail, openTaskOf } = await aPageInReview();
    const review = await openTaskOf(reviewer);
    const run = await startRun(ctx, companyId, reviewer.id, review.id);
    const key = boundAgent(reviewer.apiKey.token, run.id);
    const successor = await writeNextTask(ctx, key, workProduct.id, "published");
    const assertNoTransfer = async () => {
      const state = await detail();
      expect(state.sentOutAt).toBeNull();
      expect(state.outcome?.status).not.toBe("published");
      const events = await ctx.db.select().from(workProductActivity).where(and(
        eq(workProductActivity.workProductId, workProduct.id), eq(workProductActivity.kind, "sent_out")));
      expect(events).toHaveLength(0);
      const files = await ctx.db.select().from(artifacts).where(eq(artifacts.workProductId, workProduct.id));
      expect(files.filter(file => file.deliveryRevisionId)).toHaveLength(0);
    };

    const move = await ctx.request("POST", `/api/v1/agents/me/work-products/${workProduct.id}/move`,
      { stageKey: "published", note: "Waiting for owner approval" }, key);
    expect(move.status, await move.clone().text()).toBe(409);
    await assertNoTransfer();
    const premature = await done(successor.id, key, { resolution: "Will hand over after approval." });
    expect(premature.status, await premature.clone().text()).toBe(409);
    expect((await premature.json()).error.details.code).toBe("waits_for_stage");
    await assertNoTransfer();
    await ctx.request("PATCH", `${base()}/tasks/${review.id}`, { status: "done" });
    await ctx.services.ruleHolds.sendOutOverdue(new Date());
    await assertNoTransfer();
    const pending = (await requestsOfCompany()).filter(request => request.status === "pending");
    expect(pending).toHaveLength(1);
    expect((await approveShown(pending[0]!.id)).status).toBe(200);
    expect((await detail()).stage?.key).toBe("published");
    await assertNoTransfer();
    const deliveryRun = await startRun(ctx, companyId, publisher.id, successor.id);
    const transfer = () => ctx.request("POST", "/api/v1/agents/me/artifacts", {
      title: "Page ready for transfer", body: "Version 1",
    }, boundAgent(publisher.apiKey.token, deliveryRun.id));
    const sent = await transfer();
    expect(sent.status, await sent.clone().text()).toBe(201);
    expect((await (await transfer()).json()).id).toBe((await sent.json()).id);
    expect((await detail()).outcome?.status).toBe("handed_over");
  });

  it("resumes an unverified historical handoff only after approval and an explicit transfer of the newer revision", async () => {
    const { workProduct, publisher, detail, openTaskOf } = await aPageInReview();
    const written = await aWrittenTask(ctx, companyId, workProduct.id, "published");
    const stages = (await detail()).stages;
    const terminal = stages.find(stage => stage.key === "published")!;
    const first = (await detail()).deliverable!.revisions[0]!;
    const reportedAt = new Date(Date.now() - 60_000);
    await ctx.db.update(workProducts).set({ stageId: terminal.id, sentOutAt: reportedAt, approvedRevisionId: first.id }).where(eq(workProducts.id, workProduct.id));
    await ctx.db.insert(workProductActivity).values({ id: newId(), companyId, workProductId: workProduct.id, kind: "sent_out", createdAt: reportedAt });
    await ctx.db.transaction(tx => ctx.services.tasks.startWrittenWithin(tx, companyId, written.id, { assigneeAgentId: publisher.id }, person()));
    const task = await openTaskOf(publisher);
    const run = await startRun(ctx, companyId, publisher.id, task.id);
    const key = boundAgent(publisher.apiKey.token, run.id);
    const body = "The current copy after the reported handoff.";
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { ...await deliverableBase(ctx, key), body, note: "Edited copy" }, key)).status).toBe(200);
    const transfer = () => ctx.request("POST", "/api/v1/agents/me/artifacts", { title: "Final copy", body }, key);
    const held = await transfer();
    expect(held.status, await held.clone().text()).toBe(409);
    const request = (await held.json()).error.details.requestId;
    expect((await (await transfer()).json()).error.details.requestId).toBe(request);
    expect((await approveShown(request)).status).toBe(200);
    expect((await detail()).sentOutAt).toBe(reportedAt.toISOString());
    const sent = await transfer();
    expect(sent.status, await sent.clone().text()).toBe(201);
    expect((await (await transfer()).json()).id).toBe((await sent.json()).id);
    const events = await ctx.db.select().from(workProductActivity).where(and(eq(workProductActivity.workProductId, workProduct.id), eq(workProductActivity.kind, "sent_out")));
    expect(events).toHaveLength(2);
    expect((await detail()).outcome?.status).toBe("handed_over");
  });

  it("holds the done of a version that was written after the approval of an earlier version", async () => {
    const { workProduct, writer, reviewer, publisher, detail, openTaskOf, work, version } = await aPageInReview();
    const first = await work(reviewer, (await openTaskOf(reviewer)).id, "published");
    expect(first.status).toBe(409);
    expect((await accept(String((await first.json()).error.details.requestId))).status).toBe(200);
    expect((await detail()).stage?.key).toBe("published");

    // The owner of Published sends the page back. The Writer writes version 2.
    const publish = await openTaskOf(publisher);
    const run = await startRun(ctx, companyId, publisher.id, publish.id);
    const back = await ctx.request("POST", `/api/v1/agents/me/work-products/${workProduct.id}/move`, { stageKey: "draft", note: "The table is old.", task: { title: "Draft the page again", description: "Replace the table." } }, boundAgent(publisher.apiKey.token, run.id));
    expect(back.status, await back.clone().text()).toBe(200);
    await finishRun(ctx, run.id);
    expect((await work(writer, (await openTaskOf(writer)).id, "review", version("Version 2"))).status).toBe(200);

    const review = await openTaskOf(reviewer);
    const second = await work(reviewer, review.id, "published");
    expect(second.status).toBe(409);
    expect((await second.json()).error.code).toBe("held");
    const versionTwo = (await detail()).deliverable!.revisions.find((revision) => revision.number === 2)!;
    const pending = (await requestsOfCompany()).filter((row) => row.status === "pending");
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ taskId: review.id, kind: "approve", payload: { revisionId: versionTwo.id, effect: { kind: "send_out", taskId: review.id } } });
    expect((await detail()).stage?.key).toBe("review");
  });

  it("asks once for 1 version: a second task of the stage passes after the approval", async () => {
    const { workProduct, reviewer, functionId, detail, openTaskOf, work } = await aPageInReview();
    const held = await work(reviewer, (await openTaskOf(reviewer)).id, "published");
    expect(held.status).toBe(409);
    // A person files 1 more step of the stage while the request waits. The yes then moves nothing.
    const step = (await (await ctx.request("POST", `${base()}/tasks`, { title: "Check the links", businessFunctionId: functionId, workProductId: workProduct.id, assignee: { kind: "agent", id: reviewer.id } })).json()) as Task;
    expect((await accept(String((await held.json()).error.details.requestId))).status).toBe(200);
    expect((await detail()).stage?.key).toBe("review");

    expect((await done(step.id, asAgent(reviewer.apiKey.token), { resolution: "Each link works." })).status).toBe(200);
    expect((await requestsOfCompany()).filter((row) => row.kind === "approve")).toHaveLength(1);
    expect((await detail()).stage?.key).toBe("published");
  });
});

/**
 * Part 1, Task 9: "Stop asking me for this".
 *
 * A person retires the hold from the card it holds. The route approves nothing. It returns the rule, so the card
 * can undo with a new rule of the same text, act and setting.
 */
describe("stop holding", () => {
  it("counts what an organization rule holds in each function, and the stop releases both", async () => {
    const one = await theChannel();
    const two = await theChannel("Second channel", "second-channel");
    const rule = await writeHold(null);
    const publisher = await aPublisher();
    const first = await aVideoTask(one.typeId, "Held in the first channel");
    const second = await aVideoTask(two.typeId, "Held in the second channel");
    expect((await done(first.id, publisher)).status).toBe(409);
    expect((await done(second.id, publisher)).status).toBe(409);
    const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, first.id));
    const read = await ctx.request("GET", `${base()}/rules/${rule.id}/holding?requestId=${request!.id}`);
    expect(read.status, await read.clone().text()).toBe(200);
    expect(await read.json()).toEqual({ ruleId: rule.id, scope: "organization", functionName: null, teamName: null, total: 2, here: 1, elsewhere: 1, cannotUndo: [] });
    // With no request, the read gives the total alone.
    expect(await (await ctx.request("GET", `${base()}/rules/${rule.id}/holding`)).json()).toMatchObject({ total: 2, here: null, elsewhere: null });
    expect((await ctx.request("POST", `${base()}/rules/${rule.id}/stop-holding`)).status).toBe(200);
    for (const task of [first, second]) {
      const [released] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id));
      expect(released).toMatchObject({ status: "accepted", resolvedByKind: "system" });
    }
  });

  it("counts only the requests that go ahead after the stop, and leaves out one that another rule still holds", async () => {
    const one = await theChannel();
    const two = await theChannel("Second channel", "second-channel");
    const rule = await writeHold(null);
    // A second rule holds the videos of the second channel. A stop of the first rule leaves that video waiting.
    await writeHold(two.functionId, null, "Ask me before a video of the second channel goes out.");
    const publisher = await aPublisher();
    expect((await done((await aVideoTask(one.typeId, "Goes ahead")).id, publisher)).status).toBe(409);
    expect((await done((await aVideoTask(two.typeId, "Still waits")).id, publisher)).status).toBe(409);
    const read = await (await ctx.request("GET", `${base()}/rules/${rule.id}/holding?businessFunctionId=${one.functionId}`)).json();
    expect(read).toMatchObject({ total: 1, here: 1, elsewhere: 0 });
    // The read changes nothing.
    expect(await rulesRepo.findRule(ctx.db, companyId, rule.id)).toMatchObject({ status: "active", retiredAt: null });
    expect((await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).every((row) => row.status === "pending")).toBe(true);
  });

  it("reads with no lock: a rule change that holds the rule row does not make the read wait or fail", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    expect((await done((await aVideoTask(typeId, "Waits")).id, await aPublisher())).status).toBe(409);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    // A change of the rule in another transaction holds the row lock while the read runs.
    const change = ctx.db.transaction(async (tx) => {
      await tx.select({ id: rules.id }).from(rules).where(eq(rules.id, rule.id)).for("update");
      locked();
      await held;
    });
    await lockTaken;
    const read = ctx.request("GET", `${base()}/rules/${rule.id}/holding`);
    const answer = await Promise.race([read, new Promise<"waited">((resolve) => setTimeout(() => resolve("waited"), 3000))]);
    release();
    await change;
    expect(answer).not.toBe("waited");
    const res = answer as Response;
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ total: 1 });
  });

  it("names the function and the team of a rule for one function", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId);
    const read = await (await ctx.request("GET", `${base()}/rules/${rule.id}/holding`)).json();
    expect(read).toMatchObject({ scope: "function", functionName: "Example channel", total: 0 });
    expect(typeof read.teamName).toBe("string");
  });

  it("retires the hold, releases the request it held, and the next deliverable goes out", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId, { publishAfterHours: 48 });
    const publisher = await aPublisher();
    const held = await aVideoTask(typeId, "Held before the stop");
    expect((await done(held.id, publisher)).status).toBe(409);
    const stopped = await ctx.request("POST", `${base()}/rules/${rule.id}/stop-holding`);
    expect(stopped.status, await stopped.clone().text()).toBe(200);
    expect(await stopped.json()).toMatchObject({ status: "dropped", text: HOLD_EVERY_ONE, act: "send_out_deliverable", setting: { publishAfterHours: 48 }, businessFunctionId: functionId });
    // No rule holds the video now, so the request it held is approved.
    const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, held.id));
    expect(request).toMatchObject({ status: "accepted", resolvedByKind: "system" });
    expect(await ctx.services.ruleHolds.check(companyId, functionId, null)).toBe("allow");
    const next = await aVideoTask(typeId, "After the stop");
    expect((await done(next.id, publisher)).status).toBe(200);
  });

  it("undoes with a new rule of the old text, act and setting", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId, { publishAfterHours: 48 });
    const stopped = await (await ctx.request("POST", `${base()}/rules/${rule.id}/stop-holding`)).json();
    const undo = await ctx.request("POST", `${base()}/rules`, { businessFunctionId: stopped.businessFunctionId, text: stopped.text, act: stopped.act, setting: stopped.setting });
    expect(undo.status).toBe(201);
    expect(await currentRule(functionId)).toMatchObject({ status: "active", text: HOLD_EVERY_ONE, setting: { publishAfterHours: 48 } });
    expect(await ctx.services.ruleHolds.check(companyId, functionId, null)).toBe("wait");
  });

  it("refuses an agent", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId);
    const refused = await ctx.request("POST", `${base()}/rules/${rule.id}/stop-holding`, undefined, await aPublisher());
    expect(refused.status).toBe(403);
    expect(await currentRule(functionId)).toMatchObject({ id: rule.id, status: "active" });
  });

  it("stops every act the server holds, such as a retirement, from the card it holds", async () => {
    const { functionId } = await theChannel();
    const retire = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent retires another agent.", act: "retire_agent", setting: null }, person());
    const stopped = await ctx.request("POST", `${base()}/rules/${retire.id}/stop-holding`);
    expect(stopped.status, await stopped.clone().text()).toBe(200);
    expect(await stopped.json()).toMatchObject({ status: "dropped", act: "retire_agent", businessFunctionId: functionId });
  });

  it("refuses a rule the server does not hold, a rule the agents check, and a rule a later change replaced", async () => {
    const { functionId } = await theChannel();
    const other = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Spend nothing on ads.", act: "spend", setting: null }, person());
    expect((await ctx.request("POST", `${base()}/rules/${other.id}/stop-holding`)).status).toBe(409);
    const agents = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Write in short sentences.", act: null, setting: null }, person());
    expect((await ctx.request("POST", `${base()}/rules/${agents.id}/stop-holding`)).status).toBe(409);
    const rule = await writeHold(functionId);
    await ctx.services.rules.change(companyId, rule.id, { text: "Hold every short video for my approval." }, person());
    expect((await ctx.request("POST", `${base()}/rules/${rule.id}/stop-holding`)).status).toBe(409);
  });
});

/**
 * A rule change releases what the rule held. A drop, a change of act, a change to allow and a looser sample each
 * read the hold again. A request that no rule holds now is approved by the system. Another rule that holds the act
 * keeps the request waiting, and the request quotes that rule.
 */
describe("a rule change releases what the rule held", () => {
  const requestOf = async (id: string) => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, id)))[0]!;
  const taskOf = async (taskId: string) => (await (await ctx.request("GET", `${base()}/tasks/${taskId}`)).json()) as Task;
  const decisionsOn = (taskId: string) => ctx.db.select().from(taskActivity).where(and(eq(taskActivity.taskId, taskId), eq(taskActivity.kind, "approval_decided")));
  const held = async (typeId: string, key: Record<string, string>, title?: string) => {
    const video = await aVideoTask(typeId, title);
    const res = await done(video.id, key);
    expect(res.status).toBe(409);
    return { video, requestId: String((await res.json()).error.details.requestId) };
  };

  it("a drop approves the request as the system, sends the video out, and says that a rule change released it", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const { video, requestId } = await held(typeId, await aPublisher());
    const dropped = await ctx.request("POST", `${base()}/rules/${rule.id}/drop`, {});
    expect(dropped.status, await dropped.clone().text()).toBe(200);
    expect(await requestOf(requestId)).toMatchObject({ status: "accepted", resolvedByKind: "system", result: { note: RULE_REMOVED, effectState: "done" } });
    const after = await taskOf(video.id);
    expect(after.status).toBe("done");
    expect(after.resolution).toBe(`${SEND_OUT}. ${RULE_REMOVED}`);
    const [decision] = await decisionsOn(video.id);
    expect(decision).toMatchObject({ actorKind: "system", data: { status: "accepted", note: RULE_REMOVED, releasedByRule: true } });
  });

  it("a change of act releases the request", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const { requestId } = await held(typeId, await aPublisher());
    expect((await ctx.request("PATCH", `${base()}/rules/${rule.id}`, { act: "spend" })).status).toBe(200);
    expect(await requestOf(requestId)).toMatchObject({ status: "accepted", resolvedByKind: "system", result: { note: RULE_CHANGED } });
  });

  /** Task A5: a rule never allows a tool. The tool's permission does. So the change is refused and the request waits. */
  it("refuses a change to allow a tool, and the request keeps waiting", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const { requestId } = await held(typeId, await aPublisher());
    const change = { effect: "allow", act: null, text: "The team may use create_page without asking.", tool: { applicationKey: "notion", connectionId: newId(), toolName: "create_page" } };
    const res = await ctx.request("PATCH", `${base()}/rules/${rule.id}`, change);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(RULE_CANNOT_ALLOW_A_TOOL);
    expect(await requestOf(requestId)).toMatchObject({ status: "pending" });
  });

  it("a looser sample releases a request that the new sample does not hold, and counts nothing", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const { requestId } = await held(typeId, await aPublisher());
    // The video is the first of its type, and a sample of one in 5 holds the fifth.
    expect((await ctx.request("PATCH", `${base()}/rules/${rule.id}`, { setting: { sampleOneIn: 5 } })).status).toBe(200);
    expect(await requestOf(requestId)).toMatchObject({ status: "accepted", resolvedByKind: "system" });
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 0 });
  });

  it("a looser sample keeps a request that the new sample still holds, and the request names the new row", async () => {
    const { functionId, typeId } = await theChannel();
    const key = await aPublisher();
    // The first video goes out with no rule. The second is the second of its type.
    expect((await done((await aVideoTask(typeId, "Video 1")).id, key)).status).toBe(200);
    const rule = await writeHold(functionId);
    const { requestId } = await held(typeId, key, "Video 2");
    const changed = (await (await ctx.request("PATCH", `${base()}/rules/${rule.id}`, { setting: { sampleOneIn: 2 } })).json()) as Rule;
    expect(await requestOf(requestId)).toMatchObject({ status: "pending", payload: { ruleId: changed.id } });
  });

  it("another rule that holds the act keeps the request waiting, and the request quotes that rule", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const other = await writeHold(null, null, "Hold every deliverable of every team for my approval.");
    const { requestId } = await held(typeId, await aPublisher());
    expect((await requestOf(requestId)).payload).toMatchObject({ ruleId: rule.id });
    expect((await ctx.request("POST", `${base()}/rules/${rule.id}/drop`, {})).status).toBe(200);
    const after = await requestOf(requestId);
    expect(after).toMatchObject({ status: "pending", payload: { ruleId: other.id } });
    expect((after.payload as { detail: string }).detail).toContain(`The rule says: ${other.text}`);
    expect((after.payload as { detail: string }).detail).not.toContain(HOLD_EVERY_ONE);
  });

  it("two drops at the same time of both rules that hold one request release it", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const other = await writeHold(null, null, "Hold every deliverable of every team for my approval.");
    const { requestId } = await held(typeId, await aPublisher());
    const drops = await Promise.all([rule.id, other.id].map((id) => ctx.request("POST", `${base()}/rules/${id}/drop`, {})));
    expect(drops.map((res) => res.status)).toEqual([200, 200]);
    expect(await requestOf(requestId)).toMatchObject({ status: "accepted", resolvedByKind: "system" });
  });

  it("a request that moves to another rule quotes that rule, after an earlier move too", async () => {
    const { functionId, typeId } = await theChannel();
    const first = await writeHold(functionId);
    const { requestId } = await held(typeId, await aPublisher());
    const second = await writeHold(null, null, "Hold every deliverable of every team for my approval.");
    const third = await writeHold(functionId, null, "Hold every short video for me.");
    await ctx.request("POST", `${base()}/rules/${first.id}/drop`, {});
    const moved = (await requestOf(requestId)).payload as { ruleId: string; detail: string };
    const keeping = moved.ruleId === second.id ? third : second;
    const going = moved.ruleId === second.id ? second : third;
    // The person rewrites the rule the request names now. The quote no longer matches it, and the next move still writes it.
    await ctx.db.update(taskInteractions).set({ payload: { ...moved, detail: `${SEND_OUT} waits for the boss. The rule says: an older sentence.` } }).where(eq(taskInteractions.id, requestId));
    await ctx.request("POST", `${base()}/rules/${going.id}/drop`, {});
    const after = (await requestOf(requestId)).payload as { ruleId: string; detail: string };
    expect(after.ruleId).toBe(keeping.id);
    expect(after.detail).toBe(`${SEND_OUT} waits for the boss. The rule says: ${keeping.text}`);
  });

  it("a change of text only keeps the request waiting", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const { requestId } = await held(typeId, await aPublisher());
    expect((await ctx.request("PATCH", `${base()}/rules/${rule.id}`, { text: "Hold every short video for me." })).status).toBe(200);
    expect(await requestOf(requestId)).toMatchObject({ status: "pending" });
  });
});

/** Part B, Task B1: a rule with effect `allow` names a tool. It never holds, and the server finds it for its tool. */
describe("allow rules", () => {
  const connA = newId();
  const connB = newId();

  /** One rule row, written straight to the store. The default is an active allow rule from the person. */
  const anAllowRow = (over: Partial<rulesRepo.NewRuleRow> & Pick<rulesRepo.NewRuleRow, "tool">) =>
    rulesRepo.insertRule(ctx.db, {
      id: newId(),
      companyId,
      businessFunctionId: null,
      text: "The team may use this tool without asking first.",
      reason: null,
      act: null,
      effect: "allow",
      setting: null,
      source: "person",
      status: "active",
      createdByKind: "user",
      createdById: operatorId,
      ...over,
    });

  it("a rule with effect allow never holds, even with an act on an old row", async () => {
    const { functionId } = await theChannel();
    await anAllowRow({ businessFunctionId: functionId, act: "delete_outside", tool: { applicationKey: "composio", connectionId: null, toolName: "run_code" } });
    expect(await rulesRepo.listHoldingRules(ctx.db, companyId, functionId, "delete_outside")).toEqual([]);
  });

  it("finds an allow rule for one tool, for one connection, and for every team", async () => {
    const { functionId } = await theChannel();
    const oneTool = await anAllowRow({ businessFunctionId: functionId, tool: { applicationKey: "composio", connectionId: connA, toolName: "run_code" } });
    const anyConnection = await anAllowRow({ businessFunctionId: functionId, tool: { applicationKey: "github", connectionId: null, toolName: "merge_pr" } });
    const everyTool = await anAllowRow({ businessFunctionId: null, tool: { applicationKey: "slack", connectionId: null, toolName: null } });
    const find = async (tool: { applicationKey: string; connectionId: string; toolName: string }) =>
      (await rulesRepo.listAllowingRules(ctx.db, companyId, [functionId], tool)).map((row) => row.id);

    expect(await find({ applicationKey: "composio", connectionId: connA, toolName: "run_code" })).toEqual([oneTool.id]);
    expect(await find({ applicationKey: "composio", connectionId: connB, toolName: "run_code" })).toEqual([]);
    expect(await find({ applicationKey: "composio", connectionId: connA, toolName: "delete_file" })).toEqual([]);
    expect(await find({ applicationKey: "github", connectionId: connA, toolName: "merge_pr" })).toEqual([anyConnection.id]);
    expect(await find({ applicationKey: "github", connectionId: connB, toolName: "merge_pr" })).toEqual([anyConnection.id]);
    expect(await find({ applicationKey: "github", connectionId: connA, toolName: "delete_repo" })).toEqual([]);
    expect(await find({ applicationKey: "slack", connectionId: connB, toolName: "post" })).toEqual([everyTool.id]);
  });

  it("does not find an allow rule of another function, or a hold that names the tool", async () => {
    const { functionId } = await theChannel();
    const other = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Other team", slug: "other-team" });
    const tool = { applicationKey: "composio", connectionId: connA, toolName: "run_code" };
    await anAllowRow({ businessFunctionId: other.id, tool });
    await anAllowRow({ businessFunctionId: functionId, effect: "hold", act: "delete_outside", tool });
    expect(await rulesRepo.listAllowingRules(ctx.db, companyId, [functionId], tool)).toEqual([]);
  });

  it("does not find a proposed or dropped allow rule", async () => {
    const { functionId } = await theChannel();
    const tool = { applicationKey: "composio", connectionId: connA, toolName: "run_code" };
    await anAllowRow({ businessFunctionId: functionId, status: "proposed", tool });
    await anAllowRow({ businessFunctionId: functionId, status: "dropped", tool });
    expect(await rulesRepo.listAllowingRules(ctx.db, companyId, [functionId], tool)).toEqual([]);
  });
});

/** Part B, Task B2: a person's allow rule that names a tool lets its calls through, over a hold that names a kind of act. */
describe("holdsToolCall with an allow rule, which the permission replaces", () => {
  const connA = newId();
  const connB = newId();
  const ASK_BEFORE_DELETE = "Ask me before you delete anything outside Flywheel.";
  const EXECUTE = "COMPOSIO_MULTI_EXECUTE_TOOL";

  /** One rule row, written straight to the store, as the install and the person write them. */
  const aRow = (over: Partial<rulesRepo.NewRuleRow>) =>
    rulesRepo.insertRule(ctx.db, {
      id: newId(),
      companyId,
      businessFunctionId: null,
      text: "The team may use this tool without asking first.",
      reason: null,
      act: null,
      effect: "hold",
      setting: null,
      source: "person",
      status: "active",
      createdByKind: "user",
      createdById: operatorId,
      ...over,
    });
  const allow = (businessFunctionId: string, tool: { applicationKey: string; connectionId: string | null; toolName: string | null }) => aRow({ businessFunctionId, effect: "allow", tool });
  const guardrail = (businessFunctionId: string, act: "delete_outside" | "new_kind_of_act") => aRow({ businessFunctionId, act, source: "guardrail", text: `Guardrail ${act}.` });

  const scopeOf = (functionId: string) => ({ functionIds: [functionId], key: `function:${functionId}`, businessFunctionId: functionId });
  // Task A4: the tool's permission replaces the allow rules and guardrail 3. The connection and the arguments of a
  // call no longer reach this read, so each case names them only to show that they change nothing.
  const check = (
    functionId: string,
    tool: { applicationKey: string; connectionId: string; toolName: string; riskLevel: "read" | "write" | "destructive" },
    _args: Record<string, unknown> = {},
    personAllowed = false,
  ) => holdsToolCall(ctx.db, { companyId, scope: scopeOf(functionId), tool: { catalogEntryId: newId(), riskLevel: tool.riskLevel }, personAllowed, place: NEW_ACT });

  it("passes a destructive call: neither guardrail 3 nor the boss's delete rule holds a tool call now", async () => {
    const { functionId } = await theChannel();
    await guardrail(functionId, "delete_outside");
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: ASK_BEFORE_DELETE, act: "delete_outside", setting: null }, person());
    await allow(functionId, { applicationKey: "composio", connectionId: connA, toolName: "run_code" });
    expect(await check(functionId, { applicationKey: "composio", connectionId: connA, toolName: "run_code", riskLevel: "destructive" })).toBeNull();
  });

  it("holds the first write of a tool that an allow rule names, and passes it when the boss set the tool to Allow", async () => {
    const { functionId } = await theChannel();
    await guardrail(functionId, "new_kind_of_act");
    const call = { applicationKey: "github", connectionId: connA, toolName: "merge_pr", riskLevel: "write" as const };
    expect(await check(functionId, call)).toMatchObject({ act: "new_kind_of_act" });
    await allow(functionId, { applicationKey: "github", connectionId: null, toolName: "merge_pr" });
    expect(await check(functionId, call)).toMatchObject({ act: "new_kind_of_act" });
    expect(await check(functionId, call, {}, true)).toBeNull();
  });

  it("does not hold a destructive tool that no allow rule names, because its permission decides a delete", async () => {
    const { functionId } = await theChannel();
    await guardrail(functionId, "delete_outside");
    await allow(functionId, { applicationKey: "github", connectionId: null, toolName: "merge_pr" });
    expect(await check(functionId, { applicationKey: "github", connectionId: connA, toolName: "delete_repo", riskLevel: "destructive" })).toBeNull();
  });

  it("still holds a write by the new-kind rule when an allow rule of another function names the tool", async () => {
    const { functionId } = await theChannel();
    const other = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Other team", slug: "other-team" });
    await guardrail(functionId, "new_kind_of_act");
    await allow(other.id, { applicationKey: "composio", connectionId: connA, toolName: "run_code" });
    expect(await check(functionId, { applicationKey: "composio", connectionId: connA, toolName: "run_code", riskLevel: "destructive" })).toMatchObject({ act: "new_kind_of_act" });
  });

  it("still holds a write by the new-kind rule on another connection of the same application", async () => {
    const { functionId } = await theChannel();
    await guardrail(functionId, "new_kind_of_act");
    await allow(functionId, { applicationKey: "composio", connectionId: connA, toolName: "run_code" });
    expect(await check(functionId, { applicationKey: "composio", connectionId: connB, toolName: "run_code", riskLevel: "destructive" })).toMatchObject({ act: "new_kind_of_act" });
  });

  /** A Composio execute meta-tool runs every tool its arguments name. The permission reads them now, and no allow rule does. */
  it("holds a Composio execute call by the new-kind rule, whatever tools the allow rules name", async () => {
    const { functionId } = await theChannel();
    await guardrail(functionId, "new_kind_of_act");
    await allow(functionId, { applicationKey: "composio", connectionId: connA, toolName: "GMAIL_DELETE_MESSAGE" });
    await allow(functionId, { applicationKey: "composio", connectionId: connA, toolName: "SLACK_DELETE_MESSAGE" });
    const meta = { applicationKey: "composio", connectionId: connA, toolName: EXECUTE, riskLevel: "destructive" as const };
    expect(await check(functionId, meta, { tools: [{ tool_slug: "GMAIL_DELETE_MESSAGE", arguments: {} }] })).toMatchObject({ act: "new_kind_of_act" });
    expect(await check(functionId, meta, { tools: [{ tool_slug: "GMAIL_DELETE_MESSAGE" }, { tool_slug: "SLACK_DELETE_MESSAGE" }] })).toMatchObject({ act: "new_kind_of_act" });
  });

  it("does not hold a Composio execute call by guardrail 3, whatever its arguments", async () => {
    const { functionId } = await theChannel();
    await guardrail(functionId, "delete_outside");
    await allow(functionId, { applicationKey: "composio", connectionId: connA, toolName: EXECUTE });
    const meta = { applicationKey: "composio", connectionId: connA, toolName: EXECUTE, riskLevel: "destructive" as const };
    expect(await check(functionId, meta, { tools: [{ tool_slug: "SLACK_DELETE_MESSAGE" }] })).toBeNull();
    expect(await check(functionId, meta, {})).toBeNull();
    expect(await check(functionId, meta, { tools: "{not json" })).toBeNull();
    expect(await check(functionId, meta, { tools: [{ tool_slug: 5 }] })).toBeNull();
  });

  it("holds a Composio execute call by the new-kind rule over a rule for every tool of the connection", async () => {
    const { functionId } = await theChannel();
    await guardrail(functionId, "new_kind_of_act");
    const meta = { applicationKey: "composio", connectionId: connA, toolName: EXECUTE, riskLevel: "destructive" as const };
    await allow(functionId, { applicationKey: "composio", connectionId: connA, toolName: null });
    expect(await check(functionId, meta, { tools: [{ tool_slug: "GMAIL_DELETE_MESSAGE" }] })).toMatchObject({ act: "new_kind_of_act" });
    expect(await check(functionId, meta, { tools: "{not json" })).toMatchObject({ act: "new_kind_of_act" });
  });
});

/** 2026-11-19: the person was asked to approve a Short with no video to watch, and the approval would have uploaded nothing. */
describe("a video with an Upload stage", () => {
  async function theUploadChannel() {
    const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, {
      teamId,
      name: "Shorts",
      slug: "shorts",
      traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
      deliverableTypes: [{ key: "short-video", label: "Video", completedBy: "publish", deliverableMedia: "video", isDeliverable: true, fields: [{ kind: "file", name: "file", required: false, choice: false, identity: false }] }],
    });
    const typeId = made.deliverableTypes[0]!.id;
    maker = (await hireAgent(ctx, companyId, { role: "designer", name: "Maker" })) as typeof maker;
    const uploader = (await hireAgent(ctx, companyId, { role: "designer", name: "Uploader" })) as { id: string };
    await stagesForType(ctx, companyId, typeId, [{ key: "build", name: "Build", ownerAgentId: maker.id }, { key: "upload", name: "Upload", ownerAgentId: uploader.id, description: "Uploaded and scheduled for its slot." }]);
    return { functionId: made.id, typeId, uploader };
  }
  /** The file of the work, and a version of its deliverable that names it, as a hand-over with `deliverable: true` writes. */
  async function aNamedFile(workProductId: string, createdAt = new Date()) {
    const id = newId();
    const asset = await ctx.services.attachments.upload(companyId, { filename: "short-1.mp4", contentType: "video/mp4", bytes: videoFixture(), by: null, as: "deliverable" });
    await ctx.db.insert(artifacts).values({ id, companyId, kind: "video", title: "Short 1", assetId: asset.id, workProductId, createdAt });
    await ctx.services.documents.create(companyId, { ownerKind: "work_product", ownerId: workProductId, key: "deliverable", title: "Short 1", body: "Short 1" }, { kind: "user", id: ctx.operator.id }, { mediaArtifactId: id });
  }

  it("refuses the held done until the file is handed over, then names the stage and its owner in the request", async () => {
    const { functionId, typeId } = await theUploadChannel();
    await writeHold(functionId);
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Short 1" });
    const key = await aPublisher();
    const first = await done(task!.id, key);
    expect(first.status).toBe(409);
    // The stage before the last makes the file. Its owner's done waits for the hand-over, before any rule asks.
    expect((await first.json()).error).toMatchObject({ code: "nothing_handed_over" });
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task!.id))).toHaveLength(0);

    await aNamedFile(workProduct.id);
    await aWrittenTask(ctx, companyId, workProduct.id, "upload");
    const second = await done(task!.id, key);
    expect(second.status).toBe(409);
    const body = await second.json();
    expect(body.error.code).toBe("held");
    expect(body.error.message).toContain("Approve moves it to Upload, and Uploader gets the task: Uploaded and scheduled for its slot.");
  });

  /** 2026-11-19: the person approved Short 1 on "Review the final", then again on "Sign off the final" with the same file. */
  it("asks once for one file, and the Upload task gets no comment: the prompt gives the approved version", async () => {
    const { functionId, typeId, uploader } = await theUploadChannel();
    await writeHold(functionId);
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Short 1" });
    const key = await aPublisher();
    await aNamedFile(workProduct.id);
    const written = await aWrittenTask(ctx, companyId, workProduct.id, "upload");
    const held = await (await done(task!.id, key)).json();
    expect(held.error.code).toBe("held");
    // The lead files a sign-off in the same stage while the first request waits.
    const signOff = (await (await ctx.request("POST", `${base()}/tasks`, { title: "Sign off the final: Short 1", businessFunctionId: functionId, workProductId: workProduct.id, assignee: { kind: "agent", id: maker.id } })).json()) as Task;
    expect((await approveShown(held.error.details.requestId)).status).toBe(200);
    // The same file, on another task of the same stage: the approval stands.
    expect((await done(signOff.id, key, { resolution: "Signed off." })).status).toBe(200);
    const approvals = await ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve")));
    expect(approvals).toHaveLength(1);

    const inUpload = await ctx.services.workProducts.get(companyId, workProduct.id);
    expect(inUpload.stage?.key).toBe("upload");
    const upload = inUpload.tasks.items.find((item) => item.status === "todo" && item.assignee?.id === uploader.id)!;
    expect(upload.id).toBe(written.id);
    expect(await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, upload.id))).toHaveLength(0);
    expect((await workProductOfTask(ctx.db, companyId, upload.id))!.approved).toEqual({ version: 1, on: new Date().toISOString().slice(0, 10) });
  });

  it("asks again when a new file was handed over after the approval", async () => {
    const { functionId, typeId } = await theUploadChannel();
    await writeHold(functionId);
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Short 1" });
    const key = await aPublisher();
    await aNamedFile(workProduct.id, new Date(Date.now() - 60_000));
    await aWrittenTask(ctx, companyId, workProduct.id, "upload");
    const held = await (await done(task!.id, key)).json();
    const second = (await (await ctx.request("POST", `${base()}/tasks`, { title: "Render the final again: Short 1", businessFunctionId: functionId, workProductId: workProduct.id, assignee: { kind: "agent", id: maker.id } })).json()) as Task;
    await approveShown(held.error.details.requestId);
    await ctx.db.insert(artifacts).values({ id: newId(), companyId, kind: "text", title: "Short 1", body: "the new render", workProductId: workProduct.id, createdAt: new Date(Date.now() + 60_000) });
    const again = await done(second.id, key, { resolution: "Rendered again." });
    expect(again.status, await again.clone().text()).toBe(409);
    expect((await again.json()).error.code).toBe("held");
  });

  it("refuses an agent's done before any hold while the next stage has no task, and holds it when the task is written", async () => {
    const { functionId, typeId } = await theUploadChannel();
    await writeHold(functionId);
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Short 1" });
    const key = await aPublisher();
    await aNamedFile(workProduct.id);
    const refused = await done(task!.id, key);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatchObject({ code: "next_task_not_written", message: `Upload has an owner, Uploader, and no task, so the work does not move to it. workProductId ${workProduct.id}, stageKey "upload".` });
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task!.id))).toHaveLength(0);

    await aWrittenTask(ctx, companyId, workProduct.id, "upload");
    const held = await done(task!.id, key);
    expect(held.status).toBe(409);
    expect((await held.json()).error.code).toBe("held");
    expect((await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task!.id))).map((row) => [row.kind, row.status])).toEqual([["approve", "pending"]]);
  });

  it("the boss's yes fails with the sentence when the task of the next stage was cancelled while the done waited", async () => {
    const { functionId, typeId } = await theUploadChannel();
    await writeHold(functionId);
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Short 1" });
    await aNamedFile(workProduct.id);
    const written = await aWrittenTask(ctx, companyId, workProduct.id, "upload");
    const held = await (await done(task!.id, await aPublisher())).json();
    expect((await ctx.request("PATCH", `${base()}/tasks/${written.id}`, { status: "cancelled" })).status).toBe(200);

    const yes = await approveShown(held.error.details.requestId);
    expect(yes.status, await yes.clone().text()).toBe(200);
    expect(await yes.json()).toMatchObject({ status: "accepted", result: { effectState: "failed", effectError: `Upload has an owner, Uploader, and no task, so the work does not move to it. workProductId ${workProduct.id}, stageKey "upload".` } });
    expect(((await (await ctx.request("GET", `${base()}/tasks/${task!.id}`)).json()) as Task).status).toBe("in_review");
    expect((await ctx.services.workProducts.get(companyId, workProduct.id)).stage?.key).not.toBe("upload");
  });

  it("opens a task for the owner of a last stage, and the video goes out when that task is done", async () => {
    const { functionId, typeId, uploader } = await theUploadChannel();
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Short 1" });
    await aWrittenTask(ctx, companyId, workProduct.id, "upload");
    // MYORGA-818: the last stage takes a version that names its file.
    const refused = await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done", resolution: "Built." });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.code).toBe("no_media_for_version");
    await aNamedFile(workProduct.id);
    expect((await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done", resolution: "Built." })).status).toBe(200);
    const inUpload = await ctx.services.workProducts.get(companyId, workProduct.id);
    expect(inUpload.stage?.key).toBe("upload");
    expect(inUpload.sentOutAt).toBeNull();
    const upload = inUpload.tasks.items.find((item) => item.status === "todo" && item.assignee?.id === uploader.id)!;
    expect(upload).toBeDefined();
    expect((await ctx.request("PATCH", `${base()}/tasks/${upload.id}`, { status: "done", resolution: "Uploaded." })).status).toBe(200);
    expect((await ctx.services.workProducts.get(companyId, workProduct.id)).sentOutAt).not.toBeNull();
  });
});
