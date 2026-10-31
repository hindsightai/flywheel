import { eq } from "drizzle-orm";
import { agentWakeupRequests, approvals as approvalsTable, caseEvents, stops as stopsTable } from "@hindsight-os/db";
import { ORDER_TO_CASH, RUN_A_YOUTUBE_CHANNEL, Solution, type Case, type SolutionInput, type StopRecord } from "@hindsight-os/shared";
import { asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { stopsOf } from "./solutions";
import { ANY_CHANGE, CLEAN_APPROVALS_BEFORE_AN_OFFER_20, FIRST_MESSAGE, QUIET_DAYS_AFTER_AN_OFFER_30, actKeyOf, offerFor, positionOf } from "./stops";

/**
 * Stops: the acts a function waits on a person for.
 *
 * Three questions. What a pick writes. What the setting answers an act path. And what the server does to an
 * agent that acts past a stop.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let operatorId: string;

beforeAll(async () => {
  // Its own database: a pick is one transaction of some forty statements and holds the company row lock across
  // every one of them. A suite sharing the database would stall on its own truncate while that lock is held.
  ctx = await createTestContext({}, { databaseSuffix: "stops" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
  operatorId = ctx.operator.id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;

/** The channel, with the one type a short video is. `publish` is the act that finishes one. */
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

/** An agent with a key, which is the only caller a stop refuses. */
async function aPublisher(): Promise<Record<string, string>> {
  const agent = (await hireAgent(ctx, companyId, { role: "designer", name: "Publisher" })) as { apiKey: { token: string } };
  return asAgent(agent.apiKey.token);
}

const writeStop = (functionId: string, over: Partial<{ key: string; act: string; startsAt: "every_one" | "a_sample" | "never"; canLoosenTo: ("every_one" | "a_sample" | "never")[] }> = {}) =>
  ctx.services.stops.createWithin(ctx.db, companyId, functionId, {
    key: over.key ?? "publish",
    act: over.act ?? "Publish to YouTube",
    startsAt: over.startsAt ?? "every_one",
    canLoosenTo: over.canLoosenTo ?? ["a_sample", "never"],
  });

const pickTheChannel = () =>
  ctx.services.solutions.instantiate(
    companyId,
    "run-a-youtube-channel",
    { name: "Generated Genius AI", variables: { team_name: "Media Network", handle: "@generatedgeniusai", subject: "how things work", format: "mostly Shorts", goal: "monetization" } },
    { kind: "user", id: operatorId },
  );

describe("what the solution declares", () => {
  it("reads the act key of a work item from the act its type names", () => {
    expect(actKeyOf("publish")).toBe("publish");
    // A work item with no type, and a type nothing completes, both fall under the any-change default.
    expect(actKeyOf(null)).toBe(ANY_CHANGE);
    expect(actKeyOf("Send the invoice")).toBe("send-the-invoice");
  });

  it("reads a work item's position in the sequence from its identifier", () => {
    expect(positionOf("GGA-14")).toBe(14);
    expect(positionOf("CASE-1")).toBe(1);
    expect(positionOf("GGA")).toBeNull();
  });

  it("writes every STOPS AT line and adds no default, because both solutions declare their stops", () => {
    expect(stopsOf(RUN_A_YOUTUBE_CHANNEL).map((stop) => stop.key)).toEqual(["publish", "change-the-strategy", "reply-to-a-comment"]);
    expect(stopsOf(ORDER_TO_CASH).map((stop) => stop.key)).toEqual(["send-the-invoice", "send-any-email", "write-off-a-debt"]);
  });

  /** Spec section 9, the first starting default: a function with no deliverable asks before it changes anything. */
  it("gives a solution that declares no stop and no deliverable an every-one stop on any change", () => {
    const declared: SolutionInput = {
      ...(RUN_A_YOUTUBE_CHANNEL as unknown as SolutionInput),
      key: "keep-the-systems-up",
      produces: [],
      behavesLike: "incident",
      stopsAt: [],
    };
    const stops = stopsOf(Solution.parse(declared));
    expect(stops).toEqual([{ key: ANY_CHANGE, act: "Any change it makes", startsAt: "every_one", canLoosenTo: ["a_sample"] }]);
  });

  /**
   * Spec section 9, the second starting default: a function that talks to a customer asks before the first
   * message. Order to cash is both defaults at once: it declares no deliverable and it works with a customer.
   */
  it("gives a solution that declares no stop and works outside the company both starting defaults", () => {
    const declared: SolutionInput = { ...(ORDER_TO_CASH as unknown as SolutionInput), key: "chase-the-money", stopsAt: [] };
    const stops = stopsOf(Solution.parse(declared));
    expect(stops.map((stop) => stop.key)).toEqual([ANY_CHANGE, FIRST_MESSAGE]);
    for (const stop of stops) expect(stop).toMatchObject({ startsAt: "every_one", canLoosenTo: ["a_sample"] });
  });
});

describe("picking a solution", () => {
  it("leaves three stops, with publish at every one and a reply to a comment at never", async () => {
    const made = await pickTheChannel();
    expect(made.stopIds).toHaveLength(3);
    const stops = await ctx.services.stops.listForFunction(companyId, made.businessFunctionId);
    expect(stops.map((stop) => stop.actKey).sort()).toEqual(["change-the-strategy", "publish", "reply-to-a-comment"]);
    const by = (actKey: string) => stops.find((stop) => stop.actKey === actKey)!;
    expect(by("publish")).toMatchObject({ act: "Publish to YouTube", setting: "every_one", canLoosenTo: ["a_sample", "never"], sampleOneIn: 5, cleanInARow: 0, changesAsked: 0, lastOfferedAt: null });
    expect(by("reply-to-a-comment")).toMatchObject({ setting: "never", canLoosenTo: [] });
    // The strategy stop never loosens, which is the case decision 3 exists for.
    expect(by("change-the-strategy")).toMatchObject({ setting: "every_one", canLoosenTo: [] });
  });

  it("names each act once per function", async () => {
    const { functionId } = await theChannel();
    await writeStop(functionId);
    await expect(writeStop(functionId)).rejects.toThrow();
  });
});

describe("moving a setting", () => {
  it("loosens only to a setting the solution offered, and tightens whatever it offered", async () => {
    const { functionId } = await theChannel();
    await writeStop(functionId, { key: "reply-to-a-comment", act: "Reply to a comment", startsAt: "never", canLoosenTo: [] });
    await writeStop(functionId, { key: "publish", startsAt: "every_one", canLoosenTo: ["a_sample"] });
    // `never` is not on the publish stop's list, so it is refused even from the Boss.
    await expect(ctx.services.stops.setSetting(companyId, functionId, "publish", "never")).rejects.toThrow(/loosens to a sample/);
    expect((await ctx.services.stops.setSetting(companyId, functionId, "publish", "a_sample")).setting).toBe("a_sample");
    // Tightening is always allowed: a stop with an empty list still goes back to every one.
    expect((await ctx.services.stops.setSetting(companyId, functionId, "reply-to-a-comment", "every_one")).setting).toBe("every_one");
    await expect(ctx.services.stops.setSetting(companyId, functionId, "reply-to-a-comment", "never")).rejects.toThrow(/never loosens/);
  });

  it("counts clean approvals in a row, and a change asked sets the count back to zero", async () => {
    const { functionId } = await theChannel();
    await writeStop(functionId);
    for (let i = 0; i < 3; i += 1) await ctx.services.stops.recordClean(companyId, functionId, "publish");
    await ctx.services.stops.recordChange(companyId, functionId, "publish");
    await ctx.services.stops.recordClean(companyId, functionId, "publish");
    const stop = await ctx.services.stops.recordClean(companyId, functionId, "publish");
    expect(stop).toMatchObject({ cleanInARow: 2, changesAsked: 1 });
  });
});

/**
 * When the product offers to loosen a stop.
 *
 * The rule reads the record and answers what to offer. It writes nothing. A person moves a setting, and nothing
 * else does.
 */
describe("the offer to loosen", () => {
  const at = "2026-10-29T12:00:00.000Z";
  const day = 24 * 60 * 60 * 1000;

  const record = (over: Partial<StopRecord> = {}): StopRecord => ({
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f01",
    companyId,
    businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f02",
    actKey: "publish",
    act: "Publish to YouTube",
    setting: "every_one",
    sampleOneIn: 5,
    canLoosenTo: ["a_sample", "never"],
    cleanInARow: CLEAN_APPROVALS_BEFORE_AN_OFFER_20,
    changesAsked: 0,
    lastOfferedAt: null,
    createdAt: at,
    updatedAt: at,
    ...over,
  });

  it("offers the first looser setting the solution declared, and offers nothing below the threshold", () => {
    expect(offerFor(record())).toBe("a_sample");
    expect(offerFor(record({ cleanInARow: CLEAN_APPROVALS_BEFORE_AN_OFFER_20 - 1 }))).toBeNull();
    // On a sample already, the next value in the declared order is the one left.
    expect(offerFor(record({ setting: "a_sample" }))).toBe("never");
    // On the loosest setting the solution declared, there is nothing left to offer.
    expect(offerFor(record({ setting: "never" }))).toBeNull();
  });

  /** Decision 3: a stop with an empty list never loosens. The YouTube `change-the-strategy` stop is that case. */
  it("never offers a stop the solution says never loosens, whatever the count says", () => {
    expect(offerFor(record({ canLoosenTo: [], cleanInARow: 1000 }))).toBeNull();
    expect(offerFor(record({ canLoosenTo: ["every_one"], cleanInARow: 1000 }))).toBeNull();
  });

  it("waits 30 days after it offers, and asks again after that", () => {
    const now = new Date(at);
    const asked = (daysAgo: number) => new Date(now.getTime() - daysAgo * day).toISOString();
    expect(offerFor(record({ lastOfferedAt: asked(1) }), now)).toBeNull();
    expect(offerFor(record({ lastOfferedAt: asked(QUIET_DAYS_AFTER_AN_OFFER_30 - 1) }), now)).toBeNull();
    expect(offerFor(record({ lastOfferedAt: asked(QUIET_DAYS_AFTER_AN_OFFER_30 + 1) }), now)).toBe("a_sample");
  });

  /**
   * Six of the eight stored stops are read by no act path, so their count never moves.
   *
   * The act key comes from the deliverable type's `completedBy`, and only `publish` matches an act path. A stop
   * nothing fires keeps a count of zero, and a count of zero offers nothing.
   */
  it("offers nothing on the stops a pick writes, because no act has reached them yet", async () => {
    const made = await pickTheChannel();
    const stops = await ctx.services.stops.listForFunction(companyId, made.businessFunctionId);
    expect(stops.map((stop) => stop.cleanInARow)).toEqual([0, 0, 0]);
    expect(stops.map((stop) => stop.offer)).toEqual([null, null, null]);
  });

  it("offers the sample on the publish stop once the record earns it", async () => {
    const { functionId } = await theChannel();
    await writeStop(functionId);
    for (let i = 0; i < CLEAN_APPROVALS_BEFORE_AN_OFFER_20; i += 1) await ctx.services.stops.recordClean(companyId, functionId, "publish");
    expect(await ctx.services.stops.get(companyId, functionId, "publish")).toMatchObject({ cleanInARow: 20, offer: "a_sample" });
  });
});

/**
 * A person answering the offer.
 *
 * The product offers and never applies. This is the only door a setting moves through on the strength of the
 * record, and a person has to walk through it.
 */
describe("answering the offer", () => {
  /** The publish stop, with the record the offer rests on. */
  async function earnedTheOffer() {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId);
    for (let i = 0; i < CLEAN_APPROVALS_BEFORE_AN_OFFER_20; i += 1) await ctx.services.stops.recordClean(companyId, functionId, "publish");
    return { functionId, typeId };
  }

  it("moves the setting on a yes, and the next act of that kind does not wait", async () => {
    const { functionId, typeId } = await earnedTheOffer();
    const moved = await ctx.services.stops.answerOffer(companyId, functionId, "publish", "yes");
    expect(moved).toMatchObject({ setting: "a_sample", cleanInARow: 0, offer: null });
    expect(moved.lastOfferedAt).not.toBeNull();

    // The first video of the function is one of the four in five that go. The agent publishes it.
    const video = await aVideo(functionId, typeId, "The first one after the move");
    expect(positionOf(video.identifier)).toBe(1);
    const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, await aPublisher());
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).status).toBe("resolved");
  });

  it("leaves the setting and the count on a no, and stops asking again", async () => {
    const { functionId } = await earnedTheOffer();
    const kept = await ctx.services.stops.answerOffer(companyId, functionId, "publish", "no");
    expect(kept).toMatchObject({ setting: "every_one", cleanInARow: 20, changesAsked: 0, offer: null });
    expect(kept.lastOfferedAt).not.toBeNull();
    // The record still earns an offer, and the product is in its quiet period, so it asks for nothing.
    expect(await ctx.services.stops.get(companyId, functionId, "publish")).toMatchObject({ setting: "every_one", cleanInARow: 20, offer: null });
  });

  /** A stop waits for a person, so a person answers the offer. No agent holds `approvals:decide`. */
  it("refuses an agent that answers the offer", async () => {
    const { functionId } = await earnedTheOffer();
    const refused = await ctx.request("POST", `${base()}/business-functions/${functionId}/stops/publish/offer`, { answer: "yes" }, await aPublisher());
    expect(refused.status).toBe(403);
    expect(await ctx.services.stops.get(companyId, functionId, "publish")).toMatchObject({ setting: "every_one", cleanInARow: 20 });
  });

  it("refuses an answer to an offer it is not making", async () => {
    const { functionId } = await theChannel();
    await writeStop(functionId);
    await expect(ctx.services.stops.answerOffer(companyId, functionId, "publish", "yes")).rejects.toThrow(/has no offer to answer/);
    expect(await ctx.services.stops.get(companyId, functionId, "publish")).toMatchObject({ setting: "every_one", cleanInARow: 0 });
  });
});

