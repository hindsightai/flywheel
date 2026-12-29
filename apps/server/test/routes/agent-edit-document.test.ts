import { eq } from "drizzle-orm";
import { agentApiKeys, documentRevisions, documents, teams } from "@hindsightai/db";
import type { SourceTrust } from "@hindsightai/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { asAgent, boundAgent, createCompany, createTask, hireAgent, startRun, UNKNOWN_ID } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { seedPlan } from "../support/open-the-plan";

type Hired = { id: string; apiKey: { token: string } };

let ctx: TestContext;
let companyId: string;
let writer: Hired;
let task: { id: string };
let auth: Record<string, string>;
beforeAll(async () => {
  // Legacy fixture for the protected plan document.
  ctx = await createLegacyWorkflowContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", charter: "Write short." })) as Hired;
  task = await createTask(ctx, companyId, { title: "Draft", assignee: { kind: "agent", id: writer.id } });
  auth = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task.id)).id);
});
afterAll(() => ctx.close());

const BODY = ["# Link map", "", "| Page | Links |", "| --- | --- |", "| Home | 3 |", "| Prices | 3 |"].join("\n");
const operator = () => ({ kind: "user" as const, id: ctx.operator.id });
const aDocument = (body = BODY, ownerId = task.id) => ctx.services.documents.create(companyId, { ownerKind: "task", ownerId, key: "link-map", title: "Link map", body }, operator());
const edit = (documentId: string, body: Record<string, unknown>, headers = auth) => ctx.request("POST", `/api/v1/agents/me/documents/${documentId}/edit`, body, headers);
const upsert = (body: Record<string, unknown>, headers = auth) => ctx.request("POST", "/api/v1/agents/me/documents", body, headers);
const current = async (documentId: string) => (await ctx.services.documents.get(companyId, documentId)).currentRevision;
const revisionCount = async (documentId: string) => (await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, documentId))).length;
const messageOf = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;
const lowTrust = (agentId: string, taskIds: string[]) => ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agentId}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], taskIds } });
const stampOf = async (documentId: string) => (await ctx.db.select({ sourceTrust: documents.sourceTrust }).from(documents).where(eq(documents.id, documentId)))[0]!.sourceTrust;

