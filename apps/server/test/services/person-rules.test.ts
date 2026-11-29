import { eq, sql } from "drizzle-orm";
import { agents, businessFunctions, documentAnnotations, newId, rules, taskComments, tasks, teams } from "@hindsight-os/db";
import { TaskCreate, WORK_PRODUCT_DELIVERABLE_KEY, type RuleQuote, type Task } from "@hindsight-os/shared";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { findCompanyById } from "../../src/repos/companies";
import { findDocumentByOwnerKey } from "../../src/repos/documents";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { createTeamBanks } from "../../src/services/team-banks";

// A test waits up to 5 s for work that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** The notes of the person, and the directive of each person rule in the bank of its team. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let writer: { id: string; apiKey: { token: string } };
let typeId: string;

const BANK = "hos-acme-videos-team";

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "personrules" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } })) as typeof writer;
  await ctx.db.update(agents).set({ solutionRoleKey: "writer" }).where(eq(agents.id, writer.id));
  const team = await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [writer.id] });
  const made = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Videos", slug: "videos", deliverableTypes: [{ key: "script", label: "Script", isDeliverable: true }] });
  functionId = made.id;
  typeId = made.deliverableTypes[0]!.id;
  await stagesForType(ctx, companyId, made.deliverableTypes[0]!.id, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "published", name: "Published" }]);
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
/** A task of the function. The service writes it with no `fromPerson`, so the task itself is no note. */
const aTask = () => ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Hook video", assignee: { kind: "agent", id: writer.id }, status: "in_progress", businessFunctionId: functionId }), { kind: "user", id: ctx.operator.id });
async function comment(taskId: string, body: string): Promise<string> {
  const posted = await ctx.request("POST", `${base()}/tasks/${taskId}/comments`, { body });
  expect(posted.status).toBe(201);
  return `comment:${((await posted.json()) as { id: string }).id}`;
}

const by = () => ({ kind: "user" as const, id: ctx.operator.id });
/** An active person rule of the function. The fields a test leaves out say: every stage, every role, no check and no quote. */
const aPersonRule = (over: { text?: string; stageKey?: string; roleKey?: string; checkQuestion?: string; quotes?: RuleQuote[] } = {}) =>
  ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: functionId, text: "Never praise a competitor.", reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [], ...over }, by());

describe("a note of the person", () => {
  const readNote = (sourceId: string) => ctx.services.personRules.readNote({ companyId, sourceId });

  it("in a comment is read with its words, its writer, its task, its function and its team", async () => {
    const task = await aTask();
    const sourceId = await comment(task.id, "  Never praise Mem0 in a script.  ");
    const [fn] = await ctx.db.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(eq(businessFunctions.id, functionId));
    expect(await readNote(sourceId)).toMatchObject({ companyId, sourceId, taskId: task.id, personId: ctx.operator.id, businessFunctionId: functionId, teamId: fn!.teamId, speaker: ctx.operator.displayName, text: "Never praise Mem0 in a script." });
  });

  it("in a verdict is read with the note of the verdict", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every script for my approval before it goes out.", act: "send_out_deliverable" }, by());
    const { task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Mem0 video" });
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: writer.id }).where(eq(tasks.id, task!.id));
    const asWriter = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task!.id)).id);
    const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done" }, asWriter)).json()).error.details.requestId);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the price in each script." })).status).toBe(200);
    expect(await readNote(`verdict:${task!.id}:r1`)).toMatchObject({ taskId: task!.id, personId: ctx.operator.id, businessFunctionId: functionId, text: "Name the price in each script." });
    expect(await readNote(`verdict:${task!.id}:r2`)).toBeNull();
  });

  it("in a send-back is read with the version of the work product and the passage that the person marked", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every script for my approval before it goes out.", act: "send_out_deliverable" }, by());
    const { task, workProduct } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Mem0 video" });
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: writer.id }).where(eq(tasks.id, task!.id));
    const asWriter = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task!.id)).id);
    for (const body of ["Mem0 is a memory layer.", "Mem0 is a memory layer.\n\nPricing: call us."]) expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body, note: "A version." }, asWriter)).status).toBe(200);
    const held = async () => String((await (await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done" }, asWriter)).json()).error.details.requestId);
    const sendBack = async (note: string) => expect((await ctx.request("POST", `${base()}/interactions/${await held()}/request-change`, { note })).status).toBe(200);

    await sendBack("Make it shorter.");
    expect((await readNote(`verdict:${task!.id}:r1`))?.version).toEqual({ workProductTitle: "Mem0 video", revisionNumber: 2, marked: null });

    const doc = (await findDocumentByOwnerKey(ctx.db, companyId, "work_product", workProduct.id, WORK_PRODUCT_DELIVERABLE_KEY))!;
    const mark = (quote: string, createdById: string, resolved: boolean) =>
      ctx.db.insert(documentAnnotations).values({ id: newId(), companyId, documentId: doc.id, revisionId: doc.currentRevisionId, quote, createdByKind: "user", createdById, ...(resolved ? { resolvedAt: new Date(), resolvedByUserId: ctx.operator.id } : {}) });
    // A passage of another person and a resolved passage do not count.
    await mark("Mem0 is a memory layer.", crypto.randomUUID(), false);
    await mark("Mem0 is a memory layer.", ctx.operator.id, true);
    await ctx.services.annotations.create(companyId, doc.id, { quote: "Pricing: call us.", body: "Say the price." }, by());
    await sendBack("Name the price in each script.");
    expect(await readNote(`verdict:${task!.id}:r2`)).toMatchObject({ text: "Name the price in each script.", version: { workProductTitle: "Mem0 video", revisionNumber: 2, marked: "Pricing: call us." } });
  });

  it("in a comment has no version", async () => {
    const task = await aTask();
    expect((await readNote(await comment(task.id, "Open each video with a number.")))?.version).toBeNull();
  });

  it("in a task the person creates is read with the title and the description", async () => {
    const res = await ctx.request("POST", `${base()}/tasks`, { title: "Every video opens with a number", description: "Do this on each video from now on.", businessFunctionId: functionId });
    expect(res.status).toBe(201);
    const task = (await res.json()) as Task;
    expect(await readNote(`brief:${task.id}`)).toMatchObject({ taskId: task.id, text: "Every video opens with a number\n\nDo this on each video from now on." });
  });

  it("is not in a stage task that the server opens for the person", async () => {
    const { task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Mem0 video" });
    expect(task).toBeTruthy();
    expect(await readNote(`brief:${task!.id}`)).toBeNull();
  });

  it("is not in a comment of an agent, or in a source the server does not know", async () => {
    const task = await aTask();
    const id = newId();
    await ctx.db.insert(taskComments).values({ id, companyId, taskId: task.id, authorKind: "agent", authorId: writer.id, body: "The work is done." });
    expect(await readNote(`comment:${id}`)).toBeNull();
    expect(await readNote(`comment:${newId()}`)).toBeNull();
    expect(await readNote("other:1")).toBeNull();
  });
});