describe("what the setting answers", () => {
  it("waits on every one, allows on never, and allows an act with no stop at all", async () => {
    const { functionId, typeId } = await theChannel();
    const video = await aVideo(functionId, typeId);
    expect(await ctx.services.stops.check(companyId, functionId, "publish", video.id)).toBe("allow");
    await writeStop(functionId, { startsAt: "every_one" });
    expect(await ctx.services.stops.check(companyId, functionId, "publish", video.id)).toBe("wait");
    await ctx.services.stops.setSetting(companyId, functionId, "publish", "never");
    expect(await ctx.services.stops.check(companyId, functionId, "publish", video.id)).toBe("allow");
  });

  it("lets four of five through on a sample of one in five, and waits on the fifth", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId, { startsAt: "a_sample", canLoosenTo: [] });
    const answers: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const video = await aVideo(functionId, typeId, `Video ${i}`);
      expect(positionOf(video.identifier)).toBe(i);
      answers.push(await ctx.services.stops.check(companyId, functionId, "publish", video.id));
    }
    expect(answers).toEqual(["sample_allow", "sample_allow", "sample_allow", "sample_allow", "wait"]);
  });

  /** A sample that cannot place the work item has to ask. The alternative lets every act through. */
  it("waits on a sample with no work item to place", async () => {
    const { functionId } = await theChannel();
    await writeStop(functionId, { startsAt: "a_sample", canLoosenTo: [] });
    expect(await ctx.services.stops.check(companyId, functionId, "publish", null)).toBe("wait");
  });
});