describe("edit_document changes 1 part of a document", () => {
  it("replaces the 1 place that find matches, as a new revision by the agent in this run, and answers with no body", async () => {
    const doc = await aDocument();
    const res = await edit(doc.id, { note: "Home has 4 links now.", replace: { find: "| Home | 3 |", with: "| Home | 4 |" } });
    expect(res.status, await res.clone().text()).toBe(200);
    const after = BODY.replace("| Home | 3 |", "| Home | 4 |");
    const revision = await current(doc.id);
    expect(await res.json()).toEqual({ id: doc.id, key: "link-map", title: "Link map", revisionNumber: 2, chars: after.length, changedOn: revision.createdAt.slice(0, 10), note: "Home has 4 links now." });
    expect(revision).toMatchObject({ revisionNumber: 2, body: after, summary: "Home has 4 links now.", author: { kind: "agent", id: writer.id }, taskId: null });
    const [row] = await ctx.db.select({ runId: documentRevisions.runId }).from(documentRevisions).where(eq(documentRevisions.id, revision.id));
    expect(row!.runId).toBe(auth["x-flywheel-run-id"]);
  });

  it("writes the replacement text as it is, also when it holds a replacement pattern", async () => {
    const doc = await aDocument();
    expect((await edit(doc.id, { note: "A price.", replace: { find: "| Prices | 3 |", with: "| Prices | $& $1 $$ |" } })).status).toBe(200);
    expect((await current(doc.id)).body).toBe(BODY.replace("| Prices | 3 |", () => "| Prices | $& $1 $$ |"));
  });

  it("removes the 1 place when the replacement is empty", async () => {
    const doc = await aDocument();
    expect((await edit(doc.id, { note: "Prices is gone.", replace: { find: "\n| Prices | 3 |", with: "" } })).status).toBe(200);
    expect((await current(doc.id)).body).toBe(BODY.replace("\n| Prices | 3 |", ""));
  });

  it("appends the text under the body, after 1 empty line", async () => {
    const doc = await aDocument(`${BODY}\n\n`);
    expect((await edit(doc.id, { note: "A new page.", append: "| Blog | 1 |" })).status).toBe(200);
    expect((await current(doc.id)).body).toBe(`${BODY}\n\n| Blog | 1 |`);
    const empty = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: task.id, key: "notes", title: "Notes", body: "" }, operator());
    expect((await edit(empty.id, { note: "The first line.", append: "First." })).status).toBe(200);
    expect((await current(empty.id)).body).toBe("First.");
  });

  it("refuses a find that matches 0 places or 2 places, gives the count, and writes no revision", async () => {
    const doc = await aDocument();
    const none = await edit(doc.id, { note: "A change.", replace: { find: "| About | 3 |", with: "x" } });
    expect(none.status).toBe(400);
    const noneBody = (await none.json()) as { error: { message: string; details: Record<string, unknown> } };
    expect(noneBody.error.message).toBe("The text of find matches 0 places in the document. It must match exactly 1 place.");
    expect(noneBody.error.details).toMatchObject({ field: "replace.find", matches: 0 });
    const two = await edit(doc.id, { note: "A change.", replace: { find: "| 3 |", with: "| 4 |" } });
    expect(two.status).toBe(400);
    const twoBody = (await two.json()) as { error: { message: string; details: Record<string, unknown> } };
    expect(twoBody.error.message).toBe("The text of find matches 2 places in the document. It must match exactly 1 place.");
    expect(twoBody.error.details).toMatchObject({ field: "replace.find", matches: 2 });
    expect(await revisionCount(doc.id)).toBe(1);
  });

  it("takes exactly 1 of replace and append, and needs a note", async () => {
    const doc = await aDocument();
    const replace = { find: "| Home | 3 |", with: "| Home | 4 |" };
    for (const body of [{ note: "Both.", replace, append: "x" }, { note: "Neither." }, { note: "Both unset.", replace: null, append: null }, { replace }, { note: "  ", replace }, { note: "Empty find.", replace: { find: "", with: "x" } }, { note: "Empty text.", append: "" }]) {
      expect((await edit(doc.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await edit(doc.id, { note: "Null is unset.", replace, append: null })).status).toBe(200);
    expect(await revisionCount(doc.id)).toBe(2);
  });

  it("refuses a body over the limit of a document", async () => {
    const doc = await aDocument("x".repeat(499_990));
    const res = await edit(doc.id, { note: "More.", append: "y".repeat(20) });
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("The document is too long after this change. Keep it under 500,000 characters.");
    expect(await revisionCount(doc.id)).toBe(1);
  });

  it("builds each new body from the body that is current under the lock, so no change at the same time is lost", async () => {
    const doc = await aDocument();
    const lines = Array.from({ length: 6 }, (_, i) => `| Page ${i} | 1 |`);
    const results = await Promise.all(lines.map((line) => edit(doc.id, { note: "A new page.", append: line })));
    expect(results.map((res) => res.status)).toEqual(Array(6).fill(200));
    const { body, revisionNumber } = await current(doc.id);
    expect(revisionNumber).toBe(7);
    for (const line of lines) expect(body).toContain(line);
  });

  it("needs a run, and does not find a document of another organization", async () => {
    const doc = await aDocument();
    expect((await edit(doc.id, { note: "A line.", append: "x" }, asAgent(writer.apiKey.token))).status).toBe(401);
    expect((await edit(UNKNOWN_ID, { note: "A line.", append: "x" })).status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const theirTask = await createTask(ctx, other.id, { title: "Theirs" });
    const theirs = await ctx.services.documents.create(other.id, { ownerKind: "task", ownerId: theirTask.id, key: "notes", title: "Notes", body: "Theirs." }, operator());
    expect((await edit(theirs.id, { note: "A line.", append: "x" })).status).toBe(404);
    expect(await revisionCount(theirs.id)).toBe(1);
  });
});

describe("edit_document has the trust rules of upsert_document", () => {
  it("stamps the document as hidden when an agent under review changes it, as upsert_document does", async () => {
    const byEdit = await aDocument();
    await lowTrust(writer.id, [task.id]);
    expect((await edit(byEdit.id, { note: "A line.", append: "x" })).status).toBe(200);
    expect((await upsert({ baseRevisionId: null, key: "notes", title: "Notes", body: "y" })).status).toBe(200);
    const byUpsert = (await ctx.services.documents.list(companyId, "task", task.id)).find((doc) => doc.key === "notes")!;
    const stamp = { state: "quarantined", sourceAgentId: writer.id, sourceRunId: auth["x-flywheel-run-id"] };
    expect(await stampOf(byEdit.id)).toMatchObject(stamp);
    expect(await stampOf(byUpsert.id)).toMatchObject(stamp);
  });

  it("writes no stamp for an agent that is not under review, as upsert_document does", async () => {
    const doc = await aDocument();
    expect((await edit(doc.id, { note: "A line.", append: "x" })).status).toBe(200);
    expect(await stampOf(doc.id)).toBeNull();
  });

  it("refuses a document of a task outside the boundary of an agent under review, as upsert_document does", async () => {
    const elsewhere = await createTask(ctx, companyId, { title: "Elsewhere" });
    const doc = await aDocument(BODY, elsewhere.id);
    await lowTrust(writer.id, [task.id]);
    const byEdit = await edit(doc.id, { note: "A line.", append: "x" });
    const byUpsert = await upsert({ ownerKind: "task", ownerId: elsewhere.id, key: "link-map", title: "Link map", body: "y" });
    expect(byEdit.status).toBe(403);
    expect(byUpsert.status).toBe(403);
    expect(((await byEdit.json()) as { error: { code: string } }).error.code).toBe("outside_boundary");
    expect(((await byUpsert.json()) as { error: { code: string } }).error.code).toBe("outside_boundary");
    expect(await revisionCount(doc.id)).toBe(1);
  });

  it("refuses a document of the organization for an agent under review, as upsert_document does", async () => {
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "direction", title: "Direction", body: "North." }, operator());
    await lowTrust(writer.id, [task.id]);
    expect((await edit(doc.id, { note: "A line.", append: "x" })).status).toBe(403);
    expect((await upsert({ ownerKind: "company", key: "direction", title: "Direction", body: "South." })).status).toBe(403);
    expect(await revisionCount(doc.id)).toBe(1);
  });

  /**
   * A whole write replaces the hidden text. A change of 1 part keeps it. The stamp of an editor under review would
   * then show the text to the editor, and the count of a find would show which words the text holds.
   */
  it("refuses a document whose body the agent may not read", async () => {
    const intern = (await hireAgent(ctx, companyId, { name: "Intern", title: "Intern" })) as Hired;
    const doc = await aDocument();
    const hidden: SourceTrust = { state: "quarantined", sourceAgentId: intern.id, sourceRunId: null, promotedBy: null, promotedAt: null };
    await ctx.db.update(documents).set({ sourceTrust: hidden }).where(eq(documents.id, doc.id));
    for (const change of [{ append: "x" }, { replace: { find: "| Home | 3 |", with: "x" } }, { replace: { find: "not in the text", with: "x" } }]) {
      const res = await edit(doc.id, { note: "A line.", ...change });
      expect(res.status).toBe(403);
      expect(await messageOf(res)).toBe("This document is hidden from you until the boss publishes it. You cannot change 1 part of a text that you cannot read.");
    }
    expect(await revisionCount(doc.id)).toBe(1);
    expect(await stampOf(doc.id)).toMatchObject({ state: "quarantined", sourceAgentId: intern.id });
    // The author can read its hidden text. Editing also needs the destination grant.
    const internTask = await createTask(ctx, companyId, { title: "Intern work", assignee: { kind: "agent", id: intern.id } });
    await lowTrust(intern.id, [task.id, internTask.id]);
    const internAuth = boundAgent(intern.apiKey.token, (await startRun(ctx, companyId, intern.id, internTask.id)).id);
    expect((await edit(doc.id, { note: "A line.", append: "x" }, internAuth)).status).toBe(200);
  });
});

