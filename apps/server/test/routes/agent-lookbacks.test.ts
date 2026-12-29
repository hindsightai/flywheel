import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAgentMcpServer } from "@hindsightai/agent-mcp";
import { businessFunctions, documentAnnotations, documentAnnotationComments, documentReviewSubmissions, documentRevisions, newId, requestThreadMessages, requestThreadAttempts, requestThreads, skillVersions, skillFiles, skills, taskInteractions, tasks, teams, users, workProductLookbacks } from "@hindsightai/db";
import { and, eq } from "drizzle-orm";
import { dispatchPendingLookbacks } from "../../src/services/work-product-lookbacks";
import { setUpArticleStages } from "../support/article-stages";
import { boundAgent, createTask, startRun } from "../support/fixtures";

const t = setUpArticleStages();

async function review(title: string, observation?: string, existingStages?: Awaited<ReturnType<typeof t.articleStages>>) {
  const [fn] = await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id, lookbacksEnabled: true })
    .where(eq(businessFunctions.id, t.functionId)).returning();
  const stages = existingStages ?? await t.articleStages();
  const { workProduct, openedTask } = await t.anArticle(title);
  if (observation) await t.ctx.services.tasks.addComment(t.companyId, openedTask!.id, { body: observation }, t.by());
  await t.ctx.db.transaction(tx => t.ctx.services.stageMoves.stopWithin(tx, {
    companyId: t.companyId, workProductId: workProduct.id, reason: "Screening stopped work",
    by: t.by(), taskId: null,
  }));
  await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  const [receipt] = await t.ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, workProduct.id));
  const taskId = receipt!.leadTaskId!;
  const run = await startRun(t.ctx, t.companyId, t.writer.id, taskId);
  const agent = t.writer as { id: string; apiKey: { token: string } };
  const headers = boundAgent(agent.apiKey.token, run.id);
  const server = createAgentMcpServer({
    lookback: true, apiUrl: "http://flywheel.test", apiKey: agent.apiKey.token, companyId: t.companyId, agentId: agent.id, runId: run.id, taskId,
  }, async (input, init) => t.ctx.app.request(String(input), init));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "lookback-test", version: "1" });
  await client.connect(clientSide);
  const [team] = await t.ctx.db.select().from(teams).where(eq(teams.id, fn!.teamId));
  return { client, headers, workProduct, openedTask, stages, taskId, team: team! };
}

it("opens an older finding beyond the recent preview through the assigned work reader", async () => {
  const active = await review("New assignment");
  try {
    const lesson = "Reconcile returns before inventory counts.";
    let earlier = "";
    for (let i = 0; i < 4; i++) {
      const prior = await review("Report " + i, "Checked evidence", active.stages);
      try {
        const result = await prior.client.callTool({ name: "flywheel_complete_lookback", arguments: {
          disposition: "finding", findings: [{ report: i ? "Other findings" : "Background. ".repeat(160) + lesson,
            sourceRefs: ["task:" + prior.openedTask!.id], stageIds: [] }],
        } });
        expect(result.isError).toBeFalsy();
        await t.ctx.services.workMemoryDelivery.deliverPending();
        if (!i) earlier = prior.workProduct.id;
      } finally { await prior.client.close(); }
    }
    const { priorFindings } = await import("../../src/services/assignment-delivery");
    expect(JSON.stringify(await priorFindings(t.ctx.db, t.companyId, t.functionId))).not.toContain(lesson);
    const found = await active.client.callTool({ name: "flywheel_find_similar_work", arguments: { description: "Inventory reconciliation" } });
    expect(JSON.stringify(found.content)).toContain(earlier);
    const opened = await active.client.callTool({ name: "flywheel_read_similar_work", arguments: { workProductId: earlier } });
    expect(JSON.stringify(opened.content)).toContain(lesson);
  } finally { await active.client.close(); }
});

