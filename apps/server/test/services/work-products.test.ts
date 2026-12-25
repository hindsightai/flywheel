import { requestedInteraction, seedApproval } from "../support/decisions";
import { startRun } from "../support/fixtures";
import { eq } from "drizzle-orm";
import { assets, artifacts, deliverableTypes, pipelineStages, tasks, workProducts, newId, requestReviewObligations, taskInteractions } from "@hindsightai/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsightai/shared";
import { createRequestThreadReads, createRequestThreadWithin } from "../../src/repos/request-threads";
import type { TestContext } from "../support/harness";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
let ctx: TestContext, companyId: string, functionId: string, articleTypeId: string;
beforeEach(() => ({ ctx, companyId, functionId, articleTypeId } = t));
const { by, articleStages } = t;

describe("a new work product", () => {
  it("refuses fields the type does not declare", async () => {
    await articleStages();
    await expect(
      ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: articleTypeId, title: "X", fields: { term: "x", colour: "red" }, source: "person", by: by(), task: null, scheduled: null })),
    ).rejects.toThrow("colour is not a field of this type");
  });
});

describe("a type of a team installed while a type could wait for a document", () => {
  it("makes a work product although the stored document is not written", async () => {
    await ctx.db.update(deliverableTypes).set({ needsDocument: "content-strategy" }).where(eq(deliverableTypes.key, "article"));
    const made = await ctx.services.workProducts.create(companyId, { functionId, typeId: articleTypeId, title: "First", fields: { term: "a" } }, { kind: "user", id: ctx.operator.id });
    expect(made.title).toBe("First");
  });
});

/** Part 3, Task 3.6: only a function whose entry has a pilot step holds its work to the pilot. */
describe("a function whose entry has no pilot step", () => {
  it("takes work products from an agent as before", async () => {
    await articleStages();
    const make = (term: string) => ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: articleTypeId, title: `About ${term}`, fields: { term }, source: "agent", by: by(), task: { title: `Write about ${term}`, description: "Write the article." }, scheduled: null }));
    await make("a");
    await make("b");
    const { items } = await ctx.services.workProducts.list(companyId, { functionId, limit: 50 } as never);
    expect(items).toHaveLength(2);
  });
});