describe("edit_document and the documents that have their own rules", () => {
  /** A function from an entry, with a key and a run for its team lead. */
  async function theLeadOfAFunction() {
    const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {}, harness: { kind: "fake", model: null } }, operator());
    const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.companyId, companyId));
    const lead = team!.leadAgentId!;
    const generated = generateAgentKey();
    await ctx.db.insert(agentApiKeys).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f61", companyId, agentId: lead, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
    const leadTask = await createTask(ctx, companyId, { title: "Plan the week", assignee: { kind: "agent", id: lead } });
    const plan = await seedPlan(ctx, companyId, made.pipelineId!);
    return { plan, leadAuth: boundAgent(generated.token, (await startRun(ctx, companyId, lead, leadTask.id)).id) };
  }

  it("refuses the plan, also from the team lead, because write_plan writes it", async () => {
    const { plan, leadAuth } = await theLeadOfAFunction();
    for (const headers of [leadAuth, auth]) {
      const res = await edit(plan.id, { note: "Two posts a day.", append: "Post twice a day." }, headers);
      expect(res.status).toBe(400);
      expect(await messageOf(res)).toBe("edit_document does not change the plan. The team lead writes the plan with write_plan.");
    }
    expect(await revisionCount(plan.id)).toBe(1);
  });

  it("refuses the deliverable of a work product, as upsert_document does", async () => {
    const doc = await aDocument();
    await ctx.db.update(documents).set({ ownerKind: "work_product" }).where(eq(documents.id, doc.id));
    const res = await edit(doc.id, { note: "A line.", append: "x" });
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toContain("write_deliverable");
    expect(await revisionCount(doc.id)).toBe(1);
  });
});

