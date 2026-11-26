import { eq } from "drizzle-orm";
import { documents, libraryDocuments, skills, tasks } from "@hindsight-os/db";
import { createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { createLibraryService } from "../../src/services/library";

/**
 * Plan Task E1 and Part W1: the organization's library, in the HOS database. A search finds a document by the stem of
 * a word. It reads every team of the organization, or only the teams it names. Each match names its team. The texts
 * here are placeholders about no domain.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let otherTeamId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "library" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId, { name: "One", slug: "one" })).id;
  otherTeamId = (await createTeam(ctx, companyId, { name: "Two", slug: "two" })).id;
});
afterAll(() => ctx.close());

const library = () => ctx.services.library;

describe("the library", () => {
  it("a stemmed match finds the document", async () => {
    await library().write({ companyId, teamId, kind: "research", title: "Notes on widgets", body: "The widget counts went up after the change.", sourceRef: "task:a" });
    const found = await library().search(companyId, "counting widget", 5);
    expect(found.map((doc) => doc.title)).toEqual(["Notes on widgets"]);
    expect(found[0]!.kind).toBe("research");
    expect(typeof found[0]!.createdAt).toBe("string");
  });

  it("a search with no team finds the documents of every team, and each match names its team", async () => {
    await library().write({ companyId, teamId, kind: "research", title: "Widgets here", body: "The widget counts went up.", sourceRef: "task:a" });
    await library().write({ companyId, teamId: otherTeamId, kind: "lookback", title: "Widgets there", body: "The widget counts went down.", sourceRef: "task:b" });
    const found = await library().search(companyId, "widget", 5);
    expect(found.map((doc) => [doc.title, doc.teamId, doc.teamSlug, doc.teamName]).sort()).toEqual([
      ["Widgets here", teamId, "one", "One"],
      ["Widgets there", otherTeamId, "two", "Two"],
    ]);
  });

  it("a team filter keeps the documents of the teams it names", async () => {
    const thirdTeamId = (await createTeam(ctx, companyId, { name: "Three", slug: "three" })).id;
    await library().write({ companyId, teamId, kind: "research", title: "Widgets one", body: "widget", sourceRef: "task:a" });
    await library().write({ companyId, teamId: otherTeamId, kind: "research", title: "Widgets two", body: "widget", sourceRef: "task:b" });
    await library().write({ companyId, teamId: thirdTeamId, kind: "research", title: "Widgets three", body: "widget", sourceRef: "task:c" });
    expect((await library().search(companyId, "widget", 5, { teamIds: [otherTeamId] })).map((doc) => doc.title)).toEqual(["Widgets two"]);
    expect((await library().search(companyId, "widget", 5, { teamIds: [teamId, thirdTeamId] })).map((doc) => doc.title).sort()).toEqual(["Widgets one", "Widgets three"]);
    expect(await library().search(companyId, "widget", 5, { teamIds: [] })).toEqual([]);
  });

  it("does not find a document of another organization", async () => {
    const otherCompanyId = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    const foreignTeamId = (await createTeam(ctx, otherCompanyId, { name: "Away", slug: "away" })).id;
    await library().write({ companyId: otherCompanyId, teamId: foreignTeamId, kind: "research", title: "Widgets away", body: "widget", sourceRef: "task:a" });
    expect(await library().search(companyId, "widget", 5)).toEqual([]);
  });

  it("a second write from the same source replaces the first", async () => {
    await library().write({ companyId, teamId, kind: "lookback", title: "First", body: "widget", sourceRef: "lookback:x" });
    await library().write({ companyId, teamId, kind: "lookback", title: "Second", body: "widget", sourceRef: "lookback:x" });
    expect((await library().search(companyId, "widget", 5)).map((doc) => doc.title)).toEqual(["Second"]);
  });

  it("an empty query and a query of stop words find nothing and do not fail", async () => {
    await library().write({ companyId, teamId, kind: "research", title: "Widgets", body: "widget", sourceRef: "task:c" });
    expect(await library().search(companyId, "", 5)).toEqual([]);
    expect(await library().search(companyId, "the and of", 5)).toEqual([]);
  });

  it("anyWords finds a document that holds one word of many, and returns at most the limit", async () => {
    for (const n of [1, 2, 3]) await library().write({ companyId, teamId, kind: "research", title: `Widget report ${n}`, body: "widget", sourceRef: `task:${n}` });
    expect(await library().search(companyId, "widget gadget sprocket", 5)).toEqual([]);
    expect(await library().search(companyId, "widget gadget sprocket", 2, { anyWords: true })).toHaveLength(2);
  });
});

/**
 * Plan Task E2: what reaches the library on its own. A done task on a skill with `output: research` adds its result
 * document and its attached files, after the close commits. A look-back adds its report. A task on any other skill
 * adds nothing.
 */
describe("what gets written", () => {
  let agentId: string;
  let ownTeamId: string;
  const skillWith = async (slug: string, extra: string, inCompany = companyId) => {
    const res = await ctx.request("POST", `/api/v1/companies/${inCompany}/skills`, { files: [{ path: "SKILL.md", body: `---\nname: ${slug}\ndescription: x\n${extra}---\n\n# Body\n` }] });
    return ((await res.json()) as { id: string }).id;
  };
  const research = () => skillWith("finding-out", "output: research\n");
  const aTask = async (skillId: string | null) => {
    const task = (await createTask(ctx, companyId, { title: "Find out about widgets", assignee: { kind: "agent", id: agentId } })) as { id: string };
    if (skillId) await ctx.db.update(tasks).set({ skillId }).where(eq(tasks.id, task.id));
    return task.id;
  };
  const aDocument = async (taskId: string, title: string, body: string) => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "task", ownerId: taskId, title, body });
    return ((await res.json()) as { id: string }).id;
  };
  const aFile = async (taskId: string, filename: string, text: string) => {
    const asset = await ctx.services.attachments.upload(companyId, { filename, contentType: "text/plain", bytes: Buffer.from(text), by: null });
    await ctx.services.attachments.attach(companyId, taskId, asset.id, null);
  };
  const taskOn = async (skillId: string | null) => {
    const taskId = await aTask(skillId);
    await aDocument(taskId, "Widget findings", "Widgets sell best in pairs.");
    await aFile(taskId, "widget-notes.txt", "A gadget note on widgets.");
    return taskId;
  };
  const done = (taskId: string) => ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${taskId}`, { status: "done", resolution: "Found it." });
  const rows = () => ctx.db.select().from(libraryDocuments).where(eq(libraryDocuments.companyId, companyId));
  /** The write runs after the commit, so this waits for `n` rows, bounded. A wait for 0 rows waits the whole bound. */
  async function rowsAfter(n: number, boundMs = 3000) {
    const deadline = Date.now() + boundMs;
    for (;;) {
      const found = await rows();
      if ((n > 0 && found.length >= n) || Date.now() > deadline) return found;
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  const trust = (state: "quarantined" | "promoted" | "external", over: Record<string, unknown> = {}) => ({ state, sourceAgentId: agentId, sourceRunId: null, promotedBy: null, promotedAt: null, ...over });

  beforeEach(async () => {
    agentId = ((await hireAgent(ctx, companyId, { name: "Finder" })) as { id: string }).id;
    ownTeamId = (await createTeam(ctx, companyId, { name: "Three", slug: "three", agentIds: [agentId] })).id;
  });

  it("a done task on a research skill adds its document and its attached file to the library, with the team of the task", async () => {
    const taskId = await taskOn(await research());
    expect((await done(taskId)).status).toBe(200);
    const found = await rowsAfter(2);
    expect(found.map((row) => [row.kind, row.title, row.teamId, row.taskId]).sort()).toEqual([
      ["research", "Widget findings", ownTeamId, taskId],
      ["source", "widget-notes.txt", ownTeamId, taskId],
    ]);
    expect(found.find((row) => row.kind === "source")!.body).toContain("A gadget note on widgets.");
    expect((await library().search(companyId, "pair", 5, { teamIds: [ownTeamId] })).map((doc) => doc.title)).toEqual(["Widget findings"]);
  });

  it("copies only the result document: the task's newest document, not the earlier ones", async () => {
    const taskId = await aTask(await research());
    await aDocument(taskId, "Early notes", "First widget notes.");
    await new Promise((r) => setTimeout(r, 20));
    await aDocument(taskId, "Widget findings", "Widgets sell best in pairs.");
    await done(taskId);
    expect((await rowsAfter(1)).map((row) => row.title)).toEqual(["Widget findings"]);
    expect((await rowsAfter(2, 300)).map((row) => row.title)).toEqual(["Widget findings"]);
  });

  it.each([
    ["quarantined", trust("quarantined")],
    ["kept hidden by the person", trust("quarantined", { keptHidden: true })],
    ["from outside the product", trust("external")],
  ])("never copies a result document that is %s", async (_name, sourceTrust) => {
    const taskId = await aTask(await research());
    const docId = await aDocument(taskId, "Widget findings", "Widgets sell best in pairs.");
    await ctx.db.update(documents).set({ sourceTrust: sourceTrust as never }).where(eq(documents.id, docId));
    await done(taskId);
    expect(await rowsAfter(0, 800)).toEqual([]);
  });

  it("copies a result document that the person published", async () => {
    const taskId = await aTask(await research());
    const docId = await aDocument(taskId, "Widget findings", "Widgets sell best in pairs.");
    await ctx.db.update(documents).set({ sourceTrust: trust("promoted") as never }).where(eq(documents.id, docId));
    await done(taskId);
    expect((await rowsAfter(1)).map((row) => row.title)).toEqual(["Widget findings"]);
  });

  it("a file with a NUL byte is kept without it, and the other files are kept too", async () => {
    const taskId = await aTask(await research());
    await aFile(taskId, "bad.txt", "before\u0000after");
    await aFile(taskId, "good.txt", "fine text");
    expect((await done(taskId)).status).toBe(200);
    const found = await rowsAfter(2);
    expect(found.map((row) => row.title).sort()).toEqual(["bad.txt", "good.txt"]);
    expect(found.find((row) => row.title === "bad.txt")!.body).toContain("beforeafter");
  });

  it("keeps at most 10 attached files of a task", async () => {
    const taskId = await aTask(await research());
    for (let n = 0; n < 12; n += 1) await aFile(taskId, `file-${n}.txt`, `text ${n}`);
    await done(taskId);
    expect(await rowsAfter(10)).toHaveLength(10);
    expect(await rowsAfter(11, 500)).toHaveLength(10);
  });

  it("files a task with no function under its agent's team, not under the team of its skill", async () => {
    const otherTeam = (await createTeam(ctx, companyId, { name: "Four", slug: "four" })).id;
    const skillId = await research();
    await ctx.db.update(skills).set({ teamId: otherTeam }).where(eq(skills.id, skillId));
    await done(await taskOn(skillId));
    expect(new Set((await rowsAfter(2)).map((row) => row.teamId))).toEqual(new Set([ownTeamId]));
  });

  it("reads the skill of the task's own organization only", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    await done(await taskOn(await skillWith("finding-out", "output: research\n", other)));
    expect(await rowsAfter(0, 800)).toEqual([]);
  });

  it("a done task on another skill, a task with no skill, and a cancelled research task add nothing", async () => {
    await done(await taskOn(await skillWith("doing-a-thing", "")));
    await done(await taskOn(null));
    const cancelled = await taskOn(await research());
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${cancelled}`, { status: "cancelled" });
    expect(await rowsAfter(0, 800)).toEqual([]);
  });

  it("a close that has not committed after the last read logs a warning with the task id, and writes nothing", async () => {
    const warnings: Array<{ msg: string; meta?: Record<string, unknown> }> = [];
    const log = { debug() {}, info() {}, error() {}, warn: (msg: string, meta?: Record<string, unknown>) => warnings.push({ msg, ...(meta ? { meta } : {}) }) };
    const taskId = await taskOn(await research());
    expect(await createLibraryService({ db: ctx.db, log }).addResearchOf(companyId, taskId)).toBe(0);
    expect(warnings).toEqual([expect.objectContaining({ meta: expect.objectContaining({ companyId, taskId }) })]);
    expect(await rows()).toEqual([]);
  });

  it("a look-back report goes to the library with kind lookback, and a second look-back on the task replaces it", async () => {
    const task = (await createTask(ctx, companyId, { title: "Make a widget", assignee: { kind: "agent", id: agentId } })) as { id: string };
    await ctx.services.memory.recordLookback(companyId, agentId, { taskId: task.id, whatWentWrong: "The widget was late.", why: "I skipped the check.", nextTime: "Check first." });
    await ctx.services.memory.recordLookback(companyId, agentId, { taskId: task.id, whatWentWrong: "The widget was late again.", why: "I skipped the check.", nextTime: "Check first." });
    const found = await rows();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "lookback", teamId: ownTeamId, taskId: task.id });
    expect(found[0]!.body).toContain("late again");
  });
});