describe("an agent acting past a stop", () => {
  const stopsOfCompany = () => ctx.db.select().from(stopsTable).where(eq(stopsTable.companyId, companyId));
  const approvalsOfCompany = () => ctx.db.select().from(approvalsTable).where(eq(approvalsTable.companyId, companyId));
  const eventsOf = (caseId: string) => ctx.db.select().from(caseEvents).where(eq(caseEvents.caseId, caseId));

  it("refuses the act with a 409, opens the approval that carries it, and writes the refusal on the work item", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId, { startsAt: "every_one" });
    const video = await aVideo(functionId, typeId);
    const key = await aPublisher();

    const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("stopped");
    expect(body.error.message).toContain("Publish to YouTube waits for a person");

    const [approval] = await approvalsOfCompany();
    expect(approval).toMatchObject({ status: "pending", effect: { kind: "publish_deliverable", caseId: video.id }, effectState: "pending" });
    expect(approval?.title).toBe(`Publish to YouTube: ${video.identifier}`);
    expect(body.error.details.approvalId).toBe(approval?.id);

    // The refusal is a sentence on the work item, naming the stop and the approval it waits for.
    const refusal = (await eventsOf(video.id)).find((event) => event.data.refused === true);
    expect(refusal).toBeDefined();
    expect(refusal?.data).toMatchObject({ actKey: "publish", setting: "every_one", approvalId: approval?.id });
    expect(String(refusal?.data.body)).toContain("Publish to YouTube waits for a person");

    // The work item is still open: the act did not happen.
    const after = (await (await ctx.request("GET", `${base()}/cases/${video.id}`)).json()) as Case;
    expect(after.status).toBe("open");
  });

  /** The battlecards run on 2026-10-30: the Writer resolved CASE-10 twice, and the person saw two approvals for one card. */
  it("refuses a second try with the approval the first opened, and opens no second one", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId, { startsAt: "every_one" });
    const video = await aVideo(functionId, typeId);
    const key = await aPublisher();

    const first = await (await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key)).json();
    const again = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it, again." }, key);
    expect(again.status).toBe(409);
    expect((await again.json()).error.details.approvalId).toBe(first.error.details.approvalId);
    expect(await approvalsOfCompany()).toHaveLength(1);
  });

  it("publishes with the stop at never, and opens no approval", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId, { startsAt: "never", canLoosenTo: [] });
    const video = await aVideo(functionId, typeId);
    const key = await aPublisher();

    const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).status).toBe("resolved");
    expect(await approvalsOfCompany()).toHaveLength(0);
  });

  it("publishes four of five on a sample of one in five, and waits on the fifth", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId, { startsAt: "a_sample", canLoosenTo: [] });
    const key = await aPublisher();
    const codes: number[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const video = await aVideo(functionId, typeId, `Video ${i}`);
      const res = await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key);
      codes.push(res.status);
    }
    expect(codes).toEqual([200, 200, 200, 200, 409]);
    expect(await approvalsOfCompany()).toHaveLength(1);
  });

  /**
   * The P5 gate, in one test: a person moves the stop to a sample, and the agent publishes four of five.
   *
   * The stop starts at every one, the person moves it through the route the settings screen posts to, and the
   * agent then publishes four of the next five without asking. The fifth waits.
   */
  it("publishes four of five after a person moves the stop to a sample", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId, { startsAt: "every_one" });
    const moved = await ctx.request("PUT", `${base()}/business-functions/${functionId}/stops/publish`, { setting: "a_sample" });
    expect(moved.status, await moved.clone().text()).toBe(200);
    expect((await moved.json()).setting).toBe("a_sample");

    const key = await aPublisher();
    const codes: number[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const video = await aVideo(functionId, typeId, `Video ${i}`);
      codes.push((await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key)).status);
    }
    expect(codes).toEqual([200, 200, 200, 200, 409]);
  });

  /** A stop waits for a person, and the person is already here. The Boss finishing his own work item is not stopped. */
  it("lets the operator finish the work item the agent was refused", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId, { startsAt: "every_one" });
    const video = await aVideo(functionId, typeId);
    const key = await aPublisher();
    expect((await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "Published it." }, key)).status).toBe(409);
    expect((await ctx.request("POST", `${base()}/cases/${video.id}/resolve`, { resolution: "I published it." })).status).toBe(200);
    expect(await stopsOfCompany()).toHaveLength(1);
  });

  /** An agent can never decide the approval a stop opened. The claim is granted to nobody. */
  it("refuses an agent that tries to approve the act it was refused", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId, { startsAt: "every_one" });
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
 * P5.1 left the approval carrying the act and nothing ran it. So a person approved, the row read approved, and
 * the work item stayed open. These are the three things a decision now does: it runs the act, it says where the
 * act got to, and it counts the decision on the stop the offer to loosen rests on.
 */