it("requires all selected stages and keeps the function and team scope when the lead widens the search", async () => {
  const { client, stages, team, headers } = await review("Conflicting approvals");
  try {
    const leadSkills = await t.ctx.services.skills.forAgent(t.companyId, t.writer.id, { skillMode: "lookback" });
    expect(leadSkills.map(skill => skill.slug)).toEqual(["reviewing-a-completed-work-product"]);
    const script = stages.get("draft")!, build = stages.get("review")!;
    const scope = ["kind:lookback", `team:${team.id}`, `business_function:${t.functionId}`];
    async function deliverFinding(report: string, stageIds: string[]) {
      const prior = await review(report, report, stages);
      try {
        const complete = await prior.client.callTool({ name: "flywheel_complete_lookback", arguments: {
          disposition: "finding", findings: [{ report, sourceRefs: [`task:${prior.openedTask!.id}`], stageIds }],
        } });
        expect(complete.isError).toBeFalsy();
        await t.ctx.services.workMemoryDelivery.deliverPending();
        return `work_product:${prior.workProduct.id}`;
      } finally {
        await prior.client.close();
      }
    }
    const both = await deliverFinding("Trace the approved revision across the writing and review handoff.", [script, build]);
    const scriptOnly = await deliverFinding("Check that the cited source supports the claim during drafting.", [script]);
    const whole = await deliverFinding("Give the team a single place to find the current approval.", []);
    async function seedUnlinked(tags: string[]) {
      await t.ctx.hindsight.retainDocument({
        documentId: `work_product:${newId()}`, tags, bankId: team.hindsightBankId!,
        timestamp: new Date().toISOString(), metadata: {}, content: "Unverified report",
      });
    }
    await seedUnlinked(["kind:lookback", scope[1]!, `business_function:${newId()}`]);
    await seedUnlinked(["kind:lookback", `team:${newId()}`, scope[2]!]);
    await seedUnlinked(["kind:archive", ...scope.slice(1)]);
    async function reflect(stageIds: string[]) {
      const answer = await client.callTool({ name: "flywheel_reflect_on_lookbacks", arguments: { question: "Which revision did the Producer choose?", stageIds } });
      const blocks = answer.content as Array<{ text: string }>;
      return { isError: !!answer.isError, body: JSON.parse(blocks[0]!.text) };
    }
    const narrowed = await reflect([script, build]);
    expect(narrowed.isError).toBe(false);
    expect(narrowed.body.references).toEqual([expect.objectContaining({
      documentId: both, localDocumentId: expect.any(String), reportUrl: expect.stringContaining("/revisions/"),
    })]);
    expect((await reflect([])).body.references.map((ref: { documentId: string }) => ref.documentId).sort()).toEqual([both, scriptOnly, whole].sort());
    await seedUnlinked([...scope, `stage:${script}`, `stage:${build}`]);
    const unverified = await reflect([script, build]);
    expect(unverified.body.references).toEqual([]);
    expect(unverified.body.answer).toContain("No verified earlier lookbacks");
    const before = t.ctx.hindsight.calls.length;
    expect((await reflect([newId()])).isError).toBe(true);
    expect(t.ctx.hindsight.calls).toHaveLength(before);
    const invalid = await t.ctx.request("POST", "/api/v1/agents/me/lookback/reflect", { question: "Why?", stageIds: [], bankId: "elsewhere" }, headers);
    expect(invalid.status).toBe(400);
  } finally {
    await client.close();
  }
});

it("closes a clean screening locally when memory is unavailable, without sending a boss message", async () => {
  const { client, headers, taskId } = await review("Stock exchange fact sheet", "The sources supported three of the six required steps. The team stopped before drafting.");
  try {
    const bypass = await t.ctx.request("PATCH", `/api/v1/companies/${t.companyId}/tasks/${taskId}`, { status: "done", resolution: "Reviewed" }, headers);
    expect(bypass.status).toBe(403);
    expect(await bypass.text()).toContain("complete_lookback");
    t.ctx.hindsight.setUnreachable("offline");
    const result = await client.callTool({ name: "flywheel_complete_lookback", arguments: { disposition: "no_finding" } });
    expect(result.isError).toBeFalsy();
    const [receipt] = await t.ctx.db.select().from(workProductLookbacks);
    expect(receipt).toMatchObject({ disposition: "no_finding", retentionStatus: "none" });
    expect((await t.ctx.db.select().from(tasks).where(eq(tasks.id, taskId)))[0]?.status).toBe("done");
    expect(await t.ctx.db.select().from(requestThreads)).toEqual([]);
    expect(t.ctx.hindsight.calls.filter(c => c.operation === "retainDocument" || c.operation === "reflect")).toEqual([]);
  } finally {
    await client.close();
  }
});