describe("a version-bound inbox review", () => {
  async function reviewFixture() {
    const stages = await articleStages();
    const { workProduct: work } = await t.anArticle("Article preview");
    const [task] = await t.tasksOf(work.id);
    if (!task) throw new Error("Article task was not opened");
    const agent = { kind: "agent" as const, id: t.writer.id, runId: (await startRun(ctx, companyId, t.writer.id, task.id)).id };
    let current = { actor: agent, taskId: task.id };
    const editOn = async (taskId: string) => {
      current = { actor: { kind: "agent", id: t.editor.id, runId: (await startRun(ctx, companyId, t.editor.id, taskId)).id }, taskId };
    };
    const auth = { companyId, userId: ctx.operator.id, role: "owner" as const };
    let baseRevisionId: string | null = null;
    const write = async (body: string, mediaArtifactId?: string) => {
      const result = await ctx.db.transaction((tx) => ctx.services.documents.upsertWithin(tx, companyId, {
        ownerKind: "work_product", ownerId: work.id, key: WORK_PRODUCT_DELIVERABLE_KEY,
        title: work.title, body, summary: "Updated the article",
      }, current.actor, { taskId: current.taskId, baseRevisionId, ...(mediaArtifactId && { mediaArtifactId }) }));
      baseRevisionId = result.row.currentRevisionId;
      return result;
    };
    // Historical snapshot approvals predate product checkpoints. Seed exactly the unpinned payload the owner received.
    const legacyApproval = (snapshot: string) => ctx.db.transaction(async tx => {
      const id = newId();
      const subject = { kind: "document", documentId: null, title: work.title, body: snapshot, previousBody: null };
      await tx.insert(taskInteractions).values({ id, companyId, taskId: task.id, requestedByAgentId: agent.id,
        kind: "approve", status: "pending", title: "Review", payload: { title: "Review", subject } });
      const thread = await createRequestThreadWithin(tx, {
        companyId, sourceTaskId: task.id, ownerAgentId: agent.id, recipientUserId: null, teamId: null, subject: "Review",
        readCapability: "company:read", source: { kind: "interaction", id },
        message: { sender: { kind: "agent", id: agent.id, role: "Writer", team: "Articles" }, body: "Please review this version.", deliveryKey: newId() },
        attempt: { actions: [{ key: "approve", label: "Approve", capability: "decisions:answer" }] },
      });
      return { id, requestThreadId: thread.id };
    });
    const ask = (path: string | null, threadId?: string, decisionKey?: string, expectedAttemptId?: string) => ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, null, {
      title: "Review the article", ...(decisionKey ? { decisionKey } : {}),
    }, { command: { kind: "review", summary: "Review the article", scope: { kind: "product_checkpoint", workProductId: work.id, stageId: work.stageId! } },
      draft: { revisionId: baseRevisionId!, expectedAttemptId, deliveryKey: newId(), subject: "Article review", body: "Please review this draft.", threadId, ...(path ? { previewUrl: `https://site.example.test/${path}/posts/article?draft=1` } : {}) } }).then(requestedInteraction);
    const reads = createRequestThreadReads(ctx.db);
    return { stages, work, task, auth, write, ask, reads, legacyApproval, editOn };
  }

  it.each(["request_revision", "approve"])("submits %s against the original work product when the approval contains only its text", async outcome => {
    const { work, write, legacyApproval } = await reviewFixture();
    const original = await write("Check the assumptions.");
    const first = await legacyApproval("Check the assumptions.");
    const path = `/api/v1/companies/${companyId}/interactions/${first.id}/document-review`;
    const { target } = await (await ctx.request("GET", path)).json();
    expect(target).toMatchObject({ documentId: original.row.id, revisionId: original.row.currentRevisionId });
    const result = await ctx.request("POST", path, { submissionId: newId(), revisionId: target.revisionId, attemptId: target.attemptId,
      outcome, body: "Check both assumptions.", comments: [{ source: "draft", quote: "both", start: 6, end: 10, prefix: "Check ", suffix: " assumptions.", body: "Give evidence for each." }] });
    expect(result.status, await result.clone().text()).toBe(200);
    expect((await ctx.services.workProducts.get(companyId, work.id)).deliverable?.body).toBe("Check both assumptions.");
    expect(await ctx.services.annotations.list(companyId, original.row.id)).toMatchObject([{ quote: "both" }]);
  });

  it("keeps an unlinked snapshot read-only if a matching revision first appears after the request", async () => {
    const { write, legacyApproval } = await reviewFixture();
    await write("Earlier text.");
    const first = await legacyApproval("Different text.");
    const path = `/api/v1/companies/${companyId}/interactions/${first.id}/document-review`;
    expect(await (await ctx.request("GET", path)).json()).toEqual({ target: null });
    await write("Different text.");
    expect(await (await ctx.request("GET", path)).json()).toEqual({ target: null });
  });

  it("approves the exact reviewer text, keeps the original message, and pins the decision receipt to the edited revision", async () => {
    const { work, auth, write, ask, reads } = await reviewFixture();
    const original = await write("# Offer");
    const first = await ask("optional-preview");
    const path = `/api/v1/companies/${companyId}/interactions/${first.id}/document-review`;
    const { target } = await (await ctx.request("GET", path)).json() as { target: { revisionId: string; attemptId: string } };
    expect(target.revisionId).toBe(original.row.currentRevisionId);
    expect((await ctx.services.workProducts.get(companyId, work.id, auth)).pendingDocumentReview).toMatchObject({
      threadId: first.requestThreadId, attemptId: target.attemptId, revisionId: target.revisionId, revisionNumber: 1,
    });
    const res = await ctx.request("POST", path, { revisionId: target.revisionId, attemptId: target.attemptId, submissionId: newId(),
      outcome: "approve", body: "# Conditional offer", comments: [{ body: "Keep this heading", source: "draft", quote: "Conditional", start: 2, end: 13, prefix: "# ", suffix: " offer" }] });
    expect(res.status, await res.clone().text()).toBe(200);
    const product = await ctx.services.workProducts.get(companyId, work.id);
    expect(product.deliverable?.body).toBe("# Conditional offer");
    const edited = product.deliverable!.revisions[0]!.id;
    expect(product.deliveryDecision).toBeNull();
    expect((await reads.detail(auth, first.requestThreadId!))!.messages).toMatchObject([
      { review: { markdown: "# Offer", revisionId: target.revisionId } },
      { receipt: { revisionId: edited }, body: expect.stringContaining("revision 2"),
        document: { revisionId: edited, revisionNumber: 2, body: "# Conditional offer", previousBody: "# Offer" } },
    ]);
  });

  it("rolls back a reviewer edit when the approved action cannot advance the work", async () => {
    const { work, write, ask, stages } = await reviewFixture();
    const next = await t.aWrittenTask(work.id, stages.get("review")!, t.editor.id);
    const original = await write("Original offer");
    const first = await ask(null);
    await ctx.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, next.id));
    const path = `/api/v1/companies/${companyId}/interactions/${first.id}/document-review`;
    const { target } = await (await ctx.request("GET", path)).json();
    const result = await ctx.request("POST", path, { revisionId: target.revisionId, attemptId: target.attemptId, submissionId: newId(),
      outcome: "approve", body: "Changed offer", comments: [] });
    expect(result.status, await result.clone().text()).toBe(409);
    const product = await ctx.services.workProducts.get(companyId, work.id);
    expect(product.deliverable?.revisions.map(revision => revision.id)).toEqual([original.row.currentRevisionId]);
    expect((await (await ctx.request("GET", path)).json()).target).toMatchObject({ revisionId: target.revisionId, attemptId: target.attemptId });
  });

  it("keeps review of a required final file out of the text approval flow", async () => {
    const { write, ask } = await reviewFixture();
    await ctx.db.update(deliverableTypes).set({ deliverableMedia: "video" }).where(eq(deliverableTypes.id, articleTypeId));
    await write("# Working description");
    const first = await ask(null);
    expect(await (await ctx.request("GET", `/api/v1/companies/${companyId}/interactions/${first.id}/document-review`)).json()).toEqual({ target: null });
  });

  it("preserves an explicitly accepted full document until the owner accepts an exact replacement", async () => {
    const { work, stages, write, ask, reads, auth, editOn } = await reviewFixture();
    const next = await t.aWrittenTask(work.id, stages.get("review")!, t.editor.id);
    await ctx.db.update(pipelineStages).set({ review: { material: "revision", decisionScope: "exact_material",
      authorizationLabel: "Accept the signed wording", ownerView: { primary: "document" } } }).where(eq(pipelineStages.id, work.stageId!));
    const original = "Delivery within seven working days.";
    const revised = "Delivery within three working days.";
    const version = await write(original);
    const first = await ask(null);
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${first.requestThreadId}/act`;
    const accept = async () => ctx.request("POST", path, { action: "approve", deliveryKey: newId(),
      attemptId: (await reads.detail(auth, first.requestThreadId!))?.currentAttemptId });
    expect((await accept()).status).toBe(200);
    await editOn(next.id);
    const receipt = (await reads.detail(auth, first.requestThreadId!))!.messages.at(-1)!;
    expect(receipt.receipt?.baseline?.material).toMatchObject({ kind: "document", revisionId: version.row.currentRevisionId });
    await expect(write(revised)).rejects.toThrow("owner");
    const amended = await ctx.services.interactions.requestFromAgent(companyId, t.editor.id, next.id, null, {
      title: "Shorten the delivery term?", amendment: { baselineId: receipt.id, proposed: "Three days", evidence: "Confirmed by supplier", ifDeclined: "Keep seven days" },
    }, { draft: { threadId: first.requestThreadId, body: "Revised delivery term", subject: "Delivery term", deliveryKey: newId(),
      document: { title: "Revised terms", body: revised } } }).then(requestedInteraction);
    expect(amended.requestThreadId).toBe(first.requestThreadId);
    await expect(write(revised)).rejects.toThrow("owner");
    expect((await accept()).status).toBe(200);
    await expect(write(revised)).resolves.toBeDefined();
    await expect(write(original)).rejects.toThrow("owner");
  });

  it("preserves an approved file across note edits and binds the replacement file to an amendment", async () => {
    const { work, task, stages, write, ask, reads, auth, editOn } = await reviewFixture();
    const next = await t.aWrittenTask(work.id, stages.get("review")!, t.editor.id);
    await ctx.db.update(pipelineStages).set({ review: { material: "revision", decisionScope: "exact_material",
      authorizationLabel: "Approve proof", ownerView: { primary: "asset" } } }).where(eq(pipelineStages.id, work.stageId!));
    const file = async (name: string) => {
      const assetId = newId();
      await ctx.db.insert(assets).values({ id: assetId, companyId, objectKey: assetId, contentType: "application/pdf", byteSize: 100, sha256: "a".repeat(64) });
      const id = newId();
      await ctx.db.insert(artifacts).values({ id, companyId, kind: "file", assetId, taskId: task.id, workProductId: work.id, title: name });
      return { id, assetId };
    };
    const firstFile = await file("Proof");
    const secondFile = await file("Revised proof");
    await write("Production notes", firstFile.id);
    const first = await ask(null);
    const accept = async () => ctx.request("POST", `/api/v1/companies/${companyId}/mailbox/conversations/${first.requestThreadId}/act`,
      { action: "approve", deliveryKey: newId(), attemptId: (await reads.detail(auth, first.requestThreadId!))?.currentAttemptId });
    expect((await accept()).status).toBe(200);
    await editOn(next.id);
    const receipt = (await reads.detail(auth, first.requestThreadId!))!.messages.at(-1)!;
    expect(receipt.receipt?.baseline?.material).toMatchObject({ kind: "asset", assetId: firstFile.assetId, artifactId: firstFile.id });
    await expect(write("More production notes")).resolves.toBeDefined();
    await expect(write("Revised proof", secondFile.id)).rejects.toThrow("owner");
    const amendment = { baselineId: receipt.id, proposed: "Use the corrected proof", evidence: "The old proof clipped a footnote", ifDeclined: "Use the first proof" };
    const offer = (id: string) => ctx.services.interactions.requestFromAgent(companyId, t.editor.id, next.id, null, {
      title: "Approve the corrected proof?", amendment, attachments: [{ artifactId: id, caption: "Proposed proof" }],
    }, { draft: { threadId: first.requestThreadId, subject: "Revised proof", body: "Review the new file", deliveryKey: newId() } }).then(requestedInteraction);
    const pending = await offer(secondFile.id);
    expect((await offer(secondFile.id)).id).toBe(pending.id);
    await expect(offer(firstFile.id)).rejects.toThrow("open amendment");
    expect((await accept()).status).toBe(200);
    await expect(write("Released version", secondFile.id)).resolves.toBeDefined();
    await expect(write("Old proof", firstFile.id)).rejects.toThrow("owner");
  });

  it("replaces a pending selected field when its document revision stays the same", async () => {
    const { work, write, ask, reads, auth } = await reviewFixture();
    await ctx.db.update(pipelineStages).set({ review: { material: "revision", authorizationLabel: "Approve the topic",
      ownerView: { primary: "selection", fields: ["term"], headings: [] } } }).where(eq(pipelineStages.id, work.stageId!));
    await write("The supporting document is unchanged.");
    const first = await ask(null);
    const original = await reads.detail(auth, first.requestThreadId!);
    await ctx.db.update(workProducts).set({ fields: { term: "revised term" } }).where(eq(workProducts.id, work.id));
    const feedback = await ctx.request("POST", `/api/v1/companies/${companyId}/mailbox/conversations/${first.requestThreadId}/reply`, {
      intent: "feedback", body: "Keep the original term.", deliveryKey: newId(), expectedAttemptId: original?.currentAttemptId,
      shownRevisionId: original?.messages[0]?.review?.revisionId,
    });
    expect(feedback.status).toBe(409);
    await expect(ask(null)).rejects.toMatchObject({ status: 409 });
    const replacement = await ask(null, original!.id, undefined, original!.currentAttemptId!);
    expect(replacement.requestThreadId).toBe(first.requestThreadId);
    const current = await reads.detail(auth, first.requestThreadId!);
    expect(current?.currentAttemptId).not.toBe(original?.currentAttemptId);
    expect(current?.messages.at(-1)?.review?.ownerView?.fields).toEqual([{ name: "term", value: "revised term", valueType: "string" }]);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/mailbox/conversations/${first.requestThreadId}/act`, {
      action: "approve", deliveryKey: newId(), attemptId: original?.currentAttemptId,
    })).status).toBe(409);
  });

  it("keeps separate decisions on the same version distinct through retries", async () => {
    const { auth, write, ask, reads } = await reviewFixture();
    await write("# Service proposal");
    const [terms, scope] = await Promise.all([ask("v1", undefined, "payment-terms"), ask("v1", undefined, "scope-of-work")]);
    expect(terms.requestThreadId).toBeTruthy();
    expect(scope.requestThreadId).toBeTruthy();
    expect(terms.requestThreadId).not.toBe(scope.requestThreadId);
    expect((await ask("v1", undefined, "payment-terms")).requestThreadId).toBe(terms.requestThreadId);
    expect((await reads.list(auth)).filter(row => row.needsAction)).toHaveLength(2);
  });

  it("keeps a single pending review when two runs ask for the same deliverable revision", async () => {
    const { auth, write, ask, reads } = await reviewFixture();
    await write("# Current draft");
    const [first, second] = await Promise.all([ask("deploy-a"), ask("deploy-a")]);
    expect(second.id).toBe(first.id);
    expect(second.requestThreadId).toBe(first.requestThreadId);
    expect([first.disposition, second.disposition]).toContain("already_pending");
    expect((await reads.detail(auth, first.requestThreadId!))!.messages).toHaveLength(1);
  });

  it("rejects a stale legacy approval when the same revision was reissued", async () => {
    const { auth, write, ask, reads } = await reviewFixture();

    const draft = await write("# Draft");
    const first = await ask("deploy-a");
    await expect(ask("deploy-b", first.requestThreadId)).rejects.toMatchObject({ status: 409 });
    const second = await ask("deploy-b", first.requestThreadId, undefined, first.requestAttemptId!);
    const thread = (await reads.detail(auth, first.requestThreadId!))!;
    expect(second.id).toBe(first.id);
    expect(thread.messages[0]?.review?.revisionId).toBe(thread.messages[1]?.review?.revisionId);
    const accept = (shownAttemptId: string) => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${first.id}/accept`, {
      shownRevision: draft.row.currentRevisionId, shownAttemptId,
    });
    const stale = thread.messages[0]!.attempt!.id;
    expect(second.payload.requestAttemptId).toBe(thread.currentAttemptId);
    expect((await accept(stale)).status).toBe(409);
    const endpoint = `/api/v1/companies/${companyId}/interactions/${first.id}`;
    expect((await ctx.request("POST", `${endpoint}/accept`, { shownRevision: draft.row.currentRevisionId })).status).toBe(409);
    expect((await ctx.request("POST", `${endpoint}/reject`, { shownAttemptId: stale })).status).toBe(409);
    expect((await ctx.request("POST", `${endpoint}/request-change`, { note: "Still needs work", shownAttemptId: stale })).status).toBe(409);
    expect((await accept(thread.currentAttemptId!)).status).toBe(200);
  });

  it("withdraws a legacy unscoped approval when the source task is closed directly after a reply", async () => {
    const { task, auth, write, ask, reads } = await reviewFixture();
    const draft = await write("# Draft");
    const first = await ctx.db.transaction(async tx => {
      const legacy = await seedApproval(ctx, tx, companyId, task.id, {
        title: "Review the article", revisionId: draft.row.currentRevisionId!, effect: { kind: "complete_task", taskId: task.id },
      }, { kind: "agent", id: t.writer.id });
      return ctx.services.interactions.publishExistingReviewWithin(tx, companyId, t.writer.id, legacy, {
        subject: "Article review", body: "Please review this draft.", deliveryKey: newId(),
      }, {});
    });
    const thread = (await reads.detail(auth, first.requestThreadId!))!;
    await ctx.services.requestThreadMutations.replyToRequest(thread.id, {
      deliveryKey: newId(), expectedAttemptId: thread.currentAttemptId, body: "Is the preview ready?",
    }, auth);
    await ctx.services.tasks.patch(companyId, task!.id, { status: "done" }, by());
    const [review] = await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.threadId, thread.id));
    expect(review?.status).toBe("withdrawn");
    expect((await reads.detail(auth, thread.id))?.currentAttemptId).toBeNull();
    await expect(ask("closed", thread.id)).rejects.toMatchObject({ status: 403 });
    expect(await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.threadId, thread.id))).toEqual([review]);
  });

  it("keeps the exact Markdown and deployment for earlier messages and rejects a stale review", async () => {
    const { work, auth, write, ask, reads } = await reviewFixture();

    const a = await write("# First draft");
    const first = await ask("deploy-a");
    const firstThread = (await reads.detail(auth, first.requestThreadId!))!;
    expect(firstThread.messages[0]).toMatchObject({ review: {
      revisionId: a.row.currentRevisionId, markdown: "# First draft", previewUrl: "https://site.example.test/deploy-a/posts/article?draft=1",
    } });

    const b = await write("# Revised draft");
    await ask("deploy-b", firstThread.id, undefined, firstThread.currentAttemptId!);
    const second = (await reads.detail(auth, firstThread.id))!;
    expect(second.messages.map(({ review }) => review?.revisionId)).toEqual([a.row.currentRevisionId, b.row.currentRevisionId]);
    expect(second.messages[1]?.review).toMatchObject({ markdown: "# Revised draft", previewUrl: "https://site.example.test/deploy-b/posts/article?draft=1" });
    await expect(ctx.services.requestThreadMutations.actOnRequest(firstThread.id, {
      action: "approve", deliveryKey: newId(), attemptId: firstThread.currentAttemptId!,
    }, auth)).rejects.toMatchObject({ status: 409 });
    expect(await ctx.services.requestThreadMutations.actOnRequest(second.id, {
      action: "approve", deliveryKey: newId(), attemptId: second.currentAttemptId!,
    }, auth)).toMatchObject({ status: "accepted" });
    const reviewed = await ctx.services.workProducts.get(companyId, work.id);
    expect(reviewed.deliveryDecision).toBeNull();
    expect(reviewed.deliverable?.revisions[0]?.id).toBe(b.row.currentRevisionId);
  });
});