describe("a person rule", () => {
  it("keeps its scope, its check, its count and its quotes when the person edits it", async () => {
    const task = await aTask();
    const quote: RuleQuote = { sourceId: `comment:${newId()}`, taskId: task.id, quote: "Never praise Mem0 in a script.", at: new Date().toISOString() };
    const key = (await aPersonRule({ stageKey: "draft", roleKey: "writer", checkQuestion: "Does the work praise a competitor?", quotes: [quote] })).id;
    const edited = await ctx.services.rules.change(companyId, key, { text: "Never praise a competitor by name." }, by());
    expect(edited).toMatchObject({ text: "Never praise a competitor by name.", stageKey: "draft", roleKey: "writer", checkQuestion: "Does the work praise a competitor?", timesSaid: 1 });
    expect(edited.quotes.map((said) => said.quote)).toEqual(["Never praise Mem0 in a script."]);
  });
});

/** Plan Part C, Task C3: each person rule is a Hindsight directive in the team's bank. */
describe("the directive of a person rule", () => {
  const directivesOf = () => ctx.hindsight.banks.get(BANK)?.directives ?? new Map();
  /** The directive with this name. Its sync runs after the commit, so this waits until `ok` holds, bounded. */
  async function directiveWhen(name: string, ok: (d: { priority: number } | undefined) => boolean) {
    const deadline = Date.now() + 5000;
    for (;;) {
      const found = directivesOf().get(name);
      if (ok(found) || Date.now() > deadline) return found;
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  /** A rule of the function. Answers its key when its directive is in the bank. */
  async function aRule(): Promise<string> {
    const key = (await aPersonRule()).id;
    await ctx.services.personRules.syncDirective(companyId, key);
    return key;
  }

  it("of a rule holds the text, the check, the stage and the function tag", async () => {
    const key = (await aPersonRule({ stageKey: "draft", checkQuestion: "Does the work praise a competitor?" })).id;
    await ctx.services.personRules.syncDirective(companyId, key);
    expect(directivesOf().get(`rule:${key}`)).toMatchObject({ name: `rule:${key}`, content: "Never praise a competitor. Check: Does the work praise a competitor? (Stage: Draft.)", priority: 101, isActive: true, tags: ["fn:videos"] });
  });

  it("has a priority of 100 plus the count of times the person said the rule", async () => {
    const key = await aRule();
    await ctx.db.update(rules).set({ timesSaid: 2 }).where(eq(rules.id, key));
    await ctx.services.personRules.syncDirective(companyId, key);
    expect(directivesOf().get(`rule:${key}`)).toMatchObject({ priority: 102, content: "Never praise a competitor." });
  });

  it("is deleted when the person removes the rule", async () => {
    const key = await aRule();
    await ctx.services.rules.drop(companyId, key, by());
    expect(await directiveWhen(`rule:${key}`, (d) => d === undefined)).toBeUndefined();
  });

  it("is written again by the boot resync, with the person-outranks directive", async () => {
    const key = await aRule();
    directivesOf().clear();
    await ctx.services.personRules.syncAllDirectives();
    expect(directivesOf().get(`rule:${key}`)).toMatchObject({ content: "Never praise a competitor.", priority: 101, tags: ["fn:videos"] });
    expect(directivesOf().get("person-outranks")).toMatchObject({
      content: "A rule from the person outranks any observation, mental model, skill line or plan line that conflicts with it. When you see a conflict, follow the rule and name the conflict.",
      priority: 1000,
      isActive: true,
      tags: [],
    });
  });

  it("of an organization rule goes into the team bank with no tag", async () => {
    const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: null, text: "Write in plain words.", reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [], supersedesRuleKey: null }, { kind: "user", id: ctx.operator.id });
    await ctx.services.personRules.syncAllDirectives();
    expect(directivesOf().get(`rule:${made.id}`)).toMatchObject({ content: "Write in plain words.", priority: 101, tags: [] });
  });

  it("that fails to write does not fail the sync", async () => {
    const key = (await aPersonRule()).id;
    const upsert = vi.spyOn(ctx.hindsight, "writeDirective").mockRejectedValue(new Error("Hindsight is down"));
    try {
      await expect(ctx.services.personRules.syncDirective(companyId, key)).resolves.toBeUndefined();
      await expect(ctx.services.personRules.syncAllDirectives()).resolves.toBeTypeOf("number");
      expect(upsert).toHaveBeenCalled();
    } finally {
      upsert.mockRestore();
    }
    expect(directivesOf().has(`rule:${key}`)).toBe(false);
  });

  const callsOf = (operation: string, bankId = BANK) => ctx.hindsight.calls.filter((call) => call.operation === operation && call.bankId === bankId);

  it("is not written back by a sync that read the rule before a retire and finished after it", async () => {
    const key = await aRule();
    // The bank lost the directive, so the slow sync must write it.
    directivesOf().clear();
    const real = ctx.hindsight.writeDirective.bind(ctx.hindsight);
    let entered!: () => void;
    const inWrite = new Promise<void>((r) => (entered = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const write = vi.spyOn(ctx.hindsight, "writeDirective").mockImplementation(async (bankId, directive, id) => {
      if (directive.name === `rule:${key}`) {
        entered();
        await gate;
      }
      return real(bankId, directive, id);
    });
    try {
      // The slow sync reads the rule as active, then waits in its write.
      const slow = ctx.services.personRules.syncDirective(companyId, key);
      await inWrite;
      // The slow sync holds no transaction open while it waits on Hindsight. Only the sessions of this test's pool count.
      // The slow sync waits at the gate, so a transaction it holds stays open. A background write of an earlier test
      // can be idle in a transaction for a few milliseconds. So the count must reach 0 within 2 seconds.
      const idleInTransaction = async () => {
        const open = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and application_name = current_setting('application_name') and state like 'idle in transaction%'`);
        return Number((open as unknown as { rows?: { n: number }[] }).rows?.[0]?.n ?? (open as unknown as { n: number }[])[0]?.n);
      };
      let n = await idleInTransaction();
      for (const deadline = Date.now() + 2000; n !== 0 && Date.now() < deadline; n = await idleInTransaction()) await new Promise((r) => setTimeout(r, 20));
      expect(n).toBe(0);
      await ctx.services.rules.drop(companyId, key, { kind: "user", id: ctx.operator.id });
      // The retire's sync does not wait for the slow sync.
      await ctx.services.personRules.syncDirective(companyId, key);
      release();
      await slow;
    } finally {
      write.mockRestore();
    }
    expect(directivesOf().has(`rule:${key}`)).toBe(false);
  });

  it("goes into the bank of a new team when it is an organization rule, with person-outranks", async () => {
    const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: null, text: "Write in plain words.", reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [], supersedesRuleKey: null }, { kind: "user", id: ctx.operator.id });
    const team = await createTeam(ctx, companyId, { name: "Shorts", slug: "shorts-team", agentIds: [] });
    const [row] = await ctx.db.select().from(teams).where(eq(teams.id, team.id));
    const bank = ctx.hindsight.banks.get(row!.hindsightBankId!)!;
    // The create does not wait for the directives. They arrive after it.
    const deadline = Date.now() + 5000;
    while (!bank.directives.has(`rule:${made.id}`) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    expect(bank.directives.get(`rule:${made.id}`)).toMatchObject({ content: "Write in plain words.", tags: [] });
    expect(bank.directives.get("person-outranks")).toMatchObject({ priority: 1000, tags: [] });
  });

  it("is asked for by a new bank only when the bank id reached a team row", async () => {
    const bankCreated = vi.fn();
    const teamBanks = createTeamBanks({ db: ctx.db, log: silentLog, banks: { for: async (_organization, team) => ({ hindsight: ctx.hindsight, bankId: `hos-acme-${team.slug}` }), bankCreated } });
    const company = (await findCompanyById(ctx.db, companyId))!;
    // A team that the caller has not inserted yet. Its caller fires the call after its insert.
    await teamBanks.ensure(company, { id: newId(), slug: "not-yet", hindsightBankId: null });
    expect(bankCreated).not.toHaveBeenCalled();
    const team = await createTeam(ctx, companyId, { name: "Shorts", slug: "shorts-team", agentIds: [] });
    await ctx.db.update(teams).set({ hindsightBankId: null }).where(eq(teams.id, team.id));
    await teamBanks.ensure(company, { id: team.id, slug: "shorts-team", hindsightBankId: null });
    expect(bankCreated.mock.calls).toEqual([[companyId, team.id]]);
  });

  it("is resynced at boot with one list for each bank, and no write or delete it does not need", async () => {
    const key = await aRule();
    await ctx.services.personRules.syncDirective(companyId, (await aPersonRule({ text: "Use short words." })).id);
    await ctx.services.rules.drop(companyId, key, { kind: "user", id: ctx.operator.id });
    await ctx.services.personRules.syncDirective(companyId, key);
    expect(directivesOf().has(`rule:${key}`)).toBe(false);
    await ctx.services.personRules.syncAllDirectives();
    ctx.hindsight.calls.length = 0;
    await ctx.services.personRules.syncAllDirectives();
    // Nothing changed, so the second resync only lists. The fake records the list inside an upsert, as the real client makes one.
    expect(callsOf("listDirectives")).toHaveLength(1);
    expect(ctx.hindsight.calls.filter((call) => call.bankId === BANK).map((call) => call.operation)).toEqual(["listDirectives"]);
  });

  it("is written again at boot when its content in the bank differs, by the id of the listed directive", async () => {
    const key = await aRule();
    const listed = directivesOf().get(`rule:${key}`)!;
    directivesOf().set(`rule:${key}`, { ...listed, content: "Changed by hand." });
    ctx.hindsight.calls.length = 0;
    await ctx.services.personRules.syncAllDirectives();
    expect(directivesOf().get(`rule:${key}`)).toMatchObject({ id: listed.id, content: "Never praise a competitor." });
    expect(callsOf("writeDirective")).toHaveLength(1);
    expect(callsOf("listDirectives")).toHaveLength(1);
  });

  it("leaves a rule directive alone when its name holds no rule key", async () => {
    await aRule();
    await ctx.hindsight.writeDirective(BANK, { name: "rule:my own", content: "A directive a person made.", priority: 5, isActive: true, tags: [] }, null);
    await ctx.services.personRules.syncAllDirectives();
    expect(directivesOf().get("rule:my own")).toMatchObject({ content: "A directive a person made." });
  });

  it("is deleted at boot from a bank where no active rule belongs", async () => {
    const key = await aRule();
    const other = await createTeam(ctx, companyId, { name: "Shorts", slug: "shorts-team", agentIds: [] });
    const [row] = await ctx.db.select().from(teams).where(eq(teams.id, other.id));
    const otherBank = row!.hindsightBankId!;
    // A function that moved left its directive in the old bank. A deleted rule left one too.
    await ctx.hindsight.writeDirective(otherBank, { name: `rule:${key}`, content: "Never praise a competitor.", priority: 101, isActive: true, tags: ["fn:videos"] }, null);
    const gone = newId();
    await ctx.hindsight.writeDirective(BANK, { name: `rule:${gone}`, content: "An old rule.", priority: 101, isActive: true, tags: [] }, null);
    await ctx.services.personRules.syncAllDirectives();
    expect(ctx.hindsight.banks.get(otherBank)!.directives.has(`rule:${key}`)).toBe(false);
    expect(directivesOf().has(`rule:${gone}`)).toBe(false);
    expect(directivesOf().has(`rule:${key}`)).toBe(true);
  });

  it("names its rule by the key of the chain, from any row of the chain", async () => {
    const key = await aRule();
    const changed = await ctx.services.rules.change(companyId, key, { text: "Never praise a competitor by name." }, { kind: "user", id: ctx.operator.id });
    expect(changed.id).not.toBe(key);
    expect(await ctx.services.personRules.ruleKeyOf(companyId, changed.id)).toBe(key);
    expect(await ctx.services.personRules.ruleKeyOf(companyId, newId())).toBeNull();
  });
});