it("accepts a source-backed finding only from the lead's assigned lookback", async () => {
  const { client, headers, stages, taskId, openedTask } = await review("Shipping container render", "Two Editor runs used the same folder and corrupted the file. Engineering owns the concurrency follow-up.");
  try {
    const reason = "Two runs rendered in the same folder. Engineering owns the follow-up to prevent concurrent builds.";
    const finding = { report: reason, sourceRefs: [`task:${openedTask!.id}`], stageIds: [stages.get("draft")!] };
    const ordinary = await createTask(t.ctx, t.companyId, { title: "Different task", assignee: { kind: "agent", id: t.editor.id } });
    const otherRun = await startRun(t.ctx, t.companyId, t.editor.id, ordinary.id);
    const editor = t.editor as { id: string; apiKey: { token: string } };
    const wrong = await t.ctx.request("POST", "/api/v1/agents/me/lookback/complete", { disposition: "finding", findings: [finding] }, boundAgent(editor.apiKey.token, otherRun.id));
    expect([403, 404]).toContain(wrong.status);
    const invented = await t.ctx.request("POST", "/api/v1/agents/me/lookback/complete", {
      disposition: "finding", findings: [{ ...finding, sourceRefs: [`task:${ordinary.id}`] }],
    }, headers);
    expect(invented.ok).toBe(false);
    const result = await client.callTool({ name: "flywheel_complete_lookback", arguments: { disposition: "finding", findings: [finding] } });
    expect(result.isError).toBeFalsy();
    const [receipt] = await t.ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.leadTaskId, taskId));
    expect(receipt).toMatchObject({ disposition: "finding", retentionStatus: "pending", findings: [{ sourceRefs: finding.sourceRefs, stageIds: finding.stageIds }] });
    expect(await t.ctx.db.select().from(requestThreads)).toEqual([]);
  } finally {
    await client.close();
  }
});

it("screens pitches without a receipt and opens one lookback for a stopped ninth draft", async () => {
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id, lookbacksEnabled: true }).where(eq(businessFunctions.id, t.functionId));
  const screening = await createTask(t.ctx, t.companyId, { title: "Screen five pitches", businessFunctionId: t.functionId });
  await t.ctx.services.tasks.patch(t.companyId, screening.id, { status: "done", resolution: "Rejected five pitches at screening." }, t.by());
  expect(await t.ctx.db.select().from(workProductLookbacks)).toHaveLength(0);

  await t.articleStages();
  const { workProduct, openedTask } = await t.anArticle("Abandoned draft");
  let lastRevisionId: string | null = null;
  for (let revision = 1; revision <= 9; revision++) {
    const saved = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
      ownerKind: "task", ownerId: openedTask!.id, title: "Script", key: "script", body: `Script version ${revision}`,
    }, t.by(), { taskId: openedTask!.id }));
    lastRevisionId = saved.row.currentRevisionId;
  }
  const stopped = await t.ctx.request("POST", `/api/v1/companies/${t.companyId}/work-products/${workProduct.id}/stop`, { reason: "Abandoned script at v9." });
  expect(stopped.status).toBe(200);
  await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  const receipts = await t.ctx.db.select().from(workProductLookbacks);
  expect(receipts).toHaveLength(1);
  const [leadTask] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, receipts[0]!.leadTaskId!));
  const run = await startRun(t.ctx, t.companyId, t.writer.id, leadTask!.id);
  const writer = t.writer as { id: string; apiKey: { token: string } };
  const key = boundAgent(writer.apiKey.token, run.id);
  const product = await t.ctx.request("GET", `/api/v1/agents/me/lookback/source?sourceRef=work_product:${workProduct.id}`, undefined, key);
  const latest = `revision:${lastRevisionId}`;
  expect((await product.json()).content.sourceRefs).toContain(latest);
  const revision = await t.ctx.request("GET", `/api/v1/agents/me/lookback/source?sourceRef=${latest}`, undefined, key);
  expect((await revision.json()).content.body).toBe("Script version 9");
});

