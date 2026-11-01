import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, approvalComments, approvals as approvalsTable, caseEvents, taskInteractions } from "@hindsight-os/db";
import type { Case, Rule, RuleSetting, Task } from "@hindsight-os/shared";
import { asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, silentLog, type TestContext } from "../test/harness";
import * as rulesRepo from "../repos/rules";
import { CLEAN_APPROVALS_BEFORE_AN_OFFER_20, QUIET_DAYS_AFTER_AN_OFFER_30, createRuleHoldService, offerFor, positionOf } from "./rule-holds";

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
const person = () => ({ kind: "user" as const, id: operatorId });

/** The words the server uses for the act. The type's label names the deliverable. */
const SEND_OUT = "Send out the short video";
const HOLD_EVERY_ONE = "Hold every short video for my approval before it goes out.";

/** The channel, with the one type a short video is. A short video is a deliverable. */
async function theChannel() {
  const made = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Generated Genius AI",
    slug: "generated-genius-ai",
    traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
    deliverableTypes: [{ key: "short-video", label: "Short video", completedBy: "publish", isDeliverable: true, fields: [] }],
  });
  return { functionId: made.id, typeId: made.deliverableTypes[0]!.id };
}

/** One video, filed under the function and its type. No pipeline, so the identifier is `CASE-n`. */
async function aVideo(functionId: string, typeId: string, title = "Why bridges stand up"): Promise<Case> {
  const res = await ctx.request("POST", `${base()}/cases`, { title, businessFunctionId: functionId, deliverableTypeId: typeId });
  if (res.status !== 201) throw new Error(`filing a video failed with ${res.status}: ${await res.text()}`);
  return (await res.json()) as Case;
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
    { name: "Generated Genius AI", variables: { team_name: "Media Network", handle: "@generatedgeniusai", subject: "how things work", format: "mostly Shorts", goal: "monetization" } },
    person(),
  );

const approvalsOfCompany = () => ctx.db.select().from(approvalsTable).where(eq(approvalsTable.companyId, companyId));

describe("where a deliverable sits", () => {
  it("reads a work item's position in the sequence from its identifier", () => {
    expect(positionOf("GGA-14")).toBe(14);
    expect(positionOf("CASE-1")).toBe(1);
    expect(positionOf("GGA")).toBeNull();
  });
});

describe("picking a solution", () => {
  it("writes one rule that holds every video, with a count of zero and no offer", async () => {
    const made = await pickTheChannel();
    const holds = (await ctx.services.rules.list(companyId, made.businessFunctionId)).filter((rule) => rule.act === "send_out_deliverable");
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({ source: "entry", status: "active", setting: null, cleanInARow: 0, changesAsked: 0, lastOfferedAt: null, offer: null });
  });
});

