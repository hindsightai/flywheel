import { createRequestThread } from "../../src/repos/request-threads";
import { ORGANIZATION_DEFAULT_RULES, ORGANIZATION_GUARDRAILS, PACING_DEFAULTS, STANDARD_GUARDRAILS, type CommitmentSlotRecord } from "@hindsightai/shared";
import { eq } from "drizzle-orm";
import { agents, businessFunctions, deliverableTypes, functionPathSteps, newId, pipelineStages, pipelineTransitions, pipelines, rules, taskInteractions, teams } from "@hindsightai/db";
import { FIRST_TASK, aWorkProduct, asAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createLegacyWorkflowContext, createTestContext, type TestContext } from "../support/harness";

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
  name: "Example channel",
  slug: "example-channel",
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
  commitment: { kind: "clock_slot", times: ["09:00", "12:00", "15:00", "20:00"], timezone: "America/Chicago", wipCap: 8 },
  ...over,
});

describe("POST .../business-functions", () => {
  it("makes the function, its type and its promise in one call, with the seven traits stored", async () => {
    const { res, body } = await post(theChannel());
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      teamId,
      slug: "example-channel",
      solutionKey: "run-a-youtube-channel",
      lookbacksEnabled: true,
      status: "setting_up",
      pipelineId: null,
      // The screen reads traits. The preset name is the solution's, and nothing stores it.
      traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true, waitsOutside: false, hasWindow: false, hasArms: false, manyInstances: false },
    });
    expect(body.deliverableTypes).toHaveLength(1);
    expect(body.deliverableTypes[0]).toMatchObject({ key: "short-video", completedBy: "publish", maxBytes: 262_144_000, isDeliverable: true });
    expect(body.commitment).toMatchObject({ kind: "clock_slot", times: ["09:00", "12:00", "15:00", "20:00"], timezone: "America/Chicago", wipCap: 8, count: null, periodMinutes: null, withinMinutes: null });
  });

  it("lets a custom function opt out of lookbacks and restores the shared default on reset", async () => {
    const { body } = await post({ teamId, name: "Collection", slug: "collection", lookbacksEnabled: false });
    expect(body.lookbacksEnabled).toBe(false);
    const reset = await ctx.request("PATCH", `${base()}/${body.id}`, { lookbacksEnabled: null });
    expect(reset.status).toBe(200);
    expect(await reset.json()).toMatchObject({ lookbacksEnabled: true });
  });

  it("writes the standard guardrails and the organization guardrails for a function a person makes by hand", async () => {
    const { res, body } = await post({ teamId, name: "Site reliability", slug: "site-reliability" });
    expect(res.status).toBe(201);
    const rules = await ctx.services.rules.list(companyId, body.id);
    const own = rules.filter((rule) => rule.businessFunctionId === body.id);
    expect(own.map((rule) => [rule.act, rule.text, rule.source, rule.status, rule.effect]).sort()).toEqual(STANDARD_GUARDRAILS.map((g) => [g.act, g.text, "guardrail", "active", "hold"]).sort());
    expect(own.every((rule) => rule.createdBy.kind === "user" && rule.createdBy.id === ctx.operator.id)).toBe(true);
    const forEveryTeam = rules.filter((rule) => rule.businessFunctionId === null);
    expect(forEveryTeam.map((rule) => [rule.text, rule.act, rule.source, rule.status])).toEqual([...ORGANIZATION_GUARDRAILS.map((g) => [g.text, g.act, "guardrail", "active"]), ...ORGANIZATION_DEFAULT_RULES.map((r) => [r.text, null, "guardrail", "active"])]);
    // A second function writes its own standard guardrails and no second organization guardrail.
    const second = await post({ teamId, name: "Docs", slug: "docs" });
    const again = await ctx.services.rules.list(companyId, second.body.id);
    expect(again.filter((rule) => rule.businessFunctionId === second.body.id)).toHaveLength(STANDARD_GUARDRAILS.length);
    expect(again.filter((rule) => rule.businessFunctionId === null)).toHaveLength(ORGANIZATION_GUARDRAILS.length + ORGANIZATION_DEFAULT_RULES.length);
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
    expect(list.items.map((item: { slug: string }) => item.slug)).toEqual(["example-channel"]);
    expect((await ctx.request("GET", `${base()}/${made.id}`)).status).toBe(200);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/business-functions/${made.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
  });

  /** Part 3: each step the entry declares, in its order, with its task. A step with no row is not started. */
  it("gives the getting-started steps of the entry, each with its status and its task", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const discovery = await createTask(ctx, companyId, { title: "Find out who the channel is for", businessFunctionId: made.id });
    const plan = await createTask(ctx, companyId, { title: "Write the plan", businessFunctionId: made.id });
    const doneAt = new Date("2026-11-30T09:00:00.000Z");
    await ctx.db.insert(functionPathSteps).values([
      { id: newId(), companyId, businessFunctionId: made.id, stepKey: "discovery", status: "done", taskId: discovery.id, doneAt },
      { id: newId(), companyId, businessFunctionId: made.id, stepKey: "plan", status: "open", taskId: plan.id },
    ]);
    const one = await (await ctx.request("GET", `${base()}/${made.id}`)).json();
    expect(one.gettingStarted.map((step: { key: string; status: string }) => [step.key, step.status])).toEqual([
      ["discovery", "done"],
      ["plan", "open"],
      ["voice-and-look", "not_started"],
      ["how-each-stage-is-done", "not_started"],
      ["pilot", "not_started"],
    ]);
    expect(one.gettingStarted[0]).toMatchObject({ taskId: discovery.id, taskIdentifier: discovery.identifier, taskTitle: "Find out who the channel is for", doneAt: doneAt.toISOString() });
    expect(one.gettingStarted[0].goal).toMatch(/^Find out with the boss/);
    expect(one.gettingStarted[1]).toMatchObject({ goal: "Write the plan", taskId: plan.id, taskIdentifier: plan.identifier, doneAt: null });
    expect(one.gettingStarted[2]).toMatchObject({ taskId: null, taskIdentifier: null, taskTitle: null, doneAt: null });
    // The list carries the same steps.
    const list = await (await ctx.request("GET", base())).json();
    expect(list.items[0].gettingStarted).toEqual(one.gettingStarted);
  });

  it("gives no getting-started step row of another organization", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const theirs = await createBusinessFunction(ctx, other.id, theChannel({ teamId: (await createTeam(ctx, other.id, { name: "Theirs", slug: "theirs" })).id }));
    await ctx.db.insert(functionPathSteps).values([
      // A row of the other organization on its own function, and one that names this function.
      { id: newId(), companyId: other.id, businessFunctionId: theirs.id, stepKey: "discovery", status: "done", doneAt: new Date() },
      { id: newId(), companyId: other.id, businessFunctionId: made.id, stepKey: "voice-and-look", status: "done", doneAt: new Date() },
    ]);
    const one = await (await ctx.request("GET", `${base()}/${made.id}`)).json();
    expect(one.gettingStarted.map((step: { status: string }) => step.status)).toEqual(["not_started", "not_started", "not_started", "not_started", "not_started"]);
    const list = await (await ctx.request("GET", base())).json();
    expect(list.items.flatMap((item: { gettingStarted: { status: string }[] }) => item.gettingStarted.map((step) => step.status)).every((status: string) => status === "not_started")).toBe(true);
  });

  it("gives no getting-started steps for an entry that declares none", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel({ solutionKey: "custom" }));
    const one = await (await ctx.request("GET", `${base()}/${made.id}`)).json();
    expect(one.gettingStarted).toEqual([]);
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

  it("sets the pacing at once with no request, keeps other stored values, and refuses a value out of range", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const url = `${base()}/${made.id}`;
    const first = await ctx.request("PATCH", url, { pacing: { planAheadDays: 21 } });
    expect(first.status, await first.clone().text()).toBe(200);
    expect((await first.json()).pacing).toMatchObject({ planAheadDays: 21, reviewsPerWeek: PACING_DEFAULTS.reviewsPerWeek });
    expect((await (await ctx.request("PATCH", url, { pacing: { reviewsPerWeek: 3 } })).json()).pacing).toMatchObject({ planAheadDays: 21, reviewsPerWeek: 3 });
    expect((await ctx.request("PATCH", url, { pacing: { planAheadDays: 0 } })).status).toBe(400);
    expect((await ctx.request("PATCH", url, { pacing: { notASetting: 3 } })).status).toBe(400);
    expect((await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.id)))[0]!.pacing).toEqual({ planAheadDays: 21, reviewsPerWeek: 3 });
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).toEqual([]);
  });

  it("sets the result reader to an agent of the team, and refuses an agent of another team", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const url = `${base()}/${made.id}`;
    const reader = await hireAgent(ctx, companyId, { name: "Reader", title: "Reader" });
    const outsider = await hireAgent(ctx, companyId, { name: "Scout", title: "Scout" });
    await ctx.db.update(agents).set({ teamId }).where(eq(agents.id, reader.id));
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    const set = await ctx.request("PATCH", url, { resultReaderAgentId: reader.id });
    expect(set.status, await set.clone().text()).toBe(200);
    expect((await set.json()).resultReaderAgentId).toBe(reader.id);
    expect((await ctx.request("PATCH", url, { resultReaderAgentId: outsider.id })).status).toBe(400);
    expect((await (await ctx.request("PATCH", url, { resultReaderAgentId: null })).json()).resultReaderAgentId).toBeNull();
  });

  it("a move to another team gives the job of reading results back to the lead, unless the patch names a reader", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const url = `${base()}/${made.id}`;
    const reader = await hireAgent(ctx, companyId, { name: "Reader", title: "Reader" });
    const next = await hireAgent(ctx, companyId, { name: "Next", title: "Next" });
    await ctx.db.update(agents).set({ teamId }).where(eq(agents.id, reader.id));
    const other = await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [next.id] });
    expect((await ctx.request("PATCH", url, { resultReaderAgentId: reader.id })).status).toBe(200);
    const moved = await (await ctx.request("PATCH", url, { teamId: other.id })).json();
    expect(moved).toMatchObject({ teamId: other.id, resultReaderAgentId: null });
    const back = await (await ctx.request("PATCH", url, { teamId, resultReaderAgentId: reader.id })).json();
    expect(back).toMatchObject({ teamId, resultReaderAgentId: reader.id });
  });

  /** steady-state.html#bf: the day's four slots in the function's own timezone, and the record since the first one. */
  it("lists the slots of one day in the commitment's timezone, with the totals since the first slot", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const filled = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks`, { title: "First video", businessFunctionId: made.id })).json();
    const record = (slotAt: string, over: Partial<CommitmentSlotRecord> = {}) =>
      ctx.services.businessFunctions.recordSlot(companyId, made.id, { slotAt, status: "skipped", taskId: null, reason: "Nothing approved", ...over });
    // 19 October: one skipped slot. 28 October, Chicago: 09:00 skipped, 15:00 filled. 29 October 00:00 Chicago is 05:00 UTC, not the 28th.
    await record("2026-10-19T14:00:00.000Z");
    await record("2026-10-28T14:00:00.000Z");
    await record("2026-10-28T20:00:00.000Z", { status: "filled", taskId: filled.id, reason: "" });
    await record("2026-10-29T05:00:00.000Z");

    const res = await ctx.request("GET", `${base()}/${made.id}/slots?day=2026-10-28`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ day: "2026-10-28", timezone: "America/Chicago", since: "2026-10-19T14:00:00.000Z", totals: { skipped: 3, filled: 1 } });
    expect(body.slots.map((slot: { slotAt: string; status: string; taskTitle: string | null; reason: string }) => [slot.slotAt, slot.status, slot.taskTitle, slot.reason])).toEqual([
      ["2026-10-28T14:00:00.000Z", "skipped", null, "Nothing approved"],
      ["2026-10-28T20:00:00.000Z", "filled", "First video", ""],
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

/**
 * Part 6, Task 6.2: a team from nothing, its lead's key, and an agent that is not the lead.
 *
 * The lead is the one agent the entry hires. The other agent is hired by hand and leads no team.
 */
async function aTeamFromNothing(ctx: TestContext, companyId: string) {
  const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "From nothing", variables: {}, want: "Sort the mail each morning.", harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  const leadId = made.agentIds[0]!;
  const lead = asAgent((await ctx.services.keys.issueForAgent(companyId, leadId, "test", "standing")).token);
  const other = (await hireAgent(ctx, companyId, { role: "general", name: "Not the lead" })) as { id: string; apiKey: { token: string } };
  return { made, leadId, lead, otherId: other.id, other: asAgent(other.apiKey.token) };
}

describe("the lead of a function", () => {
  it("reads the team's lead as the function's lead after an install", async () => {
    const { made, leadId } = await aTeamFromNothing(ctx, companyId);
    const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.id, made.teamId));
    expect(team?.leadAgentId).toBe(leadId);
    const res = await ctx.request("GET", `${base()}/${made.businessFunctionId}`);
    expect(res.status).toBe(200);
    expect((await res.json()).leadAgentId).toBe(leadId);
  });

  it("reads no lead for a function a person makes by hand", async () => {
    const { res, body } = await post(theChannel());
    expect(res.status).toBe(201);
    expect(body.leadAgentId).toBeNull();
  });
});

/**
 * set_cadence: the lead sets the function's promise from the person's answer.
 *
 * An entry may leave the cadence to the person, as the YouTube entry does. The lead reads the answer and sets the
 * promise through the same patch a person uses. The rules are the ones every lead write follows.
 */
describe("PUT /api/v1/agents/me/commitment", () => {
  const cadence = (businessFunctionId: string, extra: Record<string, unknown> = {}) => ({
    businessFunctionId,
    commitment: { kind: "clock_slot", times: ["10:00", "16:00"], timezone: "Europe/Lisbon", wipCap: 3 },
    reason: "The person asked for two videos a day.",
    ...extra,
  });
  const setCadence = (body: Record<string, unknown>, headers?: Record<string, string>) => ctx.request("PUT", "/api/v1/agents/me/commitment", body, headers);

  it("the lead sets the promise, and the function reads it", async () => {
    const { made, lead } = await aTeamFromNothing(ctx, companyId);
    const res = await setCadence(cadence(made.businessFunctionId), lead);
    expect(res.status).toBe(200);
    expect((await res.json()).commitment).toMatchObject({ kind: "clock_slot", times: ["10:00", "16:00"], timezone: "Europe/Lisbon", wipCap: 3 });
    const read = await (await ctx.request("GET", `${base()}/${made.businessFunctionId}`)).json();
    expect(read.commitment).toMatchObject({ kind: "clock_slot", times: ["10:00", "16:00"], timezone: "Europe/Lisbon", wipCap: 3 });
  });

  it("replaces the promise the lead set before", async () => {
    const { made, lead } = await aTeamFromNothing(ctx, companyId);
    await setCadence(cadence(made.businessFunctionId), lead);
    const res = await setCadence(cadence(made.businessFunctionId, { commitment: { kind: "rate", count: 5, periodMinutes: 10_080 } }), lead);
    expect(res.status).toBe(200);
    expect((await res.json()).commitment).toMatchObject({ kind: "rate", count: 5, periodMinutes: 10_080, times: [], timezone: null });
  });

  it("refuses an agent that does not lead the function, and a lead that gives no reason", async () => {
    const { made, lead, other } = await aTeamFromNothing(ctx, companyId);
    const refused = await setCadence(cadence(made.businessFunctionId), other);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.message).toBe("Only the team lead shapes the team's work.");
    expect((await setCadence(cadence(made.businessFunctionId, { reason: " " }), lead)).status).toBe(400);
    expect((await (await ctx.request("GET", `${base()}/${made.businessFunctionId}`)).json()).commitment).toBeNull();
  });

  it("refuses a clock slot promise with no timezone, and a person with no agent key", async () => {
    const { made, lead } = await aTeamFromNothing(ctx, companyId);
    const noZone = await setCadence(cadence(made.businessFunctionId, { commitment: { kind: "clock_slot", times: ["10:00"] } }), lead);
    expect(noZone.status).toBe(400);
    expect((await noZone.json()).error.message).toBe("A clock slot promise needs a timezone");
    expect((await setCadence(cadence(made.businessFunctionId))).status).toBe(401);
  });
});

describe("the lead of a team declares a deliverable type", () => {
  const summaryType = {
    key: "summary",
    label: "Summary",
    fields: [
      { name: "subject", kind: "text", required: true, identity: true },
      { name: "angle", kind: "text", choice: true },
    ],
    reason: "The person asked for one summary a week.",
  };

  it("answers 201 for the lead, with the fields and the choice, and keeps the reason and the author", async () => {
    const { made, leadId, lead } = await aTeamFromNothing(ctx, companyId);
    const res = await ctx.request("POST", `${base()}/${made.businessFunctionId}/deliverable-types`, summaryType, lead);
    expect(res.status).toBe(201);
    const body = await res.json();
    const declared = body.deliverableTypes.find((type: { key: string }) => type.key === "summary");
    expect(declared.fields).toEqual([
      { name: "subject", kind: "text", required: true, identity: true, choice: false },
      { name: "angle", kind: "text", required: false, identity: false, choice: true },
    ]);
    const [row] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.id, declared.id));
    expect(row).toMatchObject({ reason: "The person asked for one summary a week.", createdByKind: "agent", createdById: leadId });
  });

  /**
   * Spec 2026-11-03, rule 1: a declared type gets the stages Open and Done, so its work products have a stage. The
   * lead owns Open, so the lead gets the task of a new summary. Done is terminal.
   */
  it("gives the declared type the stages Open, owned by the lead, and Done, and a summary starts in Open", async () => {
    const { made, leadId, lead } = await aTeamFromNothing(ctx, companyId);
    const body = await (await ctx.request("POST", `${base()}/${made.businessFunctionId}/deliverable-types`, summaryType, lead)).json();
    const declared = body.deliverableTypes.find((type: { key: string }) => type.key === "summary");
    const [row] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.id, declared.id));
    expect(row!.pipelineId).not.toBeNull();
    const [pipeline] = await ctx.db.select().from(pipelines).where(eq(pipelines.id, row!.pipelineId!));
    expect(pipeline).toMatchObject({ businessFunctionId: made.businessFunctionId, name: "Summary" });
    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, row!.pipelineId!)).orderBy(pipelineStages.position);
    expect(stages.map((stage) => [stage.name, stage.ownerAgentId, stage.isTerminal])).toEqual([
      ["Open", leadId, false],
      ["Done", null, true],
    ]);
    expect(await ctx.db.select({ from: pipelineTransitions.fromStageId, to: pipelineTransitions.toStageId }).from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, row!.pipelineId!))).toEqual([{ from: stages[0]!.id, to: stages[1]!.id }]);
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: declared.id, title: "The week of 2 November", fields: { subject: "The week of 2 November" } });
    expect(workProduct.stageId).toBe(stages[0]!.id);
    expect(task).toMatchObject({ title: FIRST_TASK.title, assignee: { kind: "agent", id: leadId } });
  });

  it("gives a type a person declares the stages too, with the function's lead on Open", async () => {
    const { made, leadId } = await aTeamFromNothing(ctx, companyId);
    const body = await (await ctx.request("POST", `${base()}/${made.businessFunctionId}/deliverable-types`, { key: "note", label: "Note" })).json();
    const declared = body.deliverableTypes.find((type: { key: string }) => type.key === "note");
    const [row] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.id, declared.id));
    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, row!.pipelineId!)).orderBy(pipelineStages.position);
    expect(stages.map((stage) => [stage.key, stage.ownerAgentId])).toEqual([
      ["open", leadId],
      ["done", null],
    ]);
  });

  it("answers 403 for an agent that does not lead the function's team", async () => {
    const { made, other } = await aTeamFromNothing(ctx, companyId);
    const res = await ctx.request("POST", `${base()}/${made.businessFunctionId}/deliverable-types`, summaryType, other);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the team lead shapes the team's work.");
    expect(await ctx.db.select({ key: deliverableTypes.key }).from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId))).toEqual([{ key: "result" }]);
  });

  it("answers 400 for the lead when it gives no reason", async () => {
    const { made, lead } = await aTeamFromNothing(ctx, companyId);
    const { reason: _reason, ...withoutReason } = summaryType;
    expect((await ctx.request("POST", `${base()}/${made.businessFunctionId}/deliverable-types`, withoutReason, lead)).status).toBe(400);
  });

  it("still lets a person declare one with no reason", async () => {
    const { made } = await aTeamFromNothing(ctx, companyId);
    const { reason: _reason, ...withoutReason } = summaryType;
    expect((await ctx.request("POST", `${base()}/${made.businessFunctionId}/deliverable-types`, withoutReason)).status).toBe(201);
  });
});

describe("the delete of a business function", () => {
  it("previews the counts, deletes the function, and then answers 404 for it", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const preview = await ctx.request("GET", `${base()}/${made.id}/removal`);
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({ name: "Example channel", agents: 0, openTasks: 0, toolsToOrganization: [] });
    expect((await ctx.request("DELETE", `${base()}/${made.id}`)).status).toBe(204);
    expect((await ctx.request("GET", `${base()}/${made.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/${made.id}`)).status).toBe(404);
  });

  it("refuses an agent key with 403 on the preview and on the delete", async () => {
    const made = await createBusinessFunction(ctx, companyId, theChannel());
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { apiKey: { token: string } };
    expect((await ctx.request("GET", `${base()}/${made.id}/removal`, undefined, asAgent(agent.apiKey.token))).status).toBe(403);
    expect((await ctx.request("DELETE", `${base()}/${made.id}`, undefined, asAgent(agent.apiKey.token))).status).toBe(403);
    expect((await ctx.request("GET", `${base()}/${made.id}`)).status).toBe(200);
  });

  it("answers 404 for an unknown function", async () => {
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}/removal`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
  });
});