it("reads original messages and attempts only for the assigned product's public review threads", async () => {
  const { client, headers, openedTask, workProduct, team } = await review("Script handoffs");
  try {
    async function makeThread(taskId: string, recipientUserId: string | null = null) {
      const id = newId();
      await t.ctx.db.insert(requestThreads).values({ id, companyId: t.companyId, teamId: team.id,
        subject: "Producer review", sourceTaskId: taskId, recipientUserId, readCapability: "company:read" });
      return id;
    }
    const threadId = await makeThread(openedTask!.id);
    const first = newId(), next = newId(), last = newId();
    for (const [id, body, status, outcome] of [
      [first, "Review the 244-word script.", "superseded", "Replaced by a revised card"],
      [next, "Review the 247-word script.", "cancelled", "The boss already accepted it on the other task"],
      [last, "The Producer chose the 247-word revision.", null, null],
    ] as const) {
      await t.ctx.db.insert(requestThreadMessages).values({ id, companyId: t.companyId, threadId,
        sender: { kind: "user", id: t.ctx.operator.id, role: "Owner", team: null }, body, deliveryKey: newId() });
      if (status) {
        const interactionId = newId();
        await t.ctx.db.insert(taskInteractions).values({
          id: interactionId, companyId: t.companyId, taskId: openedTask!.id, kind: "approve", title: "Script approval",
          payload: { subject: { kind: "document", title: "Script", documentType: "Narration", body: `Original text for ${id}`, previousBody: null } },
        });
        await t.ctx.db.insert(requestThreadAttempts).values({ id: newId(), threadId, messageId: id, status, actions: [], outcome, sourceKind: "interaction", sourceId: interactionId });
      }
    }
    const read = (sourceRef: string) => t.ctx.request("GET", "/api/v1/agents/me/lookback/source?sourceRef=" + encodeURIComponent(sourceRef), undefined, headers);
    const result = await client.callTool({ name: "flywheel_read_lookback_source", arguments: { sourceRef: `thread:${threadId}` } });
    expect(result.isError).toBeFalsy();
    const block = (result.content as Array<{ text: string }>)[0]!;
    expect(JSON.parse(block.text).content.messages).toMatchObject([
      { id: first, body: "Review the 244-word script.", reviewText: { title: "Script", body: `Original text for ${first}` }, attempt: { status: "superseded", outcome: "Replaced by a revised card" } },
      { id: next, body: "Review the 247-word script.", reviewText: { title: "Script", body: `Original text for ${next}` }, attempt: { status: "cancelled", outcome: "The boss already accepted it on the other task" } },
      { id: last, attempt: null },
    ]);
    expect((await (await read(`inbox:${next}`)).json()).content.messages).toHaveLength(3);
    expect((await (await read(`work_product:${workProduct.id}`)).json()).content.title).toBe("Script handoffs");

    const other = await t.anArticle("Unrelated case");
    const privateTask = await createTask(t.ctx, t.companyId, { title: "Direct conversation" });
    await t.ctx.db.update(tasks).set({ conversationAgentId: t.writer.id, conversationUserId: t.ctx.operator.id, workProductId: workProduct.id }).where(eq(tasks.id, privateTask.id));
    for (const restricted of [await makeThread(other.openedTask!.id), await makeThread(privateTask.id), await makeThread(openedTask!.id, t.ctx.operator.id)]) {
      expect((await read(`thread:${restricted}`)).status).toBe(404);
    }
    expect((await read(`task:${privateTask.id}`)).status).toBe(404);
    const privateThread = await makeThread(openedTask!.id, t.ctx.operator.id);
    const privateInteraction = newId(), privateMessage = newId();
    await t.ctx.db.insert(taskInteractions).values({ id: privateInteraction, companyId: t.companyId, taskId: openedTask!.id, kind: "approve", title: "Direct request", payload: {} });
    await t.ctx.db.insert(requestThreadMessages).values({ id: privateMessage, companyId: t.companyId, threadId: privateThread,
      sender: { kind: "user", id: t.ctx.operator.id, role: "Owner", team: null }, body: "Private reply", deliveryKey: newId() });
    await t.ctx.db.insert(requestThreadAttempts).values({ id: newId(), threadId: privateThread, messageId: privateMessage, status: "answered",
      actions: [], sourceKind: "interaction", sourceId: privateInteraction });
    expect((await read(`interaction:${privateInteraction}`)).status).toBe(404);
    expect((await read(`inbox:${privateMessage}`)).status).toBe(404);


    const skillId = newId(), versionId = newId();
    await t.ctx.db.insert(skills).values({ id: skillId, companyId: t.companyId, teamId: team.id, slug: "topic-test", name: "Topic test", description: "Screen a premise", origin: "authored" });
    await t.ctx.db.insert(skillVersions).values({ id: versionId, companyId: t.companyId, skillId, versionNumber: 1, summary: "Reject the same payoff", taskId: openedTask!.id });
    await t.ctx.db.insert(skillFiles).values({ id: newId(), companyId: t.companyId, versionId, path: "SKILL.md", body: "Compare the story the viewer hears." });
    const saved = await read(`skill_version:${versionId}`);
    expect(saved.status).toBe(200);
    expect((await saved.json()).content.files).toEqual([{ path: "SKILL.md", body: "Compare the story the viewer hears." }]);

    await client.callTool({ name: "flywheel_complete_lookback", arguments: { disposition: "no_finding" } });
    expect((await read(`thread:${threadId}`)).status).toBe(403);
  } finally {
    await client.close();
  }
});