describe("what the rule answers", () => {
  it("allows with no rule, waits on every one, and allows again once the person drops the rule", async () => {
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
      expect(positionOf(video.identifier)).toBe(i);
      answers.push(await ctx.services.ruleHolds.check(companyId, functionId, video.id));
    }
    expect(answers).toEqual(["sample_allow", "sample_allow", "sample_allow", "sample_allow", "wait"]);
  });

  /** A sample that cannot place the work item has to ask. The alternative lets every act through. */
  it("waits on a sample with no work item to place", async () => {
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
    await ctx.services.rules.propose(companyId, { businessFunctionId: functionId, text: HOLD_EVERY_ONE, act: "send_out_deliverable", reason: "The last video had a typo." }, { kind: "agent", id: agent.id });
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

  const record = (over: Partial<Rule> = {}): Rule => ({
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f01",
    companyId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f03",
    businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f02",
    text: HOLD_EVERY_ONE,
    reason: null,
    act: "send_out_deliverable",
    setting: null,
    source: "entry",
    status: "active",
    cleanInARow: CLEAN_APPROVALS_BEFORE_AN_OFFER_20,
    changesAsked: 0,
    lastOfferedAt: null,
    replacesRuleId: null,
    retiredAt: null,
    createdBy: { kind: "user", id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f04" },
    createdAt: at,
    updatedAt: at,
    offer: null,
    ...over,
  });

  it("offers a sample of one in five once the count reaches the threshold, and nothing below it", () => {
    expect(offerFor(record())).toEqual({ sampleOneIn: 5 });
    expect(offerFor(record({ cleanInARow: CLEAN_APPROVALS_BEFORE_AN_OFFER_20 - 1 }))).toBeNull();
    // A rule on a sample already has nothing left to offer. Removing the hold is the person's choice.
    expect(offerFor(record({ setting: { sampleOneIn: 5 } }))).toBeNull();
    // The offer keeps the other parts of the setting.
    expect(offerFor(record({ setting: { publishAfterHours: 24 } }))).toEqual({ publishAfterHours: 24, sampleOneIn: 5 });
  });

  it("offers nothing on a rule that holds no deliverable, or on a rule that is not active", () => {
    expect(offerFor(record({ act: "spend" }))).toBeNull();
    expect(offerFor(record({ act: null }))).toBeNull();
    expect(offerFor(record({ status: "proposed" }))).toBeNull();
    expect(offerFor(record({ retiredAt: at }))).toBeNull();
  });

  it("waits 30 days after it offers, and asks again after that", () => {
    const now = new Date(at);
    const asked = (daysAgo: number) => new Date(now.getTime() - daysAgo * day).toISOString();
    expect(offerFor(record({ lastOfferedAt: asked(1) }), now)).toBeNull();
    expect(offerFor(record({ lastOfferedAt: asked(QUIET_DAYS_AFTER_AN_OFFER_30 - 1) }), now)).toBeNull();
    expect(offerFor(record({ lastOfferedAt: asked(QUIET_DAYS_AFTER_AN_OFFER_30 + 1) }), now)).toEqual({ sampleOneIn: 5 });
  });

  it("lists the offer on the rule once the record earns it", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId);
    for (let i = 0; i < CLEAN_APPROVALS_BEFORE_AN_OFFER_20; i += 1) await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 20, offer: { sampleOneIn: 5 } });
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
    for (let i = 0; i < CLEAN_APPROVALS_BEFORE_AN_OFFER_20; i += 1) await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    return { functionId, typeId, rule };
  }

  it("holds a sample once the person changes the rule to the offer, and the next video does not wait", async () => {
    const { functionId, typeId, rule } = await earnedTheOffer();
    const changed = await ctx.request("PATCH", `${base()}/rules/${rule.id}`, { text: "Hold one short video in five for my approval before it goes out.", setting: { sampleOneIn: 5 } });
    expect(changed.status, await changed.clone().text()).toBe(200);
    expect(await changed.json()).toMatchObject({ setting: { sampleOneIn: 5 }, cleanInARow: 20, offer: null });

    // The first video of the function is one of the four in five that go. The agent sends it out.
    const video = await aVideo(functionId, typeId, "The first one after the change");
    expect(positionOf(video.identifier)).toBe(1);
    const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, await aPublisher());
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).status).toBe("resolved");
  });

  it("leaves the rule and the count on a decline, and stops asking for 30 days", async () => {
    const { functionId, rule } = await earnedTheOffer();
    const declined = await ctx.request("POST", `${base()}/rules/${rule.id}/decline-offer`);
    expect(declined.status, await declined.clone().text()).toBe(200);
    const body = await declined.json();
    expect(body).toMatchObject({ id: rule.id, setting: null, cleanInARow: 20, changesAsked: 0, offer: null });
    expect(body.lastOfferedAt).not.toBeNull();
    expect(await currentRule(functionId)).toMatchObject({ id: rule.id, cleanInARow: 20, offer: null });
  });

  /** A rule waits for a person, so a person answers the offer. */
  it("refuses an agent that declines the offer", async () => {
    const { functionId, rule } = await earnedTheOffer();
    const refused = await ctx.request("POST", `${base()}/rules/${rule.id}/decline-offer`, undefined, await aPublisher());
    expect(refused.status).toBe(403);
    expect(await currentRule(functionId)).toMatchObject({ lastOfferedAt: null, offer: { sampleOneIn: 5 } });
  });

  it("refuses a decline of an offer it is not making", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId);
    const refused = await ctx.request("POST", `${base()}/rules/${rule.id}/decline-offer`);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.code).toBe("no_offer");
  });
});

