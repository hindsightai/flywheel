import { eq } from "drizzle-orm";
import type { ReflectInput, ReflectResult } from "@hindsight-os/hindsight-client";
import { businessFunctions } from "@hindsight-os/db";
import { aWorkProduct, createBusinessFunctionWithNoGuardrails, createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { BRIEF_CACHE_MAX, BRIEF_FAILURE_TTL_MS, BRIEF_TTL_MS, briefCache, clearBriefs } from "../../src/services/brief";

vi.setConfig({ testTimeout: 15_000 });

/** Plan Part E, Task E2: a reflect brief before work on a deliverable. */
const BANK = "hos-acme-battlecards-team";
const BRIEF = "Name the source of each price. The person sent back two cards with no source.";
const isBrief = (query: string) => query.startsWith("A worker is about to do");

/**
 * The brief's reflect never answers, so the brief's own timeout ends it. Every other reflect answers as before. A task
 * the person writes routes its brief as a note, and that route reflects too. A reflect that never answered held the
 * route open, and the next reset waits for every route.
 */
function hangBriefs() {
  const real = ctx.hindsight.reflect.bind(ctx.hindsight);
  return vi.spyOn(ctx.hindsight, "reflect").mockImplementation((bankId, input, ...rest) => (isBrief(input.query) ? new Promise<ReflectResult>(() => {}) : real(bankId, input, ...rest)));
}
const answer = (text: string): ReflectResult => ({ text, structured: null, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });

let ctx: TestContext;
let companyId: string;
let agentId: string;
let functionId: string;
let cardTypeId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "brief", runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  clearBriefs();
  companyId = (await createCompany(ctx)).id;
  agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })).id;
  const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", agentIds: [agentId] })).id;
  const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, {
    teamId,
    name: "Battlecards",
    slug: "battlecards",
    deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
  });
  functionId = made.id;
  cardTypeId = made.deliverableTypes[0]!.id;
});
afterAll(() => ctx.close());

const me = () => ({ kind: "agent" as const, id: agentId });
const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};
const briefCalls = () => ctx.hindsight.calls.filter((call) => call.operation === "reflect" && isBrief((call.input as ReflectInput | undefined)?.query ?? ""));
const promptOf = (taskId: string) => ctx.fakeAdapter.calls.find((call) => call.env.HOS_TASK_ID === taskId)?.prompt ?? "";
const aCard = async () => (await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0 battlecard", fields: { competitor: "Mem0" }, task: { assignee: me(), status: "todo" } })).task!;

describe("the brief before work on a deliverable", () => {
  it("a work product task gets the brief text, from a low reflect on the function's memories", async () => {
    ctx.hindsight.setReflectAnswer(BANK, isBrief, answer(BRIEF));
    const card = await aCard();
    await run();
    const prompt = promptOf(card.id);
    expect(prompt).toContain("## Before you start\n");
    expect(prompt.slice(prompt.indexOf("## Before you start\n"))).toContain(BRIEF);
    const [call] = briefCalls();
    const input = call!.input as ReflectInput;
    expect(input.query).toContain(`of the Battlecard "Mem0 battlecard"`);
    expect(input).toMatchObject({ budget: "low", maxTokens: 1200, tagGroups: [{ tags: ["fn:battlecards"], match: "any_strict" }] });
  });

  it("a task with no work product calls no reflect", async () => {
    ctx.hindsight.setReflectAnswer(BANK, isBrief, answer(BRIEF));
    const plain = await createTask(ctx, companyId, { title: "Read the market", businessFunctionId: functionId, assignee: me(), status: "todo" });
    await run();
    expect(promptOf(plain.id)).not.toBe("");
    expect(promptOf(plain.id)).not.toContain("## Before you start");
    expect(briefCalls()).toHaveLength(0);
  });

  it("a timeout leaves the section out, and the run goes on", async () => {
    await ctx.db.update(businessFunctions).set({ pacing: { briefTimeoutMs: 1000 } }).where(eq(businessFunctions.id, functionId));
    const reflect = hangBriefs();
    try {
      const card = await aCard();
      const started = Date.now();
      await run();
      expect(Date.now() - started).toBeLessThan(8000);
      expect(reflect).toHaveBeenCalled();
      const prompt = promptOf(card.id);
      expect(prompt).not.toBe("");
      expect(prompt).not.toContain("## Before you start");
    } finally {
      reflect.mockRestore();
    }
  });

  it("a timeout, then a second run within 5 minutes, makes no second reflect call", async () => {
    await ctx.db.update(businessFunctions).set({ pacing: { briefTimeoutMs: 1000 } }).where(eq(businessFunctions.id, functionId));
    const reflect = hangBriefs();
    try {
      const card = await aCard();
      const briefs = () => reflect.mock.calls.filter(([, input]) => isBrief(input.query));
      await run();
      expect(briefs()).toHaveLength(1);
      const second = await createTask(ctx, companyId, { title: "Check the card's prices", workProductId: card.workProductId, assignee: me(), status: "todo" });
      await run();
      expect(promptOf(second.id)).not.toBe("");
      expect(promptOf(second.id)).not.toContain("## Before you start");
      expect(briefs()).toHaveLength(1);
    } finally {
      reflect.mockRestore();
    }
  });

  it("a second run within the hour reuses the cache", async () => {
    ctx.hindsight.setReflectAnswer(BANK, isBrief, answer(BRIEF));
    const card = await aCard();
    await run();
    const second = await createTask(ctx, companyId, { title: "Check the card's prices", workProductId: card.workProductId, assignee: me(), status: "todo" });
    await run();
    expect(promptOf(card.id)).toContain(BRIEF);
    expect(promptOf(second.id)).toContain(BRIEF);
    expect(briefCalls()).toHaveLength(1);
  });
});

describe("the brief cache", () => {
  beforeEach(() => clearBriefs());

  it("forgets an answer after one hour", () => {
    briefCache.set("wp-1\u0000Draft", "text", 0);
    expect(briefCache.get("wp-1\u0000Draft", BRIEF_TTL_MS - 1)).toBe("text");
    expect(briefCache.get("wp-1\u0000Draft", BRIEF_TTL_MS)).toBeUndefined();
  });

  it("forgets a failure after 5 minutes", () => {
    briefCache.set("wp-1\u0000Draft", null, 0);
    expect(briefCache.get("wp-1\u0000Draft", BRIEF_FAILURE_TTL_MS - 1)).toBeNull();
    expect(briefCache.get("wp-1\u0000Draft", BRIEF_FAILURE_TTL_MS)).toBeUndefined();
  });

  it(`holds at most ${BRIEF_CACHE_MAX} answers and drops the oldest first`, () => {
    for (let i = 0; i <= BRIEF_CACHE_MAX; i += 1) briefCache.set(`wp-${i}`, `text ${i}`, 0);
    expect(briefCache.size()).toBe(BRIEF_CACHE_MAX);
    expect(briefCache.get("wp-0", 1)).toBeUndefined();
    expect(briefCache.get(`wp-${BRIEF_CACHE_MAX}`, 1)).toBe(`text ${BRIEF_CACHE_MAX}`);
  });
});