it("keeps a disabled team review skill disabled and leaves the next receipt available for retry", async () => {
  const { client, team } = await review("First review");
  try {
    const [disabled] = await t.ctx.db.update(skills).set({ enabled: false })
      .where(and(eq(skills.teamId, team.id), eq(skills.slug, "reviewing-a-completed-work-product"))).returning();
    const { workProduct } = await t.anArticle("Second review");
    await t.ctx.db.transaction(tx => t.ctx.services.stageMoves.stopWithin(tx, {
      companyId: t.companyId, workProductId: workProduct.id, reason: "Stopped", by: t.by(), taskId: null,
    }));
    await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
    const [receipt] = await t.ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, workProduct.id));
    expect(receipt?.leadTaskId).toBeNull();
    expect(receipt?.lastDispatchError).toContain("disabled");
    expect((await t.ctx.db.select().from(skills).where(eq(skills.id, disabled!.id)))[0]?.enabled).toBe(false);
  } finally {
    await client.close();
  }
});

it("traces the reviewer version, anchored request, agent reply and acceptance to their authors", async () => {
  const { client, headers, openedTask } = await review("Review evidence");
  const taskId = openedTask!.id, companyId = t.companyId;
  try {
    const producer = await createTask(t.ctx, companyId, { title: "Draft", status: "in_progress", assignee: { kind: "agent", id: t.writer.id } });
    const run = await startRun(t.ctx, companyId, t.writer.id, producer.id);
    const write = (body: string, agent: boolean) => t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, companyId,
      { ownerKind: "task", ownerId: taskId, key: "brief", title: "Brief", body },
      agent ? { kind: "agent", id: t.writer.id, runId: run.id } : t.by(), { taskId }));
    const original = await write("One.", true);
    const reviewer = await write("Might help.", false);
    const followup = await write("Might help. Source added.", true);
    // The revision link itself establishes provenance when an older writer omitted the task ID.
    await t.ctx.db.update(documentRevisions).set({ taskId: null }).where(eq(documentRevisions.id, followup.row.currentRevisionId!));
    const interactionId = newId(), reviewId = newId(), annotationId = newId();
    await t.ctx.db.insert(taskInteractions).values({ id: interactionId, companyId, taskId, kind: "approve", title: "Review", payload: {} });
    await t.ctx.db.insert(documentReviewSubmissions).values({ id: reviewId, companyId, taskId, interactionId,
      documentId: reviewer.row.id, originalRevisionId: original.row.currentRevisionId!, reviewerRevisionId: reviewer.row.currentRevisionId!,
      outcome: "request_revision", actorId: t.ctx.operator.id, fingerprint: "review" });
    await t.ctx.db.insert(documentAnnotations).values({ id: annotationId, companyId, documentId: reviewer.row.id,
      createdByKind: "user", createdById: t.ctx.operator.id, quote: "Might help.", revisionId: reviewer.row.currentRevisionId,
      reviewSubmissionId: reviewId, resolvedAt: new Date(), resolvedByUserId: t.ctx.operator.id });
    await t.ctx.db.insert(documentAnnotationComments).values([
      { id: newId(), companyId, annotationId, body: "Give a source.", authorKind: "user", authorId: t.ctx.operator.id },
      { id: newId(), companyId, annotationId, body: "Added the source.", authorKind: "agent", authorId: t.writer.id,
        responseKind: "addressed", responseRevisionId: followup.row.currentRevisionId },
    ]);
    const res = await t.ctx.request("GET", "/api/v1/agents/me/lookback/source?sourceRef=annotation:" + annotationId, undefined, headers);
    expect(res.status).toBe(200);
    expect((await res.json()).content).toMatchObject({ quote: "Might help.", resolvedByUserId: t.ctx.operator.id,
      review: { interactionId, originalRevisionId: original.row.currentRevisionId, reviewerRevisionId: reviewer.row.currentRevisionId },
      comments: expect.arrayContaining([expect.objectContaining({ authorId: t.writer.id, responseRevisionId: followup.row.currentRevisionId })]) });

    const followupSource = await t.ctx.request("GET", "/api/v1/agents/me/lookback/source?sourceRef=revision:" + followup.row.currentRevisionId, undefined, headers);
    expect(followupSource.status).toBe(200);
    expect((await followupSource.json()).content.body).toBe("Might help. Source added.");

    const otherUser = newId(), privateThread = newId();
    await t.ctx.db.insert(users).values({ id: otherUser, slug: "private-reviewer", displayName: "Reviewer", avatarSeed: "guest" });
    await t.ctx.db.insert(requestThreads).values({ id: privateThread, companyId, subject: "Private review", readCapability: "company:read", recipientUserId: otherUser });
    await t.ctx.db.update(documentReviewSubmissions).set({ threadId: privateThread }).where(eq(documentReviewSubmissions.id, reviewId));
    const path = `/api/v1/companies/${companyId}/documents/${reviewer.row.id}/annotations`;
    const visible = await t.ctx.request("GET", path);
    expect((await visible.json()).items).toEqual([]);
    expect((await t.ctx.request("GET", path + "/" + annotationId)).status).toBe(404);
    expect((await t.ctx.request("GET", "/api/v1/agents/me/lookback/source?sourceRef=annotation:" + annotationId, undefined, headers)).status).toBe(404);
  } finally { await client.close(); }
});

