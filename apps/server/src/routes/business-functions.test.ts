import type { CommitmentSlotRecord } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let teamId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/business-functions`;

const post = async (body: Record<string, unknown>, company = companyId) => {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/business-functions`, body);
  return { res, body: await res.json() };
};

/** The channel the catalog's first entry describes: the artifact preset, four slots a day, one deliverable type. */
const theChannel = (over: Record<string, unknown> = {}) => ({
  teamId,
  name: "Generated Genius AI",
  slug: "generated-genius-ai",
  solutionKey: "run-a-youtube-channel",
  traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
  deliverableTypes: [
    {
      key: "short-video",
      label: "Short video",
      fields: [
        { name: "duration-seconds", kind: "number", required: true },
        { name: "sha256", kind: "text" },
      ],
      completedBy: "publish",
      maxBytes: 262_144_000,
    },
  ],
  commitment: { kind: "clock_slot", times: ["08:00", "11:00", "14:00", "18:00"], timezone: "America/Chicago", wipCap: 8 },
  ...over,
});

describe("POST .../business-functions", () => {
  it("makes the function, its type and its promise in one call, with the seven traits stored", async () => {
    const { res, body } = await post(theChannel());
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      teamId,
      slug: "generated-genius-ai",
      solutionKey: "run-a-youtube-channel",
      status: "setting_up",
      pipelineId: null,
      // The screen reads traits. The preset name is the solution's, and nothing stores it.
      traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true, waitsOutside: false, hasWindow: false, hasArms: false, manyInstances: false },
    });
    expect(body.deliverableTypes).toHaveLength(1);
    expect(body.deliverableTypes[0]).toMatchObject({ key: "short-video", completedBy: "publish", maxBytes: 262_144_000, isDeliverable: true });
    expect(body.commitment).toMatchObject({ kind: "clock_slot", times: ["08:00", "11:00", "14:00", "18:00"], timezone: "America/Chicago", wipCap: 8, count: null, periodMinutes: null, withinMinutes: null });
  });

  it("starts with no traits, no type and no promise when the caller names none", async () => {
    const { body } = await post({ teamId, name: "Site reliability", slug: "site-reliability" });
    expect(Object.values(body.traits).every((value) => value === false)).toBe(true);
    // A function that produces nothing is allowed: an SRE team makes nothing that leaves the company.
    expect(body.deliverableTypes).toEqual([]);
    expect(body.commitment).toBeNull();
  });

  it("refuses a promise that does not say what it promises", async () => {
    const noTimes = await post(theChannel({ slug: "no-times", commitment: { kind: "clock_slot", timezone: "America/Chicago" } }));
    expect(noTimes.res.status).toBe(400);
    const noZone = await post(theChannel({ slug: "no-zone", commitment: { kind: "clock_slot", times: ["08:00"] } }));
    expect(noZone.res.status).toBe(400);
    const noCount = await post(theChannel({ slug: "no-count", commitment: { kind: "rate", periodMinutes: 1440 } }));
    expect(noCount.res.status).toBe(400);
    const noWindow = await post(theChannel({ slug: "no-window", commitment: { kind: "response_window" } }));
    expect(noWindow.res.status).toBe(400);
    expect((await post(theChannel({ slug: "a-rate", commitment: { kind: "rate", count: 50, periodMinutes: 1440 } }))).res.status).toBe(201);
  });

  it("refuses a duplicate slug, an unknown team, a team in another company and a duplicate type key", async () => {
    await post(theChannel());
    expect((await post(theChannel())).res.status).toBe(409);
    expect((await post(theChannel({ slug: "other-team", teamId: UNKNOWN_ID }))).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreignTeam = await createTeam(ctx, other.id, { name: "Foreign", slug: "foreign" });
    const across = await post(theChannel({ slug: "across", teamId: foreignTeam.id }));
    expect(across.res.status).toBe(404);
    expect(across.body.error.details.field).toBe("teamId");
    const twice = await post(
      theChannel({
        slug: "twice",
        deliverableTypes: [
          { key: "short-video", label: "One" },
          { key: "short-video", label: "Two" },
        ],
      }),
    );
    expect(twice.res.status).toBe(409);
  });
});