describe("a person deciding the act an agent was refused", () => {
  const approvalsOfCompany = () => ctx.db.select().from(approvalsTable).where(eq(approvalsTable.companyId, companyId));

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
  const stopOf = async (functionId: string) => (await ctx.services.stops.get(companyId, functionId, "publish"))!;

  it("publishes the video, says the act is done, and counts one clean approval", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId);
    const key = await aPublisher();
    const { video, approvalId } = await refusedVideo(functionId, typeId, key, "Why bridges stand up");

    const decided = await ctx.request("POST", `${base()}/approvals/${approvalId}/approve`, { decisionNote: "Good one." });
    expect(decided.status, await decided.clone().text()).toBe(200);
    expect(await decided.json()).toMatchObject({ status: "approved", effectState: "done", effectError: null });

    // The act happened: the work item is closed, with the act in the resolution a person reads.
    const after = await caseOf(video.id);
    expect(after.status).toBe("resolved");
    expect(after.resolution).toBe("Publish to YouTube. A person approved it.");
    expect(await stopOf(functionId)).toMatchObject({ cleanInARow: 1, changesAsked: 0 });
  });

  it("counts three clean approvals, then a change asked, then two more: two in a row and one change", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId);
    const key = await aPublisher();
    const decide = async (verb: "approve" | "request-revision", title: string) => {
      const { approvalId } = await refusedVideo(functionId, typeId, key, title);
      const res = await ctx.request("POST", `${base()}/approvals/${approvalId}/${verb}`, { decisionNote: verb === "approve" ? "" : "Cut the first ten seconds." });
      expect(res.status, await res.clone().text()).toBe(200);
    };
    for (const title of ["One", "Two", "Three"]) await decide("approve", title);
    expect(await stopOf(functionId)).toMatchObject({ cleanInARow: 3, changesAsked: 0 });
    await decide("request-revision", "Four");
    expect(await stopOf(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
    for (const title of ["Five", "Six"]) await decide("approve", title);
    expect(await stopOf(functionId)).toMatchObject({ cleanInARow: 2, changesAsked: 1 });
  });

  /** A card sent back with a note. The agent that asked must read the note, or the card waits for ever. */
  it("wakes the agent that asked, with the person's note, when the person sends the act back", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId);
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
   * The battlecards run on 2026-10-31. The Writer was stopped while it worked on MEMORY-2, and the card had no task of
   * its own. The approval linked to no task, so MEMORY-2 named no approval, and the approval woke the Writer on no task.
   */
  it("links the approval to the task the agent's run works on, says so on that task, and wakes the agent on it", async () => {
    const { functionId, typeId } = await theChannel();
    await writeStop(functionId);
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
    expect(waiting.blockedReason).toMatchObject({ code: "approval_pending", params: { agent: "Writer", title: `Publish to YouTube: ${video.identifier}` } });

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
    await writeStop(functionId);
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
    await writeStop(functionId);
    const key = await aPublisher();
    const { video, approvalId } = await refusedVideo(functionId, typeId, key, "Not this one");

    expect((await ctx.request("POST", `${base()}/approvals/${approvalId}/reject`, { decisionNote: "Wrong subject." })).status).toBe(200);
    expect(await approvalOf(approvalId)).toMatchObject({ status: "rejected", effectState: "failed", effectError: "A person refused it, so the act did not happen." });
    expect((await caseOf(video.id)).status).toBe("open");
    expect(await stopOf(functionId)).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
  });

  /**
   * An act that fails after the person said yes.
   *
   * The row keeps the decision and reads `failed` with the reason, and the work item is untouched. Here the act
   * fails because the work item it names belongs to another company, so this company's close cannot find it.
   */
  it("says why the act failed, leaves the work item open, and still counts the approval", async () => {
    const { functionId } = await theChannel();
    const stop = await writeStop(functionId);
    const elsewhere = await createCompany(ctx, { name: "Another company", slug: "another-company" });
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
        title: "Publish to YouTube: theirs",
        rationale: "Publish to YouTube waits for a person.",
        payload: { stopId: stop.id, actKey: "publish", caseId: theirVideo.id },
        subject: { kind: "task_action", action: "Publish to YouTube", taskIdentifier: theirVideo.identifier, taskTitle: "Theirs", taskId: null },
        taskIds: [],
        effect: { kind: "publish_deliverable", caseId: theirVideo.id },
      },
      { kind: "user", id: operatorId },
    );

    const decided = await ctx.request("POST", `${base()}/approvals/${approval.id}/approve`, { decisionNote: "" });
    expect(decided.status).toBe(200);
    const body = await decided.json();
    expect(body.status).toBe("approved");
    expect(body.effectState).toBe("failed");
    expect(String(body.effectError)).toContain("not found");

    // The work item it named is as it was.
    const theirs = (await (await ctx.request("GET", `/api/v1/companies/${elsewhere.id}/cases/${theirVideo.id}`)).json()) as Case;
    expect(theirs.status).toBe("open");
    // The count records what the person decided. An act that failed afterwards is not a change they asked for.
    expect(await ctx.services.stops.get(companyId, functionId, "publish")).toMatchObject({ cleanInARow: 1, changesAsked: 0 });
  });
});