it("isolates the same lead's review credentials from production and seals the tool session on completion", async () => {
  const { client, headers, openedTask, workProduct } = await review("Learning boundary");
  try {
    const menu = (await client.listTools()).tools.map(t => t.name);
    expect(menu).toContain("flywheel_complete_lookback");
    expect(menu).not.toContain("flywheel_update_task");
    expect(menu).not.toContain("flywheel_save_work_product");
    const response = await t.ctx.request("PATCH", `/api/v1/companies/${t.companyId}/tasks/${openedTask!.id}`,
      { status: "todo" }, headers);
    expect(response.status).toBe(403);
    const source = `/api/v1/agents/me/lookback/source?sourceRef=work_product:${workProduct.id}`;
    expect((await t.ctx.request("GET", source, undefined, headers)).status).toBe(200);
    const input = { disposition: "no_finding" };
    const result = await client.callTool({ name: "flywheel_complete_lookback", arguments: input });
    expect(result.isError).toBeFalsy();
    expect((await client.callTool({ name: "flywheel_reflect_on_lookbacks",
      arguments: { question: "What happened?", stageIds: [] } })).isError).toBe(true);
    expect((await t.ctx.request("GET", source, undefined, headers)).status).toBe(403);
    const retry = await t.ctx.request("POST", "/api/v1/agents/me/lookback/complete", input, headers);
    expect(retry.status, await retry.clone().text()).toBe(200);
  } finally {
    await client.close();
  }
});