describe("GET and PATCH .../business-functions", () => {
  it("lists, gets, and scopes both to the company", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const list = await (await ctx.request("GET", base())).json();
    expect(list.items.map((item: { slug: string }) => item.slug)).toEqual(["generated-genius-ai"]);
    expect((await ctx.request("GET", `${base()}/${made.id}`)).status).toBe(200);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/business-functions/${made.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
  });

  it("changes the status, the traits and the promise, and takes the promise away", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const url = `${base()}/${made.id}`;
    const running = await (await ctx.request("PATCH", url, { status: "running" })).json();
    expect(running.status).toBe("running");

    // A function can differ from the preset it came from: the whole set of seven is replaced.
    const retrained = await (await ctx.request("PATCH", url, { traits: { hasWindow: true, owedToAPerson: true } })).json();
    expect(retrained.traits).toEqual({ reviewableOutput: false, owedToAPerson: true, hasStages: false, waitsOutside: false, hasWindow: true, hasArms: false, manyInstances: false });

    const rated = await (await ctx.request("PATCH", url, { commitment: { kind: "rate", count: 4, periodMinutes: 1440 } })).json();
    expect(rated.commitment).toMatchObject({ kind: "rate", count: 4, periodMinutes: 1440, times: [] });
    expect(await (await ctx.request("PATCH", url, { commitment: null })).json()).toMatchObject({ commitment: null });

    expect((await ctx.request("PATCH", url, {})).status).toBe(400);
    expect((await ctx.request("PATCH", url, { slug: "new-slug" })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${UNKNOWN_ID}`, { status: "paused" })).status).toBe(404);
  });

  /** steady-state.html#bf: the day's four slots in the function's own timezone, and the record since the first one. */
  it("lists the slots of one day in the commitment's timezone, with the totals since the first slot", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const filled = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks`, { title: "Madam C.J. Walker", businessFunctionId: made.id })).json();
    const record = (slotAt: string, over: Partial<CommitmentSlotRecord> = {}) =>
      ctx.services.businessFunctions.recordSlot(companyId, made.id, { slotAt, status: "skipped", taskId: null, reason: "Nothing approved", ...over });
    // 19 October: one skipped slot. 28 October, Chicago: 08:00 skipped, 14:00 filled. 29 October 00:00 Chicago is 05:00 UTC, not the 28th.
    await record("2026-10-19T13:00:00.000Z");
    await record("2026-10-28T13:00:00.000Z");
    await record("2026-10-28T19:00:00.000Z", { status: "filled", taskId: filled.id, reason: "" });
    await record("2026-10-29T05:00:00.000Z");

    const res = await ctx.request("GET", `${base()}/${made.id}/slots?day=2026-10-28`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ day: "2026-10-28", timezone: "America/Chicago", since: "2026-10-19T13:00:00.000Z", totals: { skipped: 3, filled: 1 } });
    expect(body.slots.map((slot: { slotAt: string; status: string; taskTitle: string | null; reason: string }) => [slot.slotAt, slot.status, slot.taskTitle, slot.reason])).toEqual([
      ["2026-10-28T13:00:00.000Z", "skipped", null, "Nothing approved"],
      ["2026-10-28T19:00:00.000Z", "filled", "Madam C.J. Walker", ""],
    ]);

    expect((await ctx.request("GET", `${base()}/${made.id}/slots?day=28-10-2026`)).status).toBe(400);
    // The shape is right and the day is not: there is no 45th of a 13th month.
    expect((await ctx.request("GET", `${base()}/${made.id}/slots?day=2026-13-45`)).status).toBe(400);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}/slots`)).status).toBe(404);
  });

  it("answers an empty day, with no record, for a function whose slots have not started", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const body = await (await ctx.request("GET", `${base()}/${made.id}/slots`)).json();
    expect(body).toMatchObject({ timezone: "America/Chicago", slots: [], since: null, totals: { skipped: 0, filled: 0 } });
    expect(body.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("adds a type to a function that is already running", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const res = await ctx.request("POST", `${base()}/${made.id}/deliverable-types`, { key: "fact-sheet", label: "Fact sheet", isDeliverable: false });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.deliverableTypes.map((type: { key: string; isDeliverable: boolean }) => [type.key, type.isDeliverable])).toEqual([
      ["fact-sheet", false],
      ["short-video", true],
    ]);
    expect((await ctx.request("POST", `${base()}/${made.id}/deliverable-types`, { key: "fact-sheet", label: "Again" })).status).toBe(409);
  });
});