describe("a document with a cap", () => {
  const PURPOSE = "What the first study found, with links and numbers.";
  const capped = async (body: string, maxChars = 1000, purpose: string | null = PURPOSE) => {
    const doc = await aDocument(body);
    await ctx.db.update(documents).set({ maxChars, purpose }).where(eq(documents.id, doc.id));
    return doc;
  };
  const OVER = "This document holds at most 1,000 characters. It is for: What the first study found, with links and numbers. Put how a stage is done in the skill of that stage.";

  it("refuses an edit_document or an upsert_document that takes the body past the cap, says what the document is for, and writes nothing", async () => {
    const doc = await capped("x".repeat(990));
    const byEdit = await edit(doc.id, { note: "More.", append: "y".repeat(20) });
    expect(byEdit.status).toBe(400);
    expect(await messageOf(byEdit)).toBe(OVER);
    const byUpsert = await upsert({ baseRevisionId: doc.currentRevision.id, ownerKind: "task", ownerId: task.id, key: "link-map", title: "Link map", body: "z".repeat(1001) });
    expect(byUpsert.status).toBe(400);
    expect(await messageOf(byUpsert)).toBe(OVER);
    expect(await revisionCount(doc.id)).toBe(1);
  });

  it("leaves out what the document is for when it has no purpose", async () => {
    const doc = await capped("x".repeat(990), 1000, null);
    const res = await edit(doc.id, { note: "More.", append: "y".repeat(20) });
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("This document holds at most 1,000 characters. Put how a stage is done in the skill of that stage.");
  });

  it("takes a change that shortens a document already over its cap", async () => {
    const doc = await capped("x".repeat(3000));
    const res = await edit(doc.id, { note: "Shorter.", replace: { find: "x".repeat(3000), with: "x".repeat(2000) } });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await current(doc.id)).body).toHaveLength(2000);
  });

  it("takes a write past 1,000 characters on a document that has no cap", async () => {
    const doc = await aDocument("x".repeat(990));
    expect((await edit(doc.id, { note: "More.", append: "y".repeat(5000) })).status).toBe(200);
  });

  it("refuses an agent's restore of a version longer than the cap and longer than the current text, and takes the boss's", async () => {
    const doc = await capped("x".repeat(3000));
    expect((await edit(doc.id, { note: "Shorter.", replace: { find: "x".repeat(3000), with: "x".repeat(500) } })).status).toBe(200);
    await expect(ctx.services.documents.restore(companyId, doc.id, 1, { kind: "agent", id: writer.id, runId: auth["x-flywheel-run-id"] })).rejects.toThrow(OVER);
    expect(await revisionCount(doc.id)).toBe(2);
    await ctx.services.documents.restore(companyId, doc.id, 1, operator());
    expect((await current(doc.id)).body).toHaveLength(3000);
  });

  it("takes the boss's own edit past the cap", async () => {
    const doc = await capped("x".repeat(990));
    const res = await ctx.request("PUT", `/api/v1/companies/${companyId}/documents/${doc.id}`, { body: "y".repeat(5000) });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await current(doc.id)).body).toHaveLength(5000);
  });

  it("ends what the document is for with one period, on one line", async () => {
    const doc = await capped("x".repeat(990), 1000, "What the study\nfound");
    const res = await edit(doc.id, { note: "More.", append: "y".repeat(20) });
    expect(await messageOf(res)).toBe("This document holds at most 1,000 characters. It is for: What the study found. Put how a stage is done in the skill of that stage.");
    const asked = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: task.id, key: "asked", title: "Asked", body: "x".repeat(990) }, operator());
    await ctx.db.update(documents).set({ maxChars: 1000, purpose: "Why it worked?" }).where(eq(documents.id, asked.id));
    expect(await messageOf(await edit(asked.id, { note: "More.", append: "y".repeat(20) }))).toBe("This document holds at most 1,000 characters. It is for: Why it worked? Put how a stage is done in the skill of that stage.");
  });
});