describe("an agent sending out a deliverable a rule holds", () => {
  const eventsOf = (caseId: string) => ctx.db.select().from(caseEvents).where(eq(caseEvents.caseId, caseId));

  it("refuses the act with a 409, opens the approval that carries it, and writes the refusal on the work item", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const video = await aVideo(functionId, typeId);
    const key = await aPublisher();

    const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("held");
    expect(body.error.message).toContain(`${SEND_OUT} waits for a person. The rule says: ${HOLD_EVERY_ONE}`);

    const [approval] = await approvalsOfCompany();
    expect(approval).toMatchObject({ status: "pending", effect: { kind: "publish_deliverable", caseId: video.id }, effectState: "pending" });
    expect(approval?.payload).toMatchObject({ ruleId: rule.id, caseId: video.id });
    expect(approval?.title).toBe(`${SEND_OUT}: ${video.identifier}`);
    expect(body.error.details).toMatchObject({ approvalId: approval?.id, ruleId: rule.id });

    // The refusal is a sentence on the work item, naming the rule and the approval it waits for.
    const refusal = (await eventsOf(video.id)).find((event) => event.data.refused === true);
    expect(refusal?.data).toMatchObject({ ruleId: rule.id, approvalId: approval?.id });
    expect(String(refusal?.data.body)).toContain(`${SEND_OUT} waits for a person`);

    // The work item is still open: the act did not happen.
    const after = (await (await ctx.request("GET", `${base()}/cases/${video.id}`)).json()) as Case;
    expect(after.status).toBe("open");
  });

  /** The battlecards run on 2026-10-30: the Writer resolved CASE-10 twice, and the person saw two approvals for one card. */
  it("refuses a second try with the approval the first opened, and opens no second one", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const video = await aVideo(functionId, typeId);
    const key = await aPublisher();

    const first = await (await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key)).json();
    const again = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it, again." }, key);
    expect(again.status).toBe(409);
    expect((await again.json()).error.details.approvalId).toBe(first.error.details.approvalId);
    expect(await approvalsOfCompany()).toHaveLength(1);
  });

  it("sends it out with no rule, and opens no approval", async () => {
    const { functionId, typeId } = await theChannel();
    const video = await aVideo(functionId, typeId);
    const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, await aPublisher());
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).status).toBe("resolved");
    expect(await approvalsOfCompany()).toHaveLength(0);
  });

  it("sends out four of five on a sample of one in five, and waits on the fifth", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId, { sampleOneIn: 5 });
    const key = await aPublisher();
    const codes: number[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const video = await aVideo(functionId, typeId, `Video ${i}`);
      codes.push((await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key)).status);
    }
    expect(codes).toEqual([200, 200, 200, 200, 409]);
    expect(await approvalsOfCompany()).toHaveLength(1);
  });

  /** Only a deliverable goes out, so a rule holds nothing else. */
  it("does not hold a work item that is not a deliverable", async () => {
    const { functionId } = await theChannel();
    await writeHold(functionId);
    const res = await ctx.request("POST", `${base()}/cases`, { title: "Tidy the notes", businessFunctionId: functionId });
    const work = (await res.json()) as Case;
    const done = await ctx.request("POST", `${base()}/cases/${work.id}/resolve`, { resolution: "Tidied them." }, await aPublisher());
    expect(done.status, await done.clone().text()).toBe(200);
  });

  /** A rule waits for a person, and the person is already here. A person sending out the video is not held. */
  it("lets the operator finish the work item the agent was refused", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const video = await aVideo(functionId, typeId);
    const key = await aPublisher();
    expect((await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key)).status).toBe(409);
    expect((await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "I published it." })).status).toBe(200);
  });

  /** An agent can never decide the approval a rule opened. The claim is granted to nobody. */
  it("refuses an agent that tries to approve the act it was refused", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const video = await aVideo(functionId, typeId);
    const key = await aPublisher();
    expect((await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key)).status).toBe(409);
    const [approval] = await approvalsOfCompany();
    const refused = await ctx.request("POST", `${base()}/approvals/${approval!.id}/approve`, { decisionNote: "" }, key);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.code).toBe("operator_only");

    // The act did not happen either: the effect waits, and the work item is still open.
    const [after] = await approvalsOfCompany();
    expect(after).toMatchObject({ status: "pending", effectState: "pending", effectError: null });
    expect(((await (await ctx.request("GET", `${base()}/cases/${video.id}`)).json()) as Case).status).toBe("open");
  });
});

/**
 * Saying yes does the act, and counts.
 *
 * A decision runs the act, says where the act got to, and counts the decision on the rule the offer rests on.
 */
