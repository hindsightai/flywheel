import { createBusinessFunction, createCompany, createTeam, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * The record a person reads, and the control that moves a stop.
 *
 * Two rules the screen cannot hold on its own. A loosening the solution never offered is refused, even from a
 * signed-in person. A tightening back to every one is always allowed, whatever the solution offered.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let functionId: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
  functionId = (
    await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Generated Genius AI",
      slug: "generated-genius-ai",
      traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
      deliverableTypes: [{ key: "short-video", label: "Short video", completedBy: "publish", isDeliverable: true, fields: [] }],
    })
  ).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/business-functions/${functionId}/stops`;

const writeStop = (over: Partial<{ key: string; act: string; startsAt: "every_one" | "a_sample" | "never"; canLoosenTo: ("every_one" | "a_sample" | "never")[] }> = {}) =>
  ctx.services.stops.createWithin(ctx.db, companyId, functionId, {
    key: over.key ?? "publish",
    act: over.act ?? "Publish to YouTube",
    startsAt: over.startsAt ?? "every_one",
    canLoosenTo: over.canLoosenTo ?? ["a_sample", "never"],
  });

describe("GET .../stops", () => {
  it("lists every stop with its setting, its counts and where it may move", async () => {
    await writeStop();
    await writeStop({ key: "change-the-strategy", act: "Change the strategy", canLoosenTo: [] });
    await ctx.services.stops.recordClean(companyId, functionId, "publish");
    await ctx.services.stops.recordChange(companyId, functionId, "publish");

    const res = await ctx.request("GET", base());
    expect(res.status).toBe(200);
    const { items } = await res.json();
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ actKey: "change-the-strategy", act: "Change the strategy", setting: "every_one", canLoosenTo: [], cleanInARow: 0, changesAsked: 0 });
    expect(items[1]).toMatchObject({ actKey: "publish", setting: "every_one", sampleOneIn: 5, canLoosenTo: ["a_sample", "never"], cleanInARow: 0, changesAsked: 1 });
  });

  /** A function that stops at nothing and a function that is not there both answer an empty list. */
  it("answers an empty list for a function with no stops", async () => {
    expect((await (await ctx.request("GET", base())).json()).items).toEqual([]);
    const elsewhere = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${UNKNOWN_ID}/stops`);
    expect(elsewhere.status).toBe(200);
    expect((await elsewhere.json()).items).toEqual([]);
  });
});

describe("PUT .../stops/{actKey}", () => {
  it("moves the setting to one the solution offered", async () => {
    await writeStop();
    const res = await ctx.request("PUT", `${base()}/publish`, { setting: "a_sample" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ actKey: "publish", setting: "a_sample" });
  });

  it("refuses a loosening the solution never offered, and names what it does offer", async () => {
    await writeStop({ canLoosenTo: ["a_sample"] });
    const res = await ctx.request("PUT", `${base()}/publish`, { setting: "never" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Publish to YouTube loosens to a sample, and nothing else");
    expect((await ctx.services.stops.get(companyId, functionId, "publish"))?.setting).toBe("every_one");
  });

  it("refuses any loosening of a stop that never loosens", async () => {
    await writeStop({ key: "change-the-strategy", act: "Change the strategy", canLoosenTo: [] });
    const res = await ctx.request("PUT", `${base()}/change-the-strategy`, { setting: "a_sample" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Change the strategy never loosens");
  });

  it("always allows a tightening back to every one", async () => {
    await writeStop({ key: "reply-to-a-comment", act: "Reply to a comment", startsAt: "never", canLoosenTo: [] });
    const res = await ctx.request("PUT", `${base()}/reply-to-a-comment`, { setting: "every_one" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ setting: "every_one" });
  });

  it("answers 404 for an act this function does not stop at", async () => {
    const res = await ctx.request("PUT", `${base()}/send-the-invoice`, { setting: "a_sample" });
    expect(res.status).toBe(404);
  });
});

/**
 * A person answers the offer to loosen one stop.
 *
 * The product offers and never applies. This is the only endpoint that moves a setting on the strength of the
 * record, and it moves it because a person asked.
 */
describe("POST .../stops/{actKey}/offer", () => {
  /** The publish stop, with the 20 approvals the offer rests on. */
  const earnTheOffer = async () => {
    await writeStop();
    for (let i = 0; i < 20; i += 1) await ctx.services.stops.recordClean(companyId, functionId, "publish");
  };

  it("names the offer on the stop it lists", async () => {
    await earnTheOffer();
    const { items } = await (await ctx.request("GET", base())).json();
    expect(items[0]).toMatchObject({ actKey: "publish", setting: "every_one", cleanInARow: 20, offer: "a_sample" });
  });

  it("moves the setting on a yes and sets the count back to zero", async () => {
    await earnTheOffer();
    const res = await ctx.request("POST", `${base()}/publish/offer`, { answer: "yes" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ setting: "a_sample", cleanInARow: 0, offer: null });
  });

  it("changes nothing on a no", async () => {
    await earnTheOffer();
    const res = await ctx.request("POST", `${base()}/publish/offer`, { answer: "no" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ setting: "every_one", cleanInARow: 20, offer: null });
  });

  it("refuses an answer to an offer the product is not making", async () => {
    await writeStop();
    const res = await ctx.request("POST", `${base()}/publish/offer`, { answer: "yes" });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("no_offer");
    expect(body.error.message).toBe("Publish to YouTube has no offer to answer");
  });

  it("answers 404 for an act this function does not stop at", async () => {
    expect((await ctx.request("POST", `${base()}/send-the-invoice/offer`, { answer: "yes" })).status).toBe(404);
  });
});