describe("GET function dashboard lifecycle", () => {
  it("links only the viewer's own introduction during plan-first kickoff", async ({ onTestFinished }) => {
    const ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "legacyintro" });
    onTestFinished(() => ctx.close());
    const { id: companyId } = await createCompany(ctx);
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", {
      name: "", variables: {}, want: "Review weekly supplier risk.",
    }, { kind: "user", id: ctx.operator.id });
    const { readDashboardLifecycle } = await import("../../src/services/function-dashboard");
    const read = (userId: string) => readDashboardLifecycle(ctx.db, companyId, made.businessFunctionId, { userId, role: "owner" });
    expect(made.introductionTaskId).toBeTruthy();
    expect(await read(ctx.operator.id)).toMatchObject({ introductionTaskId: made.introductionTaskId, leadQueued: true });
    expect((await read(newId())).introductionTaskId).toBeUndefined();
    const { upsertReadState } = await import("../../src/repos/inbox");
    await upsertReadState(ctx.db, { companyId, userId: ctx.operator.id, taskId: made.introductionTaskId! });
    expect((await read(ctx.operator.id)).introductionTaskId).toBeUndefined();
  });

  it("shows installed steps, the plan task, sourced findings and only outstanding requests", async () => {
    const kickoffPath = [
      { key: "interview", kind: "discovery", goal: "Find the newsletter audience", enough: "Reader interviews recorded", after: [] },
      { key: "outline", kind: "plan", goal: "Prepare the editorial plan", enough: "The plan is ready", after: ["interview"] },
    ];
    const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Newsletter", slug: "newsletter", kickoffPath });
    const task = await createTask(ctx, companyId, { title: "Prepare the newsletter plan", businessFunctionId: fn.id });
    await ctx.db.update(businessFunctions).set({ planAcceptedAt: null }).where(eq(businessFunctions.id, fn.id));
    await ctx.db
      .insert(functionPathSteps)
      .values({ id: newId(), companyId, businessFunctionId: fn.id, stepKey: "outline", status: "open", taskId: task.id });
    const question = (title: string) => ({
      id: newId(),
      companyId,
      taskId: task.id,
      kind: "questions" as const,
      title,
      payload: { questions: [{ id: "q", prompt: "Which?", options: [{ id: "one", label: "First" }] }] },
    });
    const a = question("Two questions before I plan your newsletter");
    const b = question("Which readers come first?");
    await ctx.db.insert(taskInteractions).values([a, b]);
    const doc = await ctx.services.documents.create(
      companyId,
      {
        ownerKind: "task",
        ownerId: task.id,
        key: "findings",
        title: "Reader interviews",
        body: "Readers want shipping data.",
        summary: "Interview findings",
      },
      { kind: "user", id: ctx.operator.id },
    );
    const path = `${base()}/${fn.id}/dashboard-lifecycle`;
    const read = async () => {
      const r = await ctx.request("GET", path);
      expect(r.status).toBe(200);
      return r.json();
    };
    const first = await read();
    expect(first).toMatchObject({
      phase: "kickoff",
      currentTask: { id: task.id },
      steps: [{ key: "interview" }, { key: "outline", status: "open" }],
      findings: [{ documentId: doc.id, taskIdentifier: task.identifier }],
    });
    expect(first.requests.map((r: { id: string }) => r.id).sort()).toEqual([a.id, b.id].sort());
    expect(
      (
        await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${a.id}/respond`, {
          answers: [{ questionId: "q", optionIds: ["one"] }],
        })
      ).status,
    ).toBe(200);
    expect(await read()).toMatchObject({ phase: "kickoff", requests: [{ id: b.id, inboxItem: `question:${b.id}` }] });
    const role = vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("viewer");
    try {
      expect((await read()).requests).toEqual([]);
      role.mockResolvedValue(null);
      expect((await ctx.request("GET", path)).status).toBe(403);
    } finally {
      role.mockRestore();
    }
  });
});

it("uses the inbox thread's recipient, capability and current subject for kickoff actions", async () => {
  const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Appeals", slug: "appeals" });
  const lead = await hireAgent(ctx, companyId, { name: "Appeal lead", role: "pm" });
  const task = await createTask(ctx, companyId, { title: "Choose a reviewer", businessFunctionId: fn.id });
  const proposed = (await ctx.services.rules.list(companyId,fn.id)).find(rule => rule.businessFunctionId === fn.id)!;
  await ctx.db.update(rules).set({status:"proposed"}).where(eq(rules.id,proposed.id));
  const thread = await createRequestThread(ctx.db, {
    companyId,
    ownerAgentId: lead.id,
    recipientUserId: ctx.operator.id,
    teamId: null,
    sourceTaskId: task.id,
    subject: "Approve a reviewer",
    readCapability: "company:read",
    source: { kind: "rule", id: proposed.id },
    message: { sender: { kind: "agent", id: lead.id, role: "Lead", team: null }, body: "We need a reviewer.", deliveryKey: newId() },
    attempt: { actions: [{ key: "approve", label: "Approve", capability: "company:configure" }] },
  });
  const read = async () => (await ctx.request("GET", `${base()}/${fn.id}/dashboard-lifecycle`)).json();
  expect((await read()).requests).toEqual([
    { id: proposed.id, inboxItem: thread.id, title: "Approve a reviewer", taskIdentifier: task.identifier, verb: "approve" },
  ]);
  const role = vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("operator");
  try {
    expect((await read()).requests).toEqual([]);
  } finally {
    role.mockRestore();
  }
});