describe("a person deciding the act an agent was refused", () => {
  /** The agent is refused, which is the only way an approval carrying the act is opened. */
  async function refusedVideo(functionId: string, typeId: string, key: Record<string, string>, title: string) {
    const video = await aVideo(functionId, typeId, title);
    const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key);
    expect(res.status).toBe(409);
    const approvalId = String((await res.json()).error.details.approvalId);
    return { video, approvalId };
  }

  const caseOf = async (caseId: string) => (await (await ctx.request("GET", `${base()}/cases/${caseId}`)).json()) as Case;
  const approvalOf = async (approvalId: string) => (await approvalsOfCompany()).find((row) => row.id === approvalId);

  it("sends out the video, says the act is done, and counts one clean approval", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const { video, approvalId } = await refusedVideo(functionId, typeId, key, "Why bridges stand up");

    const decided = await ctx.request("POST", `${base()}/approvals/${approvalId}/approve`, { decisionNote: "Good one." });
    expect(decided.status, await decided.clone().text()).toBe(200);
    expect(await decided.json()).toMatchObject({ status: "approved", effectState: "done", effectError: null });

    const after = await caseOf(video.id);
    expect(after.status).toBe("resolved");
    expect(after.resolution).toBe(`${SEND_OUT}. A person approved it.`);
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 1, changesAsked: 0 });
  });

  it("counts three clean approvals, then a change asked, then two more: two in a row and one change", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const decide = async (verb: "approve" | "request-revision", title: string) => {
      const { approvalId } = await refusedVideo(functionId, typeId, key, title);
      const res = await ctx.request("POST", `${base()}/approvals/${approvalId}/${verb}`, { decisionNote: verb === "approve" ? "" : "Cut the first ten seconds." });
      expect(res.status, await res.clone().text()).toBe(200);
    };
    for (const title of ["One", "Two", "Three"]) await decide("approve", title);
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 3, changesAsked: 0 });
    await decide("request-revision", "Four");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
    for (const title of ["Five", "Six"]) await decide("approve", title);
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 2, changesAsked: 1 });
  });

  /** A person changed the rule while the approval waited. The count goes on the rule as it is now. */
  it("counts the decision on the current row when the person changed the rule after the approval opened", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const key = await aPublisher();
    const { approvalId } = await refusedVideo(functionId, typeId, key, "One");
    const changed = await ctx.services.rules.change(companyId, rule.id, { text: "Hold every short video for me before it goes out." }, person());
    expect((await ctx.request("POST", `${base()}/approvals/${approvalId}/approve`, {})).status).toBe(200);
    expect(await currentRule(functionId)).toMatchObject({ id: changed.id, cleanInARow: 1 });
  });

  /** A change retires the row at the same moment a decision counts. The count never lands on the retired row. */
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

  /** A card sent back with a note. The agent that asked must read the note, or the card waits for ever. */
  it("wakes the agent that asked, with the person's note, when the person sends the act back", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const { video, approvalId } = await refusedVideo(functionId, typeId, key, "Too long");
    const [approval] = await approvalsOfCompany();

    const res = await ctx.request("POST", `${base()}/approvals/${approvalId}/request-revision`, { decisionNote: "Cut the first ten seconds." });
    expect(res.status, await res.clone().text()).toBe(200);

    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, approval!.requestedById!));
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ reason: "commented" });
    expect(wakes[0]?.payload).toMatchObject({ sentBack: { approvalId, caseId: video.id, identifier: video.identifier, note: "Cut the first ten seconds." } });
  });

  /**
   * The battlecards run on 2026-10-31. The Writer was held while it worked on MEMORY-2, and the card had no task of
   * its own. The approval linked to no task, so MEMORY-2 named no approval, and the approval woke the Writer on no task.
   */
  it("links the approval to the task the agent's run works on, says so on that task, and wakes the agent on it", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const writer = (await hireAgent(ctx, companyId, { role: "designer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = await createTask(ctx, companyId, { title: "Write the first card", assignee: { kind: "agent", id: writer.id } });
    const run = await startRun(ctx, companyId, writer.id, task.id);
    const video = await aVideo(functionId, typeId);

    const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, boundAgent(writer.apiKey.token, run.id));
    expect(res.status).toBe(409);
    const refused = await res.json();
    const approvalId = String(refused.error.details.approvalId);
    expect(refused.error.message).not.toContain(approvalId);

    const waiting = await (await ctx.request("GET", `${base()}/tasks/${task.id}`)).json();
    expect(waiting.blockedReason).toMatchObject({ code: "approval_pending", params: { agent: "Writer", title: `${SEND_OUT}: ${video.identifier}` } });

    // The Writer blocked MEMORY-2 anyway, with the approval id as its reason. The approval keeps the task's sentence.
    const blocked = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: `The operator must clear approval ${approvalId}.` }, boundAgent(writer.apiKey.token, run.id));
    expect(blocked.status).toBe(200);
    const stillWaiting = await (await ctx.request("GET", `${base()}/tasks/${task.id}`)).json();
    expect(stillWaiting.blockedReason).toMatchObject({ code: "approval_pending" });

    expect((await ctx.request("POST", `${base()}/approvals/${approvalId}/approve`, {})).status).toBe(200);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, writer.id));
    expect(wakes.find((wake) => wake.reason === "approval_approved")).toMatchObject({ taskId: task.id });
    const after = await (await ctx.request("GET", `${base()}/tasks/${task.id}`)).json();
    // The test's run is still open, so the wake waits for it to end. Neither the approval nor the agent's words hold the task.
    expect(after.blockedReason).toMatchObject({ code: "deferred", params: { agent: "Writer" } });
  });

  /** The second try after a change asked. The person must see the card again, on the same approval. */
  it("puts a sent-back act in front of the person again on the next try, on the same approval", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const { video, approvalId } = await refusedVideo(functionId, typeId, key, "Too long");
    expect((await ctx.request("POST", `${base()}/approvals/${approvalId}/request-revision`, { decisionNote: "Cut it." })).status).toBe(200);

    const again = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Cut it." }, key);
    expect(again.status).toBe(409);
    expect((await again.json()).error.details.approvalId).toBe(approvalId);
    const rows = await approvalsOfCompany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pending", decisionNote: null });
  });

  /** A rejection counts as a change asked, and the act never happens. */
  it("leaves the work item open on a rejection, and says the act did not happen", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const { video, approvalId } = await refusedVideo(functionId, typeId, key, "Not this one");

    expect((await ctx.request("POST", `${base()}/approvals/${approvalId}/reject`, { decisionNote: "Wrong subject." })).status).toBe(200);
    expect(await approvalOf(approvalId)).toMatchObject({ status: "rejected", effectState: "failed", effectError: "A person refused it, so the act did not happen." });
    expect((await caseOf(video.id)).status).toBe("open");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
  });

  /**
   * An act that fails after the person said yes.
   *
   * The row keeps the decision and reads `failed` with the reason, and the work item is untouched. Here the act
   * fails because the work item it names belongs to another organization, so this organization's close cannot find it.
   */
  it("says why the act failed, leaves the work item open, and still counts the approval", async () => {
    const { functionId } = await theChannel();
    const rule = await writeHold(functionId);
    const elsewhere = await createCompany(ctx, { name: "Another organization", slug: "another-organization" });
    const elsewhereTeam = await createTeam(ctx, elsewhere.id, { name: "Another team", slug: "another-team" });
    const theirFunction = await createBusinessFunction(ctx, elsewhere.id, {
      teamId: elsewhereTeam.id,
      name: "Their channel",
      slug: "their-channel",
      traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
      deliverableTypes: [{ key: "short-video", label: "Short video", completedBy: "publish", isDeliverable: true, fields: [] }],
    });
    const theirVideo = (await (
      await ctx.request("POST", `/api/v1/companies/${elsewhere.id}/cases`, { title: "Theirs", businessFunctionId: theirFunction.id, deliverableTypeId: theirFunction.deliverableTypes[0]!.id })
    ).json()) as Case;

    const approval = await ctx.services.approvals.create(
      companyId,
      {
        title: `${SEND_OUT}: theirs`,
        rationale: `${SEND_OUT} waits for a person.`,
        payload: { ruleId: rule.id, caseId: theirVideo.id },
        subject: { kind: "task_action", action: SEND_OUT, taskIdentifier: theirVideo.identifier, taskTitle: "Theirs", taskId: null },
        taskIds: [],
        effect: { kind: "publish_deliverable", caseId: theirVideo.id },
      },
      person(),
    );

    const decided = await ctx.request("POST", `${base()}/approvals/${approval.id}/approve`, { decisionNote: "" });
    expect(decided.status).toBe(200);
    const body = await decided.json();
    expect(body.status).toBe("approved");
    expect(body.effectState).toBe("failed");
    expect(String(body.effectError)).toContain("not found");

    const theirs = (await (await ctx.request("GET", `/api/v1/companies/${elsewhere.id}/cases/${theirVideo.id}`)).json()) as Case;
    expect(theirs.status).toBe("open");
    // The count records what the person decided. An act that failed afterwards is not a change they asked for.
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 1, changesAsked: 0 });
  });
});

