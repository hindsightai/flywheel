import { writeFile } from "node:fs/promises";
import { businessFunctions, documentRevisions, documents, newId, workProductLookbacks } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { setUpArticleStages } from "../support/article-stages";
import { boundAgent, startRun } from "../support/fixtures";
import { dispatchPendingLookbacks } from "../../src/services/work-product-lookbacks";
import cases from "../../eval/feedback-decisions/cases.json";

const t = setUpArticleStages();
it("captures multiple changes through the assigned lead API and exports the saved documents for the optional replay", async () => {
  await t.ctx.db
    .update(businessFunctions)
    .set({ leadAgentId: t.writer.id, lookbacksEnabled: true })
    .where(eq(businessFunctions.id, t.functionId));
  const stages = await t.articleStages();
  const { openedTask, workProduct } = await t.anArticle();
  const taskId = openedTask!.id;
  const run = await startRun(t.ctx, t.companyId, t.writer.id, taskId);
  const headers = boundAgent((t.writer as { id: string; apiKey: { token: string } }).apiKey.token, run.id);
  const base = "/api/v1/agents/me/feedback-decisions";
  const ids: Record<string, string> = {};
  for (const sample of cases) {
    await t.ctx.services.tasks.addComment(t.companyId, taskId, { body: sample.quote }, t.by());
    await t.ctx.services.feedbackRouter.idle();
    const comment = (await t.commentsOf(taskId)).find((c) => c.body === sample.quote)!;
    const id = newId(),
      docId = newId();
    await t.ctx.db.insert(documents).values({
      companyId: t.companyId,
      id: docId,
      ownerKind: "task",
      ownerId: taskId,
      key: "standard-" + docId,
      title: "Review standards",
    });
    await t.ctx.db.insert(documentRevisions).values({
      id,
      companyId: t.companyId,
      documentId: docId,
      revisionNumber: 1,
      body: sample.changes.map((c) => c.text).join("\n"),
      taskId,
      authorKind: "agent",
      authorId: t.writer.id,
    });
    const input = {
      sourceId: "comment:" + comment.id,
      expectedRevision: 0,
      changes: sample.changes.map((c) => ({
        entryId: newId(),
        scope: "ongoing",
        stageIds: [stages.get("draft")!],
        decidedBy: c.actor,
        decisionQuote: c.actor === "boss" ? sample.quote : c.text,
        change: c.text,
        reason: c.reason,
        effect: { kind: "revision", id },
      })),
    };
    const response = await t.ctx.request("POST", base, input, headers);
    expect(response.status).toBe(200);
    const r = await response.json();
    ids["feedback_decision:" + r.decisionId] = sample.task;
    expect((await (await t.ctx.request("GET", base + "/" + r.decisionId + "/1", undefined, headers)).json()).entries).toHaveLength(
      sample.changes.length,
    );
  }
  expect(await t.ctx.services.feedbackDecisions.deliverPending()).toBe(3);
  const retained = [...t.ctx.hindsight.documents.values()].flatMap((g) => [...g.values()]);
  expect(retained).toHaveLength(3);
  if (process.env.FEEDBACK_REPLAY_EXPORT) await writeFile(process.env.FEEDBACK_REPLAY_EXPORT, JSON.stringify({ ids, retained }, null, 2));
  await t.ctx.db.transaction((tx) =>
    t.ctx.services.stageMoves.stopWithin(tx, {
      companyId: t.companyId,
      workProductId: workProduct.id,
      reason: "The Boss stopped this article",
      by: t.by(),
      taskId: null,
    }),
  );
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.editor.id }).where(eq(businessFunctions.id, t.functionId));
  await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  const [lookback] = await t.ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, workProduct.id));
  const laterRun = await startRun(t.ctx, t.companyId, t.editor.id, lookback!.leadTaskId!);
  const laterHeaders = boundAgent((t.editor as { apiKey?: { token: string } }).apiKey!.token, laterRun.id);
  const doc = retained[0]!;
  const reflect = vi
    .spyOn(t.ctx.hindsight, "reflect")
    .mockResolvedValue({ text: "Open the original decision.", sources: [{ documentId: doc.documentId, text: "" }] });
  try {
    const response = await t.ctx.request(
      "POST",
      base + "/reflect",
      { question: "Why did we change the review?", stageIds: [] },
      laterHeaders,
    );
    expect(response.status).toBe(200);
    const { references } = await response.json();
    expect(references).toHaveLength(1);
    const ref = references[0];
    const original = await t.ctx.request(
      "GET",
      base + "/" + ref.decisionId + "/" + ref.revision + "?entryId=" + ref.entries[0].entryId,
      undefined,
      laterHeaders,
    );
    expect(original.status).toBe(200);
    expect((await original.json()).reference).toBe(ref.entries[0].evidence);
  } finally {
    reflect.mockRestore();
  }
});

