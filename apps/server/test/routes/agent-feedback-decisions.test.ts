import { writeFile } from "node:fs/promises";
import { businessFunctions, documentRevisions, documents, newId } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { setUpArticleStages } from "../support/article-stages";
import { boundAgent, startRun } from "../support/fixtures";
import cases from "../../eval/feedback-decisions/cases.json";

const t = setUpArticleStages();
it("captures multiple changes through the assigned lead API and exports the saved documents for the optional replay", async () => {
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
  const stages = await t.articleStages();
  const { openedTask } = await t.anArticle();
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
    await t.ctx.db
      .insert(documents)
      .values({
        companyId: t.companyId,
        id: docId,
        ownerKind: "task",
        ownerId: taskId,
        key: "standard-" + docId,
        title: "Review standards",
      });
    await t.ctx.db
      .insert(documentRevisions)
      .values({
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
});