/**
 * Nobody answers.
 *
 * A rule with `publishAfterHours` sends the deliverable out when its approval waits that long. The approval
 * says why, so the person reads what happened and who did it.
 */
describe("a rule that sends it out when nobody answers", () => {
  const HOURS_24 = 24;
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);

  async function waitingVideo(setting: RuleSetting) {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId, setting, "Hold every short video for a day before it goes out.");
    const video = await aVideo(functionId, typeId);
    const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, await aPublisher());
    expect(res.status).toBe(409);
    const approvalId = String((await res.json()).error.details.approvalId);
    return { functionId, video, approvalId };
  }

  const age = (approvalId: string, hours: number) => ctx.db.update(approvalsTable).set({ createdAt: hoursAgo(hours), pendingSince: hoursAgo(hours) }).where(eq(approvalsTable.id, approvalId));
  const commentsOf = (approvalId: string) => ctx.db.select().from(approvalComments).where(and(eq(approvalComments.companyId, companyId), eq(approvalComments.approvalId, approvalId)));

  it("approves an approval that waited longer than the rule allows, sends the video out, and says why", async () => {
    const { functionId, video, approvalId } = await waitingVideo({ publishAfterHours: HOURS_24 });
    await age(approvalId, HOURS_24 + 1);

    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(1);

    const [approval] = await approvalsOfCompany();
    expect(approval).toMatchObject({ id: approvalId, status: "approved", effectState: "done", decidedByKind: "system" });
    const sentence = `Nobody answered in ${HOURS_24} hours, so it went out as the rule says.`;
    expect((await commentsOf(approvalId)).map((row) => row.body)).toEqual([sentence]);
    const after = (await (await ctx.request("GET", `${base()}/cases/${video.id}`)).json()) as Case;
    expect(after).toMatchObject({ status: "resolved", resolution: `${SEND_OUT}. ${sentence}` });
    // Nobody decided, so the count the offer rests on does not move.
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 0 });
  });

  it("leaves an approval that has not waited long enough", async () => {
    const { approvalId } = await waitingVideo({ publishAfterHours: HOURS_24 });
    await age(approvalId, HOURS_24 - 1);
    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
    expect((await approvalsOfCompany())[0]).toMatchObject({ status: "pending" });
  });

  it("never sends out a video the person sent back", async () => {
    const sentBack = await waitingVideo({ publishAfterHours: HOURS_24 });
    expect((await ctx.request("POST", `${base()}/approvals/${sentBack.approvalId}/request-revision`, { decisionNote: "Cut it." })).status).toBe(200);
    await age(sentBack.approvalId, HOURS_24 + 1);
    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
    expect((await approvalsOfCompany())[0]).toMatchObject({ status: "revision_requested" });
  });

  it("does not send out on a rule with no hours", async () => {
    const { approvalId } = await waitingVideo({});
    await age(approvalId, 1000);
    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
    expect((await approvalsOfCompany())[0]).toMatchObject({ status: "pending" });
  });

  /** The person changes the hours while the approval waits. The rule as it is now decides. */
  it("reads the hours from the rule as it is now", async () => {
    const { functionId, approvalId } = await waitingVideo({ publishAfterHours: 1000 });
    await age(approvalId, HOURS_24 + 1);
    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
    const rule = await currentRule(functionId);
    await ctx.services.rules.change(companyId, rule.id, { setting: { publishAfterHours: HOURS_24 } }, person());
    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(1);
  });
  /**
   * A person asks for a change after the sweep read the approval and before it approves.
   * The sweep approves only a row that is still pending under its lock, so the person's answer stands.
   */
  it("never overrides a change a person asked between the read and the approve", async () => {
    const { video, approvalId } = await waitingVideo({ publishAfterHours: HOURS_24 });
    await age(approvalId, HOURS_24 + 1);
    const real = ctx.services.approvals;
    const racing = createRuleHoldService({
      db: ctx.db,
      log: silentLog,
      approvals: {
        createWithin: real.createWithin,
        reopenWithin: real.reopenWithin,
        comment: real.comment,
        approveIfStillPending: async (...args) => {
          await real.requestRevision(companyId, approvalId, "Cut the first ten seconds.", person());
          return real.approveIfStillPending(...args);
        },
      },
      requests: ctx.services.interactions,
    });

    expect(await racing.sendOutOverdue(new Date())).toBe(0);
    expect((await approvalsOfCompany())[0]).toMatchObject({ status: "revision_requested", decisionNote: "Cut the first ten seconds.", effectState: "pending" });
    expect(await commentsOf(approvalId)).toHaveLength(0);
    expect(((await (await ctx.request("GET", `${base()}/cases/${video.id}`)).json()) as Case).status).toBe("open");
  });

  /** The agent makes the change and tries again. The card waits the full time again from that moment. */
  it("counts the wait again from the moment a sent-back card is made again", async () => {
    const { video, approvalId } = await waitingVideo({ publishAfterHours: HOURS_24 });
    await age(approvalId, HOURS_24 + 1);
    expect((await ctx.request("POST", `${base()}/approvals/${approvalId}/request-revision`, { decisionNote: "Cut it." })).status).toBe(200);
    const again = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Cut it." }, await aPublisher());
    expect(again.status).toBe(409);
    expect((await approvalsOfCompany())[0]).toMatchObject({ status: "pending" });

    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
    expect((await approvalsOfCompany())[0]).toMatchObject({ status: "pending" });
    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date(Date.now() + (HOURS_24 + 1) * 60 * 60 * 1000))).toBe(1);
  });
});

