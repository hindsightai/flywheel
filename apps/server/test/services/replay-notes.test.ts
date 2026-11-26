import { and, eq, ne } from "drizzle-orm";
import type { ReflectResult } from "@hindsight-os/hindsight-client";
import { agents, newId, ruleHits, rules, skillAmendments, taskComments } from "@hindsight-os/db";
import { TaskCreate, type ReplayNotesResult } from "@hindsight-os/shared";
import { asAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

vi.setConfig({ testTimeout: 15_000 });

/** Plan Part L, Task L4: a command replays the notes of an existing team. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let writer: { id: string; apiKey: { token: string } };

const BANK = "hos-acme-videos-team";

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "replaynotes" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } })) as typeof writer;
  await ctx.db.update(agents).set({ solutionRoleKey: "writer" }).where(eq(agents.id, writer.id));
  const team = await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [writer.id] });
  const made = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Videos", slug: "videos", deliverableTypes: [{ key: "script", label: "Script", isDeliverable: true }] });
  functionId = made.id;
  await stagesForType(ctx, companyId, made.deliverableTypes[0]!.id, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "published", name: "Published" }]);
});
afterAll(async () => {
  await ctx.services.personRules.idle();
  await ctx.close();
});

const replayPath = () => `/api/v1/companies/${companyId}/business-functions/${functionId}/replay-notes`;
const aTask = () => ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Hook video", assignee: { kind: "agent", id: writer.id }, status: "in_progress", businessFunctionId: functionId }), { kind: "user", id: ctx.operator.id });

/**
 * A comment of the person from before the team learned from notes. The test writes the row itself, so no call after
 * the commit distils it, and it has no hit.
 */
async function oldComment(taskId: string, body: string, at: Date): Promise<string> {
  const id = newId();
  await ctx.db.insert(taskComments).values({ id, companyId, taskId, authorKind: "user", authorId: ctx.operator.id, body, createdAt: at, updatedAt: at });
  return `comment:${id}`;
}

const answer = (over: Record<string, unknown> = {}): ReflectResult => ({
  text: "",
  structured: { isRule: true, rule: "Never praise a competitor.", repeats: [], replaces: [], stage: null, role: null, check: null, ...over },
  basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] },
});
const answerFor = (words: string, over: Record<string, unknown> = {}) => ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes(words), answer(over));

const allHits = () => ctx.db.select().from(ruleHits).where(eq(ruleHits.companyId, companyId));
const personRules = () => ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.source, "person")));
const allRules = () => ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), ne(rules.source, "guardrail")));

async function replay(dryRun: boolean): Promise<ReplayNotesResult> {
  const res = await ctx.request("POST", replayPath(), { dryRun });
  expect(res.status).toBe(200);
  const body = (await res.json()) as ReplayNotesResult;
  await ctx.services.personRules.idle();
  return body;
}

describe("replay of a function's notes", () => {
  it("in a dry run says the rules it would make and writes nothing", async () => {
    const task = await aTask();
    const first = await oldComment(task.id, "Never praise Mem0 in a script.", new Date(Date.now() - 3 * 86_400_000));
    const second = await oldComment(task.id, "Again: do not praise Zep.", new Date(Date.now() - 2 * 86_400_000));
    answerFor("Never praise Mem0", { stage: "draft", check: "Does the work praise a competitor?" });
    // The dry run sends the rule that the first note would make to the distiller of the second note.
    answerFor("Again: do not praise", { repeats: ["dry-run-1"] });
    const rulesBefore = await allRules();
    const callsBefore = ctx.hindsight.calls.length;

    const count = await ctx.request("GET", replayPath());
    expect(count.status).toBe(200);
    expect(await count.json()).toEqual({ notes: 2 });

    const result = await replay(true);
    expect(result.dryRun).toBe(true);
    expect(result.notes).toBe(2);
    expect(result.items.map((item) => ({ sourceId: item.sourceId, outcome: item.outcome, rule: item.rule }))).toEqual([
      { sourceId: first, outcome: "new", rule: "Never praise a competitor." },
      { sourceId: second, outcome: "repeat", rule: "Never praise a competitor." },
    ]);
    expect(result.items[0]).toMatchObject({ stage: "draft", check: "Does the work praise a competitor?", note: "Never praise Mem0 in a script." });

    // Nothing in the database changed.
    expect(await allHits()).toEqual([]);
    expect(await allRules()).toEqual(rulesBefore);
    expect(await ctx.db.select().from(skillAmendments).where(eq(skillAmendments.companyId, companyId))).toEqual([]);
    // Hindsight got only the two reflects of the distiller: no retain, no directive, no sweep.
    expect(ctx.hindsight.calls.slice(callsBefore).map((call) => call.operation)).toEqual(["reflect", "reflect"]);
    expect(ctx.hindsight.retained(BANK).filter((item) => item.documentId?.startsWith("rule:"))).toEqual([]);
  });

  it("makes the rules, and a second run makes no new hits", async () => {
    const task = await aTask();
    const first = await oldComment(task.id, "Never praise Mem0 in a script.", new Date(Date.now() - 3 * 86_400_000));
    const second = await oldComment(task.id, "Fix the typo in line 3.", new Date(Date.now() - 2 * 86_400_000));
    answerFor("Never praise Mem0");
    answerFor("Fix the typo", { isRule: false, rule: "" });

    const result = await replay(false);
    expect(result).toMatchObject({ dryRun: false, notes: 2 });
    expect(result.items.map((item) => ({ sourceId: item.sourceId, outcome: item.outcome, rule: item.rule }))).toEqual([
      { sourceId: first, outcome: "new", rule: "Never praise a competitor." },
      { sourceId: second, outcome: "none", rule: null },
    ]);
    const made = await personRules();
    expect(made).toHaveLength(1);
    const hits = await allHits();
    expect(hits.filter((hit) => hit.kind !== "claimed").map((hit) => ({ sourceId: hit.sourceId, kind: hit.kind }))).toEqual(
      expect.arrayContaining([
        { sourceId: first, kind: "new" },
        { sourceId: second, kind: "none" },
      ]),
    );

    const reflectsBefore = ctx.hindsight.calls.filter((call) => call.operation === "reflect").length;
    const again = await replay(false);
    expect(again).toEqual({ dryRun: false, notes: 0, items: [] });
    expect(await allHits()).toHaveLength(hits.length);
    expect(await personRules()).toHaveLength(1);
    expect(ctx.hindsight.calls.filter((call) => call.operation === "reflect")).toHaveLength(reflectsBefore);
  });

  it("refuses an agent key", async () => {
    const res = await ctx.request("POST", replayPath(), { dryRun: true }, asAgent(writer.apiKey.token));
    expect([401, 403]).toContain(res.status);
  });

  it("answers 404 for a function of no organization", async () => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/business-functions/${newId()}/replay-notes`, { dryRun: true });
    expect(res.status).toBe(404);
  });
});
