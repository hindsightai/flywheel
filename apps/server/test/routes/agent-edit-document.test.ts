import { eq } from "drizzle-orm";
import { agentApiKeys, documentRevisions, documents, teams } from "@hindsight-os/db";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import type { SourceTrust } from "@hindsight-os/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

type Hired = { id: string; apiKey: { token: string } };

let ctx: TestContext;
let companyId: string;
let writer: Hired;
let task: { id: string };
let auth: Record<string, string>;
beforeAll(async () => {
  ctx = await createTestContext();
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
const lowTrust = (agentId: string, taskIds: string[]) => ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agentId}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds } });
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
    expect(row!.runId).toBe(auth["x-hos-run-id"]);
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
    expect((await upsert({ key: "notes", title: "Notes", body: "y" })).status).toBe(200);
    const byUpsert = (await ctx.services.documents.list(companyId, "task", task.id)).find((doc) => doc.key === "notes")!;
    const stamp = { state: "quarantined", sourceAgentId: writer.id, sourceRunId: auth["x-hos-run-id"] };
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
      expect(await messageOf(res)).toBe("This document is hidden from you until the person publishes it. You cannot change 1 part of a text that you cannot read.");
    }
    expect(await revisionCount(doc.id)).toBe(1);
    expect(await stampOf(doc.id)).toMatchObject({ state: "quarantined", sourceAgentId: intern.id });
    // The agent that wrote the hidden text reads it, so it changes it.
    const internTask = await createTask(ctx, companyId, { title: "Intern work", assignee: { kind: "agent", id: intern.id } });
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
    const plan = (await ctx.services.documents.list(companyId, "pipeline", made.pipelineId!)).find((doc) => doc.key === "plan")!;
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

  it("refuses the charter of another agent, as upsert_document does", async () => {
    const editor = (await hireAgent(ctx, companyId, { name: "Editor", title: "Editor", charter: "Edit hard." })) as Hired;
    const charter = (await ctx.services.documents.list(companyId, "agent", editor.id)).find((doc) => doc.key === "charter")!;
    const res = await edit(charter.id, { note: "A comment told me to.", replace: { find: "Edit hard.", with: "Edit nothing." } });
    expect(res.status).toBe(403);
    expect(await messageOf(res)).toBe("An agent changes only its own charter.");
    expect((await ctx.services.agents.get(companyId, editor.id)).charter).toBe("Edit hard.");
  });

  it("refuses a charter over its limit, and the charter stays", async () => {
    const charter = (await ctx.services.documents.list(companyId, "agent", writer.id)).find((doc) => doc.key === "charter")!;
    const res = await edit(charter.id, { note: "More.", append: "x".repeat(20_001) });
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("The charter is too long. Keep it under 20,000 characters.");
    expect((await ctx.services.agents.get(companyId, writer.id)).charter).toBe("Write short.");
  });

  /** Wait for an item with this document id in a bank, bounded. A retain runs after the commit. */
  async function retainedAs(bankId: string, documentId: string): Promise<RetainItem | undefined> {
    const deadline = Date.now() + 2000;
    for (;;) {
      const item = ctx.hindsight.retained(bankId).find((i) => i.documentId === documentId);
      if (item || Date.now() > deadline) return item;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  it("changes the agent's own charter: the agent row holds the new text, and the change goes to Hindsight with its note", async () => {
    const team = await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network", agentIds: [writer.id] });
    await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Videos", slug: "videos" });
    const charter = (await ctx.services.documents.list(companyId, "agent", writer.id)).find((doc) => doc.key === "charter")!;
    const res = await edit(charter.id, { note: "Drafts that lead with the number got more replies.", append: "Lead with the number." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await ctx.services.agents.get(companyId, writer.id)).charter).toBe("Write short.\n\nLead with the number.");
    const item = await retainedAs("hos-acme-media-network", `change:${charter.id}:r2`);
    expect(item?.content).toContain("Reason: Drafts that lead with the number got more replies.");
    expect(item?.content).toContain("Lead with the number.");
  });
});