it("pages the assigned revision's edits and rechecks document visibility when the cursor is reused", async () => {
  const { tasks, taskComments } = await import("@hindsight-os/db");
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
  await t.articleStages();
  const { openedTask } = await t.anArticle();
  const taskId = openedTask!.id;
  const run = await startRun(t.ctx, t.companyId, t.writer.id, taskId);
  const headers = boundAgent((t.writer as { id: string; apiKey: { token: string } }).apiKey.token, run.id);
  const base = "/api/v1/agents/me/feedback-decisions";
  const noteId = newId();
  const sourceId = "comment:" + noteId;
  const quote = "Revise the review checklist.";
  await t.ctx.db.insert(taskComments).values({
    id: noteId,
    companyId: t.companyId,
    taskId,
    authorKind: "user",
    authorId: t.ctx.operator.id,
    body: quote,
  });
  const docId = newId(),
    revisionId = newId();
  await t.ctx.db.insert(documents).values({
    id: docId,
    companyId: t.companyId,
    ownerKind: "task",
    ownerId: taskId,
    key: "checklist",
    title: "Review checklist",
  });
  const baseline: string[] = [],
    changed: string[] = [];
  for (let i = 0; i < 12; i++) {
    const heading = "Section " + i;
    baseline.push(heading, "Retire check " + i);
    changed.push(heading);
    if (i > 0) changed.push("Apply check " + i + " " + "x".repeat(650));
  }
  const row = { documentId: docId, companyId: t.companyId, authorKind: "agent" as const, authorId: t.writer.id, taskId };
  await t.ctx.db.insert(documentRevisions).values([
    { ...row, id: newId(), revisionNumber: 1, body: baseline.join("\n") },
    { ...row, id: revisionId, revisionNumber: 2, body: changed.join("\n"), summary: "Update the recurring checklist" },
  ]);
  const selected = (effectId: string, cursor?: string) => {
    const query = new URLSearchParams({ sourceId, effectKind: "revision", effectId });
    if (cursor) query.set("cursor", cursor);
    return t.ctx.request("GET", base + "?" + query, undefined, headers);
  };
  const first = await selected(revisionId);
  expect(first.status).toBe(200);
  const page = await first.json();
  expect(page.citations).toHaveLength(10);
  expect(typeof page.nextCursor).toBe("string");
  const again = await (await selected(revisionId)).json();
  expect(again.citations).toEqual(page.citations);
  const rest = await (await selected(revisionId, page.nextCursor)).json();
  expect(rest.nextCursor).toBeNull();
  const edits = [...page.citations, ...rest.citations];
  expect(new Set(edits.map((c) => c.id)).size).toBe(12);
  for (const c of edits) {
    expect(c.before?.length ?? 0).toBeLessThanOrEqual(500);
    expect(c.after?.length ?? 0).toBeLessThanOrEqual(500);
    expect(c.before ?? "").not.toContain("Section");
    expect(c.after ?? "").not.toContain("Section");
  }
  const removal = edits.find((c) => c.operation === "remove");
  expect(removal).toMatchObject({ before: expect.stringContaining("Retire check 0"), after: null });
  const change = {
    entryId: newId(),
    change: "I dropped the first check because it duplicated the review.",
    reason: "Keep the checklist focused.",
    operation: "remove",
    scope: "ongoing",
    stageIds: [],
    decidedBy: "lead",
    decisionQuote: "I chose to drop the duplicate.",
    effect: { kind: "revision", id: revisionId, citationId: removal.id },
  };
  const response = await t.ctx.request("POST", base, { sourceId, expectedRevision: 0, changes: [change] }, headers);
  expect(response.status).toBe(200);
  const receipt = await response.json();
  const saved = await (await t.ctx.request("GET", base + "/" + receipt.decisionId + "/1", undefined, headers)).json();
  expect(saved.entries[0]).toMatchObject({ change: change.change, verifiedCitation: removal });

  const laterNote = newId();
  await t.ctx.db.insert(taskComments).values({
    id: laterNote,
    companyId: t.companyId,
    taskId,
    authorKind: "user",
    authorId: t.ctx.operator.id,
    body: "Please revisit the checklist again.",
    createdAt: new Date(Date.now() + 60_000),
  });
  const laterQuery = new URLSearchParams({ sourceId: "comment:" + laterNote, effectKind: "revision", effectId: revisionId });
  const predatesNote = await t.ctx.request("GET", base + "?" + laterQuery, undefined, headers);
  expect(predatesNote.status).toBeGreaterThanOrEqual(400);
  expect(await predatesNote.text()).not.toContain("Retire check");
  const privateOwner = (await t.anArticle("Private review")).openedTask!.id;
  await t.ctx.db.update(tasks).set({ conversationUserId: t.ctx.operator.id }).where(eq(tasks.id, privateOwner));
  await t.ctx.db.update(documents).set({ ownerId: privateOwner }).where(eq(documents.id, docId));
  const denied = await selected(revisionId, page.nextCursor);
  const unknown = await selected(newId(), page.nextCursor);
  expect(denied.status).toBeGreaterThanOrEqual(400);
  expect(denied.status).toBe(unknown.status);
  expect((await denied.json()).error.message).toEqual((await unknown.json()).error.message);
  const initial = await (await t.ctx.request("GET", base, undefined, headers)).json();
  expect(initial.documentRevisions.map((r: { id: string }) => r.id)).not.toContain(revisionId);
});