/**
 * Part 3, Tasks 3.3 and 3.14: done on a deliverable task sends it out.
 *
 * The rule of Part 1 holds it there. An agent that marks the task done gets a 409, the task stays in review, and an
 * `approve` request appears on the task. The person approves, and the task is done.
 */
describe("an agent marking a deliverable task done", () => {
  const aVideoTask = async (typeId: string, title = "Why bridges stand up") => {
    const res = await ctx.request("POST", `${base()}/tasks`, { title, deliverableTypeId: typeId });
    if (res.status !== 201) throw new Error(`creating a video task failed with ${res.status}: ${await res.text()}`);
    return (await res.json()) as Task;
  };
  const taskOf = async (taskId: string) => (await (await ctx.request("GET", `${base()}/tasks/${taskId}`)).json()) as Task;
  const done = (taskId: string, key: Record<string, string>, body: Record<string, unknown> = {}) => ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "done", ...body }, key);
  const requestsOfCompany = () => ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId));
  const requestOf = async (id: string) => (await requestsOfCompany()).find((row) => row.id === id);
  const decide = (id: string, verb: "accept" | "reject" | "request-change", body: Record<string, unknown> = {}) => ctx.request("POST", `${base()}/interactions/${id}/${verb}`, body);
  /** The agent is refused, which is the only way a request that carries the act is opened. */
  const refused = async (typeId: string, key: Record<string, string>, title?: string) => {
    const video = await aVideoTask(typeId, title);
    const res = await done(video.id, key);
    expect(res.status).toBe(409);
    return { video, requestId: String((await res.json()).error.details.requestId) };
  };

  it("with a hold rule, the task stays in review and a pending approve request to send it out appears on it", async () => {
    const { functionId, typeId } = await theChannel();
    const rule = await writeHold(functionId);
    const video = await aVideoTask(typeId);
    const res = await done(video.id, await aPublisher());
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; message: string; details: { requestId: string; ruleId: string; taskId: string } } };
    expect(body.error.code).toBe("held");
    expect(body.error.message).toContain(`${SEND_OUT} waits for a person. The rule says: ${HOLD_EVERY_ONE}`);
    expect(body.error.message).not.toContain(body.error.details.requestId);
    expect(body.error.details).toMatchObject({ ruleId: rule.id, taskId: video.id });

    const after = await taskOf(video.id);
    expect(after.status).toBe("in_review");
    expect(after.completedAt).toBeNull();
    expect(after.blockedReason).toMatchObject({ code: "approval_pending" });
    const [request] = await requestsOfCompany();
    expect(request).toMatchObject({ id: body.error.details.requestId, taskId: video.id, kind: "approve", status: "pending", title: `${SEND_OUT}: ${video.identifier}` });
    expect(request?.payload).toMatchObject({ effect: { kind: "send_out", taskId: video.id }, ruleId: rule.id, subject: { kind: "task_action", action: SEND_OUT, taskId: video.id } });
    expect(request?.pendingSince).toBeInstanceOf(Date);
    // The old store gets nothing.
    expect(await approvalsOfCompany()).toEqual([]);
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

  it("the person approves, and the task is done with its resolution, and one clean approval counts", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const { video, requestId } = await refused(typeId, await aPublisher());

    const decided = await decide(requestId, "accept", { note: "Good one." });
    expect(decided.status, await decided.clone().text()).toBe(200);
    expect(await decided.json()).toMatchObject({ status: "accepted", result: { note: "Good one.", effectState: "done", effectError: null } });
    const after = await taskOf(video.id);
    expect(after.status).toBe("done");
    expect(after.completedAt).not.toBeNull();
    expect(after.resolution).toBe(`${SEND_OUT}. A person approved it.`);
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

  it("the agent's own resolution is the one the task keeps when the person approves", async () => {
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

  it("asking for a change records the note, leaves the task open, and wakes the agent with the note", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const publisher = (await hireAgent(ctx, companyId, { role: "designer", name: "Publisher" })) as { id: string; apiKey: { token: string } };
    const { video, requestId } = await refused(typeId, asAgent(publisher.apiKey.token));

    const res = await decide(requestId, "request-change", { note: "Shorter, please." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "change_requested", result: { note: "Shorter, please." }, changesRequested: 1 });
    expect((await taskOf(video.id)).status).toBe("in_review");

    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, publisher.id));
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

  it("the next try after a change puts the same request in front of the person, pending again from now", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const key = await aPublisher();
    const { video, requestId } = await refused(typeId, key);
    const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await ctx.db.update(taskInteractions).set({ pendingSince: longAgo }).where(eq(taskInteractions.id, requestId));
    expect((await decide(requestId, "request-change", { note: "Shorter, please." })).status).toBe(200);

    const again = await done(video.id, key);
    expect(again.status).toBe(409);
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
    expect(await requestOf(requestId)).toMatchObject({ status: "rejected", result: { note: "Wrong subject.", effectState: "failed", effectError: "A person refused it, so the act did not happen." } });
    expect((await taskOf(video.id)).status).toBe("in_review");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
  });

  it("says why the act failed when the task was closed meanwhile, and still counts the approval", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const { video, requestId } = await refused(typeId, await aPublisher());
    // The person cancels the task by hand while the request waits.
    expect((await ctx.request("PATCH", `${base()}/tasks/${video.id}`, { status: "cancelled" })).status).toBe(200);
    const decided = await decide(requestId, "accept");
    expect(decided.status).toBe(200);
    const body = await decided.json();
    expect(body).toMatchObject({ status: "accepted", result: { effectState: "failed" } });
    expect(String(body.result.effectError)).toContain("cancelled");
    expect(await currentRule(functionId)).toMatchObject({ cleanInARow: 1, changesAsked: 0 });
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

  it("the person marking a deliverable task done is never held", async () => {
    const { functionId, typeId } = await theChannel();
    await writeHold(functionId);
    const video = await aVideoTask(typeId);
    const res = await ctx.request("PATCH", `${base()}/tasks/${video.id}`, { status: "done" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Task).status).toBe("done");
    expect(await requestsOfCompany()).toEqual([]);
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

    it("leaves a request that has not waited long enough", async () => {
      const { requestId } = await waiting({ publishAfterHours: HOURS_24 });
      await age(requestId, HOURS_24 - 1);
      expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
      expect(await requestOf(requestId)).toMatchObject({ status: "pending" });
    });

    it("never sends out a task the person sent back", async () => {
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

    it("never overrides a change a person asked between the read and the approve", async () => {
      const { video, requestId } = await waiting({ publishAfterHours: HOURS_24 });
      await age(requestId, HOURS_24 + 1);
      const real = ctx.services.interactions;
      const racing = createRuleHoldService({
        db: ctx.db,
        log: silentLog,
        approvals: ctx.services.approvals,
        requests: {
          requestApprovalWithin: real.requestApprovalWithin,
          reopenWithin: real.reopenWithin,
          approveIfStillPending: async (...args) => {
            await real.requestChange(companyId, requestId, { note: "Cut the first ten seconds." }, person());
            return real.approveIfStillPending(...args);
          },
        },
      });
      expect(await racing.sendOutOverdue(new Date())).toBe(0);
      expect(await requestOf(requestId)).toMatchObject({ status: "change_requested", result: { note: "Cut the first ten seconds.", effectState: "pending" } });
      expect((await taskOf(video.id)).status).toBe("in_review");
    });

    it("counts the wait again from the moment a sent-back request is made again", async () => {
      const key = await aPublisher();
      const { functionId, typeId } = await theChannel();
      await writeHold(functionId, { publishAfterHours: HOURS_24 }, "Hold every short video for a day before it goes out.");
      const { video, requestId } = await refused(typeId, key);
      await age(requestId, HOURS_24 + 1);
      expect((await decide(requestId, "request-change", { note: "Cut it." })).status).toBe(200);
      expect((await done(video.id, key)).status).toBe(409);
      expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
      expect(await requestOf(requestId)).toMatchObject({ status: "pending" });
      expect(await ctx.services.ruleHolds.sendOutOverdue(new Date(Date.now() + (HOURS_24 + 1) * 60 * 60 * 1000))).toBe(1);
    });
  });
});