it("revokes a canceled correction run even when the destination belongs to another task", async () => {
  const target = await createTask(ctx, companyId, { title: "Original draft" });
  const doc = await aDocument(BODY, target.id);
  const actor = { kind: "agent" as const, id: writer.id, runId: auth["x-flywheel-run-id"]! };
  await ctx.services.tasks.patch(companyId, task.id, { status: "cancelled" }, operator());
  expect((await upsert({ ownerKind: "task", ownerId: target.id, key: doc.key, title: doc.title, body: "stale" })).status).toBe(403);
  expect((await edit(doc.id, { note: "stale", append: "more" })).status).toBe(403);
  // A request that authenticated before the cancellation still reaches the writer.
  await expect(ctx.services.documents.revise(companyId, doc.id, { body: "late" }, actor)).rejects.toThrow(/active|cancel/i);
  expect(await revisionCount(doc.id)).toBe(1);
});

it("rejects a stale full replacement while allowing a change based on the new revision", async () => {
  const doc = await aDocument();
  const update = { key: doc.key, title: doc.title, body: "Rewritten" };
  expect((await edit(doc.id, { note: "Added row", append: "New row" })).status).toBe(200);
  const latest = await current(doc.id);
  for (const baseRevisionId of [doc.currentRevision.id, null]) {
    expect((await upsert({ ...update, baseRevisionId })).status).toBe(409);
    expect((await current(doc.id)).id).toBe(latest.id);
  }
  expect((await upsert({ ...update, baseRevisionId: latest.id })).status).toBe(200);
  expect((await current(doc.id)).body).toBe(update.body);
});

it("requires the writer's explicit base for both create and replace", async () => {
  const input = { key: "count", title: "Count", body: "17" };
  expect((await upsert(input)).status).toBe(428);
  const created = await upsert({ ...input, baseRevisionId: null });
  expect(created.status).toBe(200);
  const doc = await created.json();
  const missing = await upsert({ ...input, body: "18" });
  expect(missing.status).toBe(428);
  expect((await missing.json()).error.details.currentRevisionId).toBe(doc.currentRevision.id);
  expect(await revisionCount(doc.id)).toBe(1);
});

it("requires a grant to the destination task even with an active origin", async () => {
  const target = await createTask(ctx, companyId, { title: "Inventory count" });
  const doc = await aDocument("17", target.id);
  expect((await edit(doc.id, { append: "18", note: "Correction" })).status).toBe(403);
  expect(await revisionCount(doc.id)).toBe(1);
  await ctx.services.tasks.patch(companyId, target.id, { assignee: { kind: "agent", id: writer.id } }, operator());
  expect((await edit(doc.id, { append: "18", note: "Correction" })).status).toBe(200);
});
