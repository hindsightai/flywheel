import { fileFixture } from "../support/media-fixture";
import { createHash } from "node:crypto";
import { MIGRATIONS_DIR, runs, tasks, assets, artifacts, documentRevisions, evidenceTypes, evidenceTypeVersions, finalStagePolicies, workProductMemoryCases, pipelineStages, workProductLookbacks, businessFunctions, deliverableTypes, taskComments, workProductActivity, agentWakeupRequests, newId, requestThreads, requestReviewObligations, requestThreadAttempts, taskInteractions } from "@hindsightai/db";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { vi, afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deliverableBase, aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, finishRun, hireAgent, stagesForType, startRun, wakesFor, writeNextTask } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { DISTRIBUTE_CONTENT_ON_SOCIAL, LOOK_FOR_INVESTMENT_OPPORTUNITIES, PUBLISH_LONG_FORM_CONTENT, RUN_A_YOUTUBE_CHANNEL, type Solution } from "@hindsightai/shared";
import { setWorkMemoryPolicyWithin, submitWorkMemoryWithin } from "../../src/services/work-product-memory";
import { lifecycleTypeKeyOf, typesOf } from "../../src/services/solutions";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { createPublishFileGuard } from "../../src/services/publish-file";
import { agentWorkDir } from "../../src/runtime/workdir";

/**
 * 2026-11-22, Short 6. MYORGA-801: the Editor set the hash of a new final and uploaded no file, and the page played
 * the older video. MYORGA-818: the Editor attached a 10 s working clip after the final, and the page played the clip
 * for approval. A version of the deliverable now names its one file. Only a hand-over with `deliverable: true` sets
 * it, and every later version copies it. The page, the card, the check and the approval read that one pointer.
 */
let ctx: TestContext;
let companyId: string;
let instanceDir: string;
beforeAll(async () => {
  instanceDir = await mkdtemp(join(tmpdir(), "flywheel-version-media-"));
  ctx = await createTestContext({ instanceDir }, { runtime: "manual" });
});
afterAll(async () => {
  await ctx.close();
  await rm(instanceDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;
const sha = (name: string) => createHash("sha256").update(fileFixture(name)).digest("hex");
type Agent = { id: string; apiKey: { token: string } };

/**
 * A Short whose type has a file and a sha256 field, with the Editor on its task. `stages` gives it a build stage
 * the Editor owns and a last stage. `rule` also holds the send-out for the person.
 */
async function aShort(options: { finalFile?: "file" | "audio"; stages?: boolean; youtube?: boolean; rule?: boolean | "sample"; signOff?: boolean } = {}) {
  const editor = (await hireAgent(ctx, companyId, { role: "designer", name: "Editor", claims: { extra: ["governance:approvals:request"] } })) as Agent;
  const team = await createTeam(ctx, companyId, { name: "Video", slug: "video", leadAgentId: editor.id, agentIds: [editor.id] });
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId: team.id,
    name: "Video",
    slug: "video",
    deliverableTypes: [{ key: options.youtube ? "short-video" : "short", label: "Short", isDeliverable: true, deliverableMedia: options.finalFile ?? "video", fields: [{ name: "file", kind: "file" }, { name: "sha256", kind: "text" }] }],
  });
  const typeId = fn.deliverableTypes[0]!.id;
  const staged = options.stages || options.rule || options.youtube;
  if (staged) await stagesForType(ctx, companyId, typeId, [{ key: "build", name: "Build", ownerAgentId: editor.id }, ...(options.signOff ? [{ key: "sign-off", name: "Sign off", ownerAgentId: editor.id }] : []), options.youtube ? { key: "upload", name: "Upload", ownerAgentId: editor.id } : { key: "out", name: "Out" }]);
  if (options.youtube) {
    const [type] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.id, typeId));
    await ctx.db.update(businessFunctions).set({ solutionKey: "run-a-youtube-channel", pipelineId: type!.pipelineId }).where(eq(businessFunctions.id, fn.id));
    const [stage] = await ctx.db.select().from(pipelineStages).where(and(eq(pipelineStages.pipelineId, type!.pipelineId!), eq(pipelineStages.key, "upload")));
    const configured = RUN_A_YOUTUBE_CHANNEL.finalEvidence![0]!;
    await ctx.db.transaction(tx => installEvidencePolicy(tx, {companyId, businessFunctionId:fn.id, typeId, stageId:stage!.id, key:configured.key, expectedVersion:0,
      reason:"Publisher verified the channel in Studio", definition:{...configured.definition, boundValues:{channelId:"UC"+"a".repeat(22)}}}));
  }
  if (options.rule === true) await ctx.services.rules.create(companyId, { businessFunctionId: fn.id, text: "Hold every video for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
  if (options.rule === "sample") await ctx.services.rules.create(companyId, { businessFunctionId: fn.id, text: "Hold one video in five for my approval before it goes out.", act: "send_out_deliverable", setting: { sampleOneIn: 5 } }, { kind: "user", id: ctx.operator.id });
  const made = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId, title: "Short 6", ...(staged ? {} : { task: { assignee: { kind: "agent", id: editor.id } } }) });
  const task = made.task!;
  const run = await startRun(ctx, companyId, editor.id, task.id);
  const key = boundAgent(editor.apiKey.token, run.id);
  const own = agentWorkDir({ instanceDir, companyId, taskId: task.id });
  await mkdir(own, { recursive: true });
  const ok = async (res: Response, status: number) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return res;
  };
  return {
    runId: run.id,
    editorId: editor.id,
    token: editor.apiKey.token,
    functionId: fn.id,
    workProduct: made.workProduct,
    task,
    key,
    version: async (body: string, extra: Record<string, unknown> = {}) => ok(await ctx.request("PUT", "/api/v1/agents/me/deliverable", { ...await deliverableBase(ctx, key), body, note: body, ...extra }, key), 200),
    claim: async (hash: string) => ok(await ctx.request("PATCH", `/api/v1/agents/me/work-products/${made.workProduct.id}`, { fields: { sha256: hash } }, key), 200),
    /** A working file: a hand-over with no flag. */
    upload: async (name: string) => {
      await writeFile(join(own, name), fileFixture(name));
      return (await (await ok(await ctx.request("POST", "/api/v1/agents/me/artifacts", { title: name, path: name }, key), 201)).json()) as { id: string; createdAt: string };
    },
    /** The file of the deliverable: a hand-over with `deliverable: true`, and new text when `text` is given. */
    final: async (name: string, text?: string) => {
      await writeFile(join(own, name), fileFixture(name));
      const body = { ...await deliverableBase(ctx, key), title: name, path: name, deliverable: true, note: `Handed over ${name}`, ...(text !== undefined ? { text } : {}) };
      return (await (await ok(await ctx.request("POST", "/api/v1/agents/me/artifacts", body, key), 201)).json()) as { id: string; createdAt: string };
    },
    review: async (turn?: Record<string, string>) => ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/request-review`, { summary: "The final is ready.",
      scope: { kind: "product_checkpoint", workProductId: made.workProduct.id, stageId: made.workProduct.stageId },
      draft: { ...turn, subject: "Review the final", body: "The final is ready.", deliveryKey: newId(), revisionId: (await deliverableBase(ctx, key)).baseRevisionId },
    }, key),
  };
}

const errorOf = async (res: Response) => ((await res.json()) as { error: { message: string; code?: string } }).error;

interface Detail {
  outcome: { revisionId: string | null };
  fields: Record<string, unknown>;
  preview: { mediaArtifactId: string | null } | null;
  deliverable: { body: string; revisions: Array<{ id: string; number: number; mediaArtifactId: string | null }> } | null;
  approved: { revisionId: string; mediaArtifactId: string | null; assetId: string | null } | null;
}
const detailOf = async (id: string) => (await (await ctx.request("GET", `${base()}/work-products/${id}`)).json()) as Detail;
/** What the card plays, and the file of each version, newest first. */
const shown = async (id: string) => {
  const detail = await detailOf(id);
  return { card: detail.preview?.mediaArtifactId ?? null, versions: detail.deliverable?.revisions.map((revision) => revision.mediaArtifactId) ?? [] };
};

describe("Studio publication evidence", () => {
  it("publishes the new stock rule for installed channels without rewriting their previous policy", async () => {
    const short = await aShort({ youtube: true });
    const [type] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, short.functionId));
    const [stage] = await ctx.db.select().from(pipelineStages).where(and(eq(pipelineStages.pipelineId, type!.pipelineId!), eq(pipelineStages.key, "upload")));
    const { key, definition } = RUN_A_YOUTUBE_CHANNEL.finalEvidence![0]!;
    const boundValues = { channelId: "team-channel" };
    const previous = { ...definition, boundValues, fields: definition.fields.map(f =>
      f.name === "scheduledFor" ? { name: f.name, kind: f.kind } : f) };
    await ctx.db.transaction(tx => installEvidencePolicy(tx, {
      companyId, businessFunctionId: short.functionId, typeId: type!.id, stageId: stage!.id, key,
      expectedVersion: 1, definition: previous, reason: "Existing channel binding",
    }));
    const migration = sql.raw(readFileSync(join(MIGRATIONS_DIR, "0181_observed_schedule_fields.sql"), "utf8"));
    await ctx.db.execute(migration);
    await ctx.db.execute(migration);
    const versions = await ctx.db.select({
      policy: finalStagePolicies.version, rule: evidenceTypeVersions.definition, active: evidenceTypes.activeVersion,
    }).from(finalStagePolicies)
      .innerJoin(evidenceTypeVersions, eq(finalStagePolicies.evidenceVersionId, evidenceTypeVersions.id))
      .innerJoin(evidenceTypes, eq(evidenceTypeVersions.evidenceTypeId, evidenceTypes.id))
      .where(eq(finalStagePolicies.typeId, type!.id)).orderBy(finalStagePolicies.version);
    expect(versions.slice(1)).toEqual([
      { policy: 2, rule: previous, active: 3 },
      { policy: 3, rule: { ...definition, boundValues }, active: 3 },
    ]);
  });
  it("keeps a scheduled upload open, then closes it once from the team's unrelated reading task", async () => {
    const short = await aShort({ youtube: true });
    await short.final("approved.mp4", "Final");
    const upload = await writeNextTask(ctx, short.key, short.workProduct.id, "upload");
    await ctx.services.tasks.patch(companyId, short.task.id, { status: "done", resolution: "Final approved" }, { kind: "user", id: ctx.operator.id });
    const revisionId = (await detailOf(short.workProduct.id)).outcome.revisionId!;
    expect(revisionId).toBeTruthy();
    const [stage] = await ctx.db.select().from(pipelineStages).where(and(eq(pipelineStages.companyId,companyId),eq(pipelineStages.key,"upload")));
    const [videoType] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId,short.functionId));
    await ctx.db.transaction(async tx => {
      await setWorkMemoryPolicyWithin(tx,companyId,videoType!.id,{mode:"all",terminals:[{stageId:stage!.id,outcome:"published",evidence:"accepted_observation"}]});
      await submitWorkMemoryWithin(tx,{companyId,workProductId:short.workProduct.id,actorId:short.editorId,isLead:true},
        {expectedRevision:0,sourceRevisionId:revisionId,problem:"Final",details:"Final",observedOutcome:"Final"});
    });
    const memory = async () => (await ctx.db.select().from(workProductMemoryCases).where(eq(workProductMemoryCases.workProductId,short.workProduct.id)))[0]!;
    const routine = await createTask(ctx, companyId, { title: "Read channel metrics", businessFunctionId: short.functionId, assignee: { kind: "agent", id: short.editorId } });
    await finishRun(ctx, short.runId);
    const reading = boundAgent(short.token, (await startRun(ctx, companyId, short.editorId, routine.id)).id);
    const path = `/api/v1/agents/me/work-products/${short.workProduct.id}/evidence`;
    const videoId = "0123456789A", channelId = "UC" + "a".repeat(22);
    const observed = { evidenceType:"upload-check", revisionId, observedUrl:`https://studio.youtube.com/video/${videoId}/edit`,
      observedAt:new Date(Date.now()-60000).toISOString(), values:{channelId,videoId,visibility:"scheduled",scheduledFor:new Date().toISOString()}, idempotencyKey:"scheduled" };
    const post = (body: Record<string, unknown>, key = reading) => ctx.request("POST", path, body, key);
    expect((await post(observed)).status).toBe(403);
    await ctx.db.insert(taskComments).values({ id: newId(), companyId, taskId: upload.id, authorKind: "agent", authorId: short.editorId, body: `Uploaded on channel ${channelId}: https://youtu.be/${videoId}` });
    expect((await post(observed)).status).toBe(403);
    const uploadRun = await startRun(ctx,companyId,short.editorId,upload.id);
    const publisher = boundAgent(short.token,uploadRun.id);
    expect((await post({ ...observed, revisionId: newId() },publisher)).status).toBe(409);
    expect((await post({ ...observed, values:{channelId,videoId,visibility:"scheduled"} },publisher)).status).toBe(400);
    expect(await detailOf(short.workProduct.id)).toMatchObject({
      completionEvidence: { definition: { fields: expect.arrayContaining([
        expect.objectContaining({ name: "scheduledFor", description: expect.stringContaining("YouTube Studio") }),
      ]) } },
    });
    const internalSlot = await post({ ...observed, values: { ...observed.values, visibility: "private" } }, publisher);
    expect(internalSlot.status).toBe(400);
    expect(await internalSlot.text()).toContain("scheduledFor");
    const scheduled = await post(observed,publisher);
    expect(scheduled.status, await scheduled.clone().text()).toBe(200);
    expect(await scheduled.json()).toMatchObject({ completed: false, taskId: upload.id });
    await finishRun(ctx,uploadRun.id);
    expect(await memory()).toMatchObject({status:"pending_evidence",desiredOperation:"remove",canonicalUrl:null});
    const markDone = await ctx.request("PATCH", `${base()}/tasks/${upload.id}`, { status: "done", resolution: "Scheduled." }, reading);
    expect(markDone.status).toBe(409);
    expect(await ctx.db.select().from(workProductLookbacks)).toEqual([]);
    expect(await detailOf(short.workProduct.id)).toMatchObject({ sentOutAt: null, outcome: { status: "scheduled", revisionId, scheduledFor: observed.values.scheduledFor, completedAt: null }, completionEvidence: {accepted:false}, evidenceHistory:[{values:observed.values}] });
    expect((await post({ ...observed,idempotencyKey:"other-video", values:{...observed.values,videoId:"0123456789B"} })).status).toBe(403);
    expect((await post({ ...observed,idempotencyKey:"other-channel", values:{...observed.values,channelId:"UC"+"b".repeat(22)} })).status).toBe(409);
    const outside = await hireAgent(ctx, companyId, { role: "researcher", name: "Another team" });
    const otherTask = await createTask(ctx, companyId, { title: "Read elsewhere", assignee: { kind: "agent", id: outside.id } });
    const outsider = boundAgent(outside.apiKey.token, (await startRun(ctx, companyId, outside.id, otherTask.id)).id);
    expect((await post(observed, outsider)).status).toBe(403);

    await ctx.db.transaction((tx) => ctx.services.wakes.enqueue(tx, {
      companyId, agentId: short.editorId, taskId: upload.id, reason: "scheduled",
      detail: "original-slot", notBefore: new Date(Date.now() + 3600000), requestedBy: null,
    }));
    // A team's renamed terminal stage still needs proof, even when the Boss completes its task.
    await ctx.db.update(pipelineStages).set({ key: "public-release" }).where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.key, "upload")));
    const premature = await ctx.request("PATCH", `${base()}/tasks/${upload.id}`, { status: "done", resolution: "Upload scheduled" });
    expect(premature.status).toBe(409);
    expect(await ctx.db.select().from(workProductLookbacks)).toEqual([]);
    const published = { ...observed, values:{channelId,videoId,visibility:"public"}, observedAt:new Date().toISOString(), idempotencyKey:"public" };
    const responses = await Promise.all([post(published), post(published)]);
    for (const res of responses) expect(res.status, await res.clone().text()).toBe(200);
    const {observationId} = await responses[0]!.json();
    expect(await memory()).toMatchObject({desiredOperation:"retain",outcome:"published",canonicalUrl:"https://www.youtube.com/watch?v="+videoId,
      receiptRefs:expect.arrayContaining([{kind:"observation",id:observationId,at:published.observedAt}])});
    expect(await detailOf(short.workProduct.id)).toMatchObject({ sentOutAt: expect.any(String), outcome: { status: "published", revisionId, completedAt: published.observedAt }, completionEvidence:{accepted:true,observationId},
      evidenceHistory:[{taskId:routine.id,values:published.values},{taskId:upload.id,values:observed.values}] });
    expect(await ctx.services.tasks.getPlain(companyId, upload.id)).toMatchObject({ status: "done", resolution: expect.stringContaining(observationId) });
    expect((await ctx.services.tasks.getPlain(companyId, routine.id)).status).not.toBe("done");
    const reminders = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.taskId, upload.id), eq(agentWakeupRequests.reason, "scheduled")));
    expect(reminders).toEqual([expect.objectContaining({ status: "refused", refusedCode: "task_closed" })]);
    const sent = await ctx.db.select().from(workProductActivity).where(and(eq(workProductActivity.workProductId, short.workProduct.id), eq(workProductActivity.kind, "sent_out")));
    expect(sent).toHaveLength(1);
    expect(await ctx.db.select().from(workProductLookbacks)).toMatchObject([{ workProductId: short.workProduct.id, terminalOutcome: "published" }]);
  });
});

describe("the file of a version of a video work product", () => {
  it("discards only the uncommitted file when the owner saves during staging", async () => {
    const short = await aShort();
    await short.final("first.mp4", "Monday");
    const initial = (await ctx.services.workProducts.get(companyId, short.workProduct.id)).deliverable!;
    const guard = await deliverableBase(ctx, short.key);
    const counts = () => Promise.all([assets, artifacts, documentRevisions, requestReviewObligations, requestThreadAttempts, agentWakeupRequests]
      .map(table => ctx.db.$count(table)));
    const storedFiles = () => readdir(join(instanceDir, "assets", companyId));
    const beforeFiles = await storedFiles();
    const filename = "updated.mp4";
    const own = agentWorkDir({ instanceDir, companyId, taskId: short.task.id });
    await writeFile(join(own, filename), fileFixture(filename));
    const send = (preconditions: typeof guard) => ctx.request("POST", "/api/v1/agents/me/artifacts", {
      ...preconditions, title: filename, path: filename, deliverable: true,
    }, short.key);
    const stage = ctx.services.attachments.stageUpload;
    let expectedCounts: number[] = [];
    const hook = vi.spyOn(ctx.services.attachments, "stageUpload").mockImplementationOnce(async (...args) => {
      const staged = await stage(...args);
      const edited = await ctx.request("PUT", `${base()}/documents/${initial.documentId}`, { baseRevisionId: guard.baseRevisionId, body: "Friday" });
      expect(edited.status).toBe(200);
      expectedCounts = await counts();
      return staged;
    });
    try {
      const conflict = await send(guard);
      expect(conflict.status, await conflict.clone().text()).toBe(409);
      expect(await counts()).toEqual(expectedCounts);
      expect(await storedFiles()).toEqual(beforeFiles);
      const current = await detailOf(short.workProduct.id);
      expect(current.deliverable?.body).toBe("Friday");
      expect(current.fields.sha256).toBe(sha("first.mp4"));
      const fresh = await deliverableBase(ctx, short.key);
      const saved = await send(fresh);
      expect(saved.status, await saved.clone().text()).toBe(201);
      const id = (await saved.json()).id;
      const afterSave = await counts();
      const afterFiles = await storedFiles();
      expect((await (await send(fresh)).json()).id).toBe(id);
      await writeFile(join(own, filename), fileFixture("other.mp4"));
      expect((await send(fresh)).status).toBe(409);
      expect(await counts()).toEqual(afterSave);
      expect(await storedFiles()).toEqual(afterFiles);
    } finally {
      hook.mockRestore();
    }
  });

  it("is the file handed over with the flag, through drafts, a later clip, a text change and a re-render", async () => {
    const short = await aShort();
    await short.version("Script v1");
    expect(await shown(short.workProduct.id)).toEqual({ card: null, versions: [null] });

    await short.upload("draft-1.mp4");
    await short.upload("draft-2.mp4");
    expect(await shown(short.workProduct.id)).toEqual({ card: null, versions: [null] });

    const final = await short.final("final-v4.mp4");
    expect(await shown(short.workProduct.id)).toEqual({ card: final.id, versions: [final.id, null] });
    const afterFinal = await detailOf(short.workProduct.id);
    expect(afterFinal.deliverable?.body).toBe("Script v1");
    expect(afterFinal.fields.sha256).toBe(sha("final-v4.mp4"));

    // MYORGA-818: a 10 s working clip on another task of the same work product, after the final.
    const other = (await (await ctx.request("POST", `${base()}/tasks`, { title: "Check the loop seam", workProductId: short.workProduct.id, assignee: { kind: "agent", id: short.editorId } })).json()) as { id: string };
    await writeFile(join(agentWorkDir({ instanceDir, companyId, taskId: short.task.id }), "loop-seam-sample.mp4"), Buffer.from("clip"));
    const attached = await ctx.request("POST", `/api/v1/agents/me/tasks/${other.id}/attachments`, { path: "loop-seam-sample.mp4" }, short.key);
    expect(attached.status, await attached.clone().text()).toBe(201);
    await short.upload("loop-seam-sample-d14.mp4");
    expect(await shown(short.workProduct.id)).toEqual({ card: final.id, versions: [final.id, null] });

    await short.version("Script v1, with a new title");
    expect(await shown(short.workProduct.id)).toEqual({ card: final.id, versions: [final.id, final.id, null] });

    const rerender = await short.final("final-v5.mp4", "Script v2");
    expect(await shown(short.workProduct.id)).toEqual({ card: rerender.id, versions: [rerender.id, final.id, final.id, null] });
    const afterRerender = await detailOf(short.workProduct.id);
    expect(afterRerender.deliverable?.body).toBe("Script v2");
    expect(afterRerender.fields.sha256).toBe(sha("final-v5.mp4"));
  });

  it("refuses a hand-over with the flag and no file", async () => {
    const short = await aShort();
    const res = await ctx.request("POST", "/api/v1/agents/me/artifacts", { title: "Final", body: "Script", deliverable: true }, short.key);
    expect(res.status).toBe(400);
  });

  it("gives the first version the work product's title and empty text when the final comes first", async () => {
    const short = await aShort();
    const final = await short.final("final-v1.mp4");
    expect(await shown(short.workProduct.id)).toEqual({ card: final.id, versions: [final.id] });
  });
});

describe("a request to the boss on a video work product", () => {
  it("is refused while the newest version names no file and a video is attached", async () => {
    const short = await aShort();
    await short.version("Script v1");
    await short.upload("draft-1.mp4");
    const review = await short.review();
    expect(review.status).toBe(409);
    const error = await errorOf(review);
    expect(error.code).toBe("no_media_for_version");
    expect(error.message).toBe(
      "The newest version of the deliverable names no video. Hand over the final file with hand_over, its path and deliverable: true. A file you hand over without the flag is a working file, and the boss never sees it as the deliverable. Then ask again. If another agent made the file, send the work product back to its stage with move_work_product.",
    );
    const task = (await (await ctx.request("GET", `${base()}/tasks/${short.task.id}`)).json()) as { status: string };
    expect(task.status).not.toBe("in_review");
  });

  it("goes to the boss after the final, and a later working clip does not stop it (MYORGA-818)", async () => {
    const short = await aShort();
    await short.version("Script v1");
    await short.final("final-v4.mp4");
    await short.upload("loop-seam-sample-d14.mp4");
    expect((await short.review()).status).toBe(200);
  });

  it("goes to the boss after a change to the text only, with no new upload", async () => {
    const short = await aShort();
    await short.final("final-v2.mp4");
    await short.version("Final from script v2, with a new title");
    expect((await short.review()).status).toBe(200);
  });

  it("asks nothing of a work product that holds no video", async () => {
    const short = await aShort();
    await short.version("Script v1");
    expect((await short.review()).status).toBe(200);
  });

  it("does not check a plain request_approval, such as a purchase", async () => {
    const short = await aShort();
    await short.upload("draft-1.mp4");
    expect((await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Buy a music licence" }, short.key)).status).toBe(201);
  });

  it("refuses the done a rule holds for the boss until the final is handed over", async () => {
    const short = await aShort({ rule: true });
    await short.version("Final from script v3");
    await short.upload("draft-1.mp4");
    const refused = await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe("no_media_for_version");

    await short.final("final-v3.mp4");
    const held = await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    expect(held.status).toBe(409);
    expect(((await held.json()) as { error: { details: { requestId?: string } } }).error.details.requestId).toBeTruthy();
  });

  it("refuses an agent's move into the last stage until the final is handed over", async () => {
    const short = await aShort({ stages: true });
    await short.version("Script v1");
    await short.upload("draft-1.mp4");
    const move = () => ctx.request("POST", `/api/v1/agents/me/work-products/${short.workProduct.id}/move`, { stageKey: "out" }, short.key);
    const refused = await move();
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe("no_media_for_version");
    await short.final("final-v3.mp4");
    expect((await move()).status).toBe(200);
  });
});

describe("the boss's approval of a version", () => {
  const pendingOf = async (taskId: string) => {
    const items = ((await (await ctx.request("GET", `${base()}/tasks/${taskId}/interactions`)).json()) as { items: Array<{ id: string; status: string; payload: { revisionId?: string; requestAttemptId?: string } }> }).items;
    return items.find((item) => item.status === "pending")!;
  };
  const accept = (id: string, body: Record<string, unknown> = {}) => ctx.request("POST", `${base()}/interactions/${id}/accept`, body);

  it.each([["file", "brief.pdf"], ["audio", "brief.mp3"]] as const)("approves the exact %s asset the boss reviewed", async (finalFile, filename) => {
    const work = await aShort({ finalFile, rule: true });
    const first = await work.final(filename);
    expect((await ctx.request("PATCH", `${base()}/tasks/${work.task.id}`, { status: "done" }, work.key)).status).toBe(409);
    const request = await pendingOf(work.task.id);
    const newest = (await detailOf(work.workProduct.id)).deliverable!.revisions[0]!;
    expect((await accept(request.id, { shownRevision: newest.id })).status).toBe(200);
    expect((await detailOf(work.workProduct.id)).approved).toMatchObject({ revisionId: newest.id, mediaArtifactId: first.id });
    const guard = createPublishFileGuard({ db: ctx.db, attachments: ctx.services.attachments, instanceDir });
    const caller = { agentId: work.editorId, taskId: work.task.id, runId: work.runId };
    const file = join(agentWorkDir({ instanceDir, companyId, taskId: work.task.id }), filename);
    expect(await guard(companyId, caller, { paths: [file] })).toEqual([file]);
    const product = await ctx.services.workProducts.get(companyId, work.workProduct.id);
    await ctx.services.documents.revise(companyId, product.deliverable!.documentId, {
      baseRevisionId: newest.id, body: "Revised deliverable description",
    }, { kind: "user", id: ctx.operator.id });
    await expect(guard(companyId, caller, { paths: [file] })).rejects.toThrow("not the file the boss approved");
  });

  it("names the version it shows, and records that version on approve", async () => {
    const short = await aShort({ rule: true });
    await short.final("final-v4.mp4", "Script v1");
    expect((await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key)).status).toBe(409);
    const newest = (await detailOf(short.workProduct.id)).deliverable!.revisions[0]!;
    const request = await pendingOf(short.task.id);
    expect(request.payload.revisionId).toBe(newest.id);
    const res = await accept(request.id, { shownRevision: newest.id });
    expect(res.status, await res.clone().text()).toBe(200);
    const approved = (await detailOf(short.workProduct.id)).approved;
    expect(approved).toMatchObject({ revisionId: newest.id, mediaArtifactId: newest.mediaArtifactId });
    expect(approved?.assetId).toBeTruthy();
  });

  it("never approves version N when version N+1 exists: it says so, names the newest, and asks again", async () => {
    const short = await aShort();
    await short.final("final-v4.mp4", "Script v1");
    expect((await short.review()).status).toBe(200);
    const asked = (await detailOf(short.workProduct.id)).deliverable!.revisions[0]!;
    const request = await pendingOf(short.task.id);
    const rerender = await short.final("final-v5.mp4");
    const newest = (await detailOf(short.workProduct.id)).deliverable!.revisions[0]!;
    expect(newest.mediaArtifactId).toBe(rerender.id);

    for (const body of [{}, { shownRevision: asked.id }]) {
      const refused = await accept(request.id, body);
      expect(refused.status).toBe(409);
      expect((await errorOf(refused)).code).toBe("deliverable_changed");
    }
    expect((await detailOf(short.workProduct.id)).approved).toBeNull();
    const task = (await (await ctx.request("GET", `${base()}/tasks/${short.task.id}`)).json()) as { status: string };
    expect(task.status).toBe("in_review");
    // The new version gets its own attempt before the owner can authorize it.
    expect((await pendingOf(short.task.id)).payload.revisionId).toBe(asked.id);
    expect((await short.review()).status).toBe(200);
    const next = await pendingOf(short.task.id);
    expect((await accept(next.id, { shownRevision: newest.id, shownAttemptId: next.payload.requestAttemptId })).status).toBe(200);
    // This editorial review approves that version for the task. Delivery has its own decision.
    expect((await detailOf(short.workProduct.id)).approved).toBeNull();
  });

  it("an approval and a new version at once never deadlock: the approval succeeds or names the newer version", async () => {
    for (let round = 0; round < 6; round += 1) {
      await ctx.reset();
      companyId = (await createCompany(ctx)).id;
      const short = await aShort();
      await short.final("final-v4.mp4", "Script v1");
      expect((await short.review()).status).toBe(200);
      const asked = (await detailOf(short.workProduct.id)).deliverable!.revisions[0]!;
      const request = await pendingOf(short.task.id);
      await writeFile(join(agentWorkDir({ instanceDir, companyId, taskId: short.task.id }), "final-v5.mp4"), fileFixture("final-v5.mp4"));
      const [approval, write] = await Promise.all([
        accept(request.id, { shownRevision: asked.id }),
        ctx.request("POST", "/api/v1/agents/me/artifacts", { ...await deliverableBase(ctx, short.key), title: "final-v5.mp4", path: "final-v5.mp4", deliverable: true, note: "A re-render" }, short.key),
      ]);
      const bodies = [await approval.clone().text(), await write.clone().text()];
      // The server answers a 40P01 with a 409 and the code `conflict`.
      for (const body of bodies) expect(body).not.toContain('"code":"conflict"');
      expect(write.status, bodies[1]).toBeLessThan(500);
      if (approval.status !== 200) {
        expect(approval.status, bodies[0]).toBe(409);
        expect((await errorOf(approval)).code).toBe("deliverable_changed");
      }
    }
  }, 60_000);
});

describe("the sign-off of a video work product", () => {
  const moveOut = (short: Awaited<ReturnType<typeof aShort>>, as: "agent" | "person") =>
    as === "agent" ? ctx.request("POST", `/api/v1/agents/me/work-products/${short.workProduct.id}/move`, { stageKey: "out" }, short.key) : ctx.request("POST", `${base()}/work-products/${short.workProduct.id}/move`, { stageKey: "out" });

  it("refuses a move into the last stage while the newest version names no file, even with nothing attached", async () => {
    const short = await aShort({ stages: true });
    await short.version("Script v1");
    for (const as of ["agent", "person"] as const) {
      const refused = await moveOut(short, as);
      expect(refused.status, as).toBe(409);
      expect((await errorOf(refused)).code).toBe("no_media_for_version");
    }
  });

  it("records the newest version as approved on an agent's move into the last stage", async () => {
    const short = await aShort({ stages: true });
    await short.final("final-v4.mp4", "Script v1");
    expect((await moveOut(short, "agent")).status).toBe(200);
    const detail = await detailOf(short.workProduct.id);
    expect(detail.approved?.revisionId).toBe(detail.deliverable!.revisions[0]!.id);
  });

  it("records the newest version as approved on the boss's own move into the last stage", async () => {
    const short = await aShort({ stages: true });
    await short.final("final-v4.mp4", "Script v1");
    expect((await moveOut(short, "person")).status).toBe(200);
    const detail = await detailOf(short.workProduct.id);
    expect(detail.approved?.revisionId).toBe(detail.deliverable!.revisions[0]!.id);
  });

  for (const rule of [false, "sample"] as const) {
    it(`records the newest version as approved on a done that sends it out, ${rule ? "with a rule that samples" : "with no rule"}`, async () => {
      const short = await aShort({ stages: true, rule });
      await short.final("final-v4.mp4", "Script v1");
      const done = await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
      expect(done.status, await done.clone().text()).toBe(200);
      const detail = await detailOf(short.workProduct.id);
      expect(detail.approved?.revisionId).toBe(detail.deliverable!.revisions[0]!.id);
    });
  }

  it("refuses the done of a rule's hold while the newest version names no file, whatever else is attached", async () => {
    const short = await aShort({ rule: true });
    await short.version("Final from script v3");
    await short.upload("cover.png");
    const refused = await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe("no_media_for_version");
  });
});

describe("a request after the boss asked for a change", () => {
  const pendingOf = async (taskId: string) => ((await (await ctx.request("GET", `${base()}/tasks/${taskId}/interactions`)).json()) as { items: Array<{ id: string; status: string }> }).items.find((item) => item.status === "pending")!;
  const askForChange = async (short: Awaited<ReturnType<typeof aShort>>) => {
    expect((await short.review()).status).toBe(200);
    const request = await pendingOf(short.task.id);
    const res = await ctx.request("POST", `${base()}/interactions/${request.id}/request-change`, { note: "Cut the line about the price." });
    expect(res.status, await res.clone().text()).toBe(200);
    const [thread] = await ctx.db.select().from(requestThreads).where(eq(requestThreads.sourceTaskId, short.task.id));
    return { threadId: thread!.id, expectedAttemptId: thread!.handoff!.attemptId, expectedOwnerMessageId: thread!.handoff!.ownerMessageId };
  };

  /** MYORGA-801: the person asked for a change. The Editor wrote new text, forgot the file, and asked again. */
  it("is refused when the newest version names the same file, and says what to do", async () => {
    const short = await aShort();
    await short.final("final-v4.mp4", "Script v1");
    const handoff = await askForChange(short);
    await short.version("Script v2, with the line cut");
    const again = await short.review(handoff);
    expect(again.status).toBe(409);
    const error = await errorOf(again);
    expect(error.code).toBe("same_file_after_change");
    expect(error.message).toBe(
      "The boss asked for a change on version 1. The newest version names the same file. Hand over the new file with hand_over, its path and deliverable: true. If you changed only the text, write the version with write_deliverable and sameFile: true. Then ask again.",
    );
  });

  it("goes to the boss after a new file is handed over with the flag", async () => {
    const short = await aShort();
    await short.final("final-v4.mp4", "Script v1");
    const handoff = await askForChange(short);
    await short.final("final-v5.mp4", "Script v2, with the line cut");
    expect((await short.review(handoff)).status).toBe(200);
  });

  it("goes to the boss after a change of text only that says sameFile: true", async () => {
    const short = await aShort();
    await short.final("final-v4.mp4", "Script v1");
    const handoff = await askForChange(short);
    await short.version("Script v1, with a new title", { sameFile: true });
    expect((await short.review(handoff)).status).toBe(200);
  });
});

describe("a restore of an older version", () => {
  it("gives the new version the file of the version it restores", async () => {
    const short = await aShort();
    const first = await short.final("final-v4.mp4", "Script v1");
    const second = await short.final("final-v5.mp4", "Script v2");
    const before = await detailOf(short.workProduct.id);
    expect(before.deliverable!.revisions.map((revision) => revision.mediaArtifactId)).toEqual([second.id, first.id]);
    const documentId = (before as unknown as { deliverable: { documentId: string } }).deliverable.documentId;
    const restored = await ctx.request("POST", `${base()}/documents/${documentId}/revisions/1/restore?baseRevisionId=${(await deliverableBase(ctx, short.key)).baseRevisionId}`);
    expect(restored.status, await restored.clone().text()).toBe(200);
    expect((await shown(short.workProduct.id)).versions).toEqual([first.id, second.id, first.id]);
  });
});

/**
 * Only a type that declares its media gets the pointer rule. A memo, an article and a text post have an optional file
 * field and no declared media. Each goes to its last stage with no file.
 */
describe("a type that declares no media", () => {
  const flows: Array<[string, Solution, string]> = [
    ["an investment memo goes to Passed", LOOK_FOR_INVESTMENT_OPPORTUNITIES, "passed"],
    ["an investment memo goes to Decided", LOOK_FOR_INVESTMENT_OPPORTUNITIES, "decided"],
    ["an article goes to Published", PUBLISH_LONG_FORM_CONTENT, "published"],
    ["a text post goes to Posted", DISTRIBUTE_CONTENT_ON_SOCIAL, "posted"],
  ];
  for (const [name, solution, last] of flows) {
    it(`${name} with no file`, async () => {
      const type = typesOf(solution).find((entry) => entry.key === lifecycleTypeKeyOf(solution))!;
      expect(type.fields.some((field) => field.kind === "file")).toBe(true);
      expect(type.deliverableMedia).toBeNull();
      const team = await createTeam(ctx, companyId, { name: "Work", slug: "work" });
      const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Work", slug: "work", deliverableTypes: [type] });
      const typeId = fn.deliverableTypes[0]!.id;
      await stagesForType(ctx, companyId, typeId, [{ key: "work", name: "Work" }, { key: last, name: last }]);
      const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId, title: "One", fields: Object.fromEntries(type.fields.filter((field) => field.required).map((field) => [field.name, field.kind === "number" ? 1 : "x"])) });
      await ctx.services.documents.create(companyId, { ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: "One", body: "The text." }, { kind: "user", id: ctx.operator.id });
      const moved = await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: last });
      expect(moved.status, await moved.clone().text()).toBe(200);
    });
  }

  it("is the rule only for the video of the YouTube channel", () => {
    const declared = typesOf(RUN_A_YOUTUBE_CHANNEL).filter((type) => type.deliverableMedia !== null);
    expect(declared.map((type) => [type.key, type.deliverableMedia])).toEqual([["short-video", "video"]]);
  });
});

describe("a send-out the boss sent back", () => {
  const openTaskOf = async (workProductId: string, not: readonly string[]) => {
    const detail = (await (await ctx.request("GET", `${base()}/work-products/${workProductId}`)).json()) as { tasks: { items: Array<{ id: string; status: string }> } };
    return detail.tasks.items.find((task) => !not.includes(task.id) && task.status !== "cancelled" && task.status !== "done")!;
  };
  const done = (taskId: string, key: ReturnType<typeof boundAgent>) => ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "done" }, key);

  /** MYORGA-801: the change on a send-out cancels its task. The next request comes from a new sign-off task. */
  it("refuses the next request from a new task with the same file, and passes it with sameFile", async () => {
    const short = await aShort({ rule: true, signOff: true });
    const runOn = async (taskId: string) => boundAgent(short.token, (await startRun(ctx, companyId, short.editorId, taskId)).id);
    await short.final("final-v4.mp4", "Script v1");
    await writeNextTask(ctx, short.key, short.workProduct.id, "sign-off");
    expect((await done(short.task.id, short.key)).status).toBe(200);
    const signOff = await openTaskOf(short.workProduct.id, [short.task.id]);
    const first = await runOn(signOff.id);
    const held = await done(signOff.id, first);
    expect(held.status).toBe(409);
    const heldError = (await held.json()) as { error: { code: string; details: { requestId: string } } };
    expect(heldError.error.code).toBe("held");
    const changed = await ctx.request("POST", `${base()}/interactions/${heldError.error.details.requestId}/request-change`, { note: "Cut the line about the price." });
    expect(changed.status, await changed.clone().text()).toBe(200);
    expect(((await (await ctx.request("GET", `${base()}/tasks/${signOff.id}`)).json()) as { status: string }).status).toBe("cancelled");

    // The Editor rebuilds, writes new text, forgets the file, and asks again from a new sign-off task.
    const rebuild = await openTaskOf(short.workProduct.id, [short.task.id, signOff.id]);
    const second = await runOn(rebuild.id);
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { ...await deliverableBase(ctx, second), body: "Script v2, with the line cut", note: "Cut the line." }, second)).status).toBe(200);
    await writeNextTask(ctx, second, short.workProduct.id, "sign-off");
    expect((await done(rebuild.id, second)).status).toBe(200);
    const again = await openTaskOf(short.workProduct.id, [short.task.id, signOff.id, rebuild.id]);
    const third = await runOn(again.id);
    const refused = await done(again.id, third);
    expect(refused.status).toBe(409);
    const error = await errorOf(refused);
    expect(error.code).toBe("same_file_after_change");
    expect(error.message).toContain("The boss asked for a change on version 1.");

    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { ...await deliverableBase(ctx, third), body: "Script v2, with the line cut", note: "Cut the line. The file stays.", sameFile: true }, third)).status).toBe(200);
    const asked = await done(again.id, third);
    expect(asked.status).toBe(409);
    expect((await errorOf(asked)).code).toBe("held");
    const now = (await detailOf(short.workProduct.id)) as unknown as { deliverable: { revisions: Array<{ number: number; sameFileAs: number | null }> } };
    expect(now.deliverable.revisions[0]).toMatchObject({ number: 3, sameFileAs: 1 });
    expect(now.deliverable.revisions[1]).toMatchObject({ number: 2, sameFileAs: null });
  });
});

/**
 * 2026-11-22: a version written before migration 0092 names no file. Every Short of the live team showed as text,
 * and the team page lost its videos. Migration 0102 gives the current version the newest file, as the card played it.
 */
describe("migration 0102 on a version written before the one-file rule", () => {
  const migration = readFileSync(join(__dirname, "../../../../packages/db/migrations/0102_old_versions_name_their_file.sql"), "utf8");

  it("names the newest video on the current version, and the card plays it", async () => {
    const short = await aShort();
    await short.version("Script.");
    await short.upload("cut-1.mp4");
    const newest = await short.upload("cut-2.mp4");
    expect((await shown(short.workProduct.id)).card).toBeNull();

    await ctx.db.execute(sql.raw(migration));

    const after = await shown(short.workProduct.id);
    expect(after.card).toBe(newest.id);
    expect(after.versions[0]).toBe(newest.id);
  });

  it("leaves a version that already names its file", async () => {
    const short = await aShort();
    const final = await short.final("final.mp4", "Script.");
    await short.upload("clip.mp4");

    await ctx.db.execute(sql.raw(migration));

    expect((await shown(short.workProduct.id)).card).toBe(final.id);
  });

  it("names no file on a work product that holds no video", async () => {
    const short = await aShort();
    await short.version("Script only.");

    await ctx.db.execute(sql.raw(migration));

    expect((await shown(short.workProduct.id)).card).toBeNull();
  });
});

describe("the version shown in an inbox publishing review", () => {
  it("restores one approval after the editor answers which voice was used", async () => {
    const short = await aShort({ rule: true });
    const actor = { companyId, userId: ctx.operator.id, role: "owner" as const };
    const voiceQuestion = "At 0:06 and 0:42, which narration voice did you use?";
    await short.final("voice-cut.mp4", "Same cut using two voices.");
    await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    const [entry] = await ctx.services.requestThreadReads.list(actor);
    const read = async () => (await ctx.services.requestThreadReads.detail(actor, entry!.id))!;
    const first = await read();
    await finishRun(ctx, short.runId);
    const repairWakes = async () => (await wakesFor(ctx, companyId, short.editorId)).filter(({ status, payload }) =>
      ["pending", "deferred", "claimed"].includes(status) && payload.reviewRecovery);
    const reply = () => ctx.services.requestThreadMutations.replyToRequest(first.id, {
      deliveryKey: newId(), body: voiceQuestion, expectedAttemptId: first.currentAttemptId,
    }, actor);

    await ctx.runtime.supervisor.sweep();
    expect(await repairWakes()).toHaveLength(0);
    const receipt = await reply();
    await ctx.runtime.supervisor.sweep();
    expect(await repairWakes()).toHaveLength(0);

    ctx.fakeAdapter.behave({ sleepMs: 60_000, noComment: true });
    await ctx.runtime.tick();
    try {
      const answerCall = () => ctx.fakeAdapter.calls.find(({ prompt }) => prompt.includes(voiceQuestion));
      await expect.poll(answerCall).toBeDefined();
      const answerRun = answerCall()!;
      await ctx.runtime.supervisor.sweep();
      expect(await repairWakes()).toHaveLength(0);
      const answer = await ctx.request("POST", `/api/v1/agents/me/request-threads/${first.id}/messages`, {
        subject: first.subject, body: "The opening uses the lower voice. The ending uses the original recording.", deliveryKey: newId(),
      }, boundAgent(answerRun.env.FLYWHEEL_API_KEY!, answerRun.runId));
      expect(answer.status, await answer.clone().text()).toBe(201);
    } finally {
      await ctx.fakeAdapter.releaseAll();
      await ctx.runtime.drain();
    }

    const quiet = new Date(Date.now() + 16 * 60_000);
    await Promise.all([ctx.runtime.supervisor.sweep(quiet), ctx.runtime.supervisor.sweep(quiet)]);
    expect(await repairWakes()).toMatchObject([{
      taskId: short.task.id, status: "pending", payload: {
        reviewRecovery: { threadId: first.id, revisionId: first.messages[0]!.review!.revisionId, lastReply: voiceQuestion },
      },
    }]);
    expect(await read()).toMatchObject({ currentAttemptId: null, needsAction: false });
    await ctx.runtime.tick();
    try {
      const repairCall = () => ctx.fakeAdapter.calls.find(({ prompt }) => prompt.includes("## Missing review approval"));
      await expect.poll(repairCall).toBeDefined();
      const repair = repairCall()!;
      expect(repair.prompt).toContain(voiceQuestion);
      expect(repair.prompt).toContain(first.messages[0]!.review!.revisionId);
      expect(repair.prompt).toContain("request_review");
      const key = boundAgent(repair.env.FLYWHEEL_API_KEY!, repair.runId);
      const draft = { threadId: first.id, expectedAttemptId: first.currentAttemptId, expectedOwnerMessageId: receipt.messageId, subject: first.subject, body: "Please approve the same cut for publishing.", deliveryKey: newId() };
      const ask = () => ctx.request("POST", `/api/v1/agents/me/tasks/${short.task.id}/request-review`, { summary: draft.body,
        scope: { kind: "product_checkpoint", workProductId: short.workProduct.id, stageId: short.workProduct.stageId },
        draft: { ...draft, revisionId: first.messages[0]!.review!.revisionId } }, key);
      const responses = await Promise.all([ask(), ask()]);
      expect(responses.map(({ status }) => status), await responses[0]!.clone().text()).toEqual([200, 200]);
    } finally {
      await ctx.fakeAdapter.releaseAll();
      await ctx.runtime.drain();
    }
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 18 * 60_000));
    expect(await repairWakes()).toHaveLength(1);
    const restored = await read();
    expect(restored.currentAttemptId).not.toBe(first.currentAttemptId);
    expect(restored.needsAction).toBe(true);
    expect(restored.messages.filter(({ body }) => body === "Please approve the same cut for publishing.")).toEqual([
      expect.objectContaining({ review: expect.objectContaining({ effectKind: "send_out", revisionId: first.messages[0]!.review!.revisionId }) }),
    ]);
    expect((await detailOf(short.workProduct.id)).approved).toBeNull();
    expect(await ctx.services.requestThreadMutations.actOnRequest(first.id, {
      action: "approve", deliveryKey: newId(), attemptId: restored.currentAttemptId!,
    }, actor)).toMatchObject({ status: "accepted" });
  }, 15_000);

  it("lets delayed and taskless reply deliveries finish before restoring an approval", async () => {
    const short = await aShort({ rule: true });
    const actor = { companyId, userId: ctx.operator.id, role: "owner" as const };
    await short.final("review.mp4", "The cut.");
    await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    await finishRun(ctx, short.runId);
    ctx.fakeAdapter.behave({ noComment: true });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const [review] = await ctx.services.requestThreadReads.list(actor);
    const thread = (await ctx.services.requestThreadReads.detail(actor, review!.id))!;
    const voiceQuestion = "Which voice is this?";
    await ctx.services.requestThreadMutations.replyToRequest(thread.id, {
      deliveryKey: newId(), body: voiceQuestion, expectedAttemptId: thread.currentAttemptId,
    }, actor);
    const agentWakes = () => wakesFor(ctx, companyId, short.editorId);
    const original = (await agentWakes()).find(({ status, payload }) => status === "pending" && payload.requestThreadReplies)!;
    await ctx.db.update(agentWakeupRequests).set({ status: "refused" }).where(eq(agentWakeupRequests.id, original.id));
    const repairWakes = async () => (await agentWakes()).filter(({ payload }) => payload.reviewRecovery);
    await ctx.runtime.supervisor.sweep();
    expect(await repairWakes()).toHaveLength(0);

    await ctx.services.requestThreadMutations.retryDeliveries(new Date(Date.now() + 120_000));
    expect((await agentWakes()).find(({ status, payload }) => status === "pending" && payload.requestThreadReplies))
      .toMatchObject({ taskId: null });
    await ctx.runtime.supervisor.sweep();
    expect(await repairWakes()).toHaveLength(0);
    ctx.fakeAdapter.behave({ sleepMs: 60_000, noComment: true });
    await ctx.runtime.tick();
    try {
      await expect.poll(() => ctx.fakeAdapter.calls.some(({ prompt }) => prompt.includes(voiceQuestion))).toBe(true);
      await ctx.runtime.supervisor.sweep();
      expect(await repairWakes()).toHaveLength(0);
    } finally {
      await ctx.fakeAdapter.releaseAll();
      await ctx.runtime.drain();
    }
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 18 * 60_000));
    expect(await repairWakes()).toHaveLength(1);
  }, 15_000);

  it("adopts the current pending source when the thread has only a stale approval", async () => {
    const short = await aShort({ rule: true });
    const actor = { companyId, userId: ctx.operator.id, role: "owner" as const };
    await short.final("review.mp4", "The cut.");
    await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    const [review] = await ctx.services.requestThreadReads.list(actor);
    const thread = (await ctx.services.requestThreadReads.detail(actor, review!.id))!;
    await finishRun(ctx, short.runId);
    const receipt = await ctx.services.requestThreadMutations.replyToRequest(thread.id, {
      deliveryKey: newId(), body: "Which voice is this?", expectedAttemptId: thread.currentAttemptId,
    }, actor);
    const [previous] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, thread.source!.id));
    const [orphan] = await ctx.db.insert(taskInteractions).values({ ...previous!, id: newId(), idempotencyKey: null,
      resolvedAt: null, resolvedByKind: null, resolvedById: null, result: null, status: "pending" }).returning();
    // An older attempt still marked live cannot approve the current revision.
    const staleRevision = newId();
    await ctx.db.update(taskInteractions).set({
      status: "pending", payload: sql`jsonb_set(${taskInteractions.payload}, '{revisionId}', to_jsonb(${staleRevision}::text))`,
    }).where(eq(taskInteractions.id, thread.source!.id));
    await ctx.db.update(requestThreadAttempts).set({
      status: "open", review: sql`jsonb_set(${requestThreadAttempts.review}, '{revisionId}', to_jsonb(${staleRevision}::text))`,
    }).where(eq(requestThreadAttempts.id, thread.currentAttemptId!));
    ctx.fakeAdapter.behave({ noComment: true });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 16 * 60_000));
    expect((await wakesFor(ctx, companyId, short.editorId)).filter(({ payload }) => payload.reviewRecovery)).toHaveLength(1);
    const repair = await startRun(ctx, companyId, short.editorId, short.task.id);
    const draft = { threadId: thread.id, expectedAttemptId: thread.currentAttemptId, expectedOwnerMessageId: receipt.messageId, revisionId: thread.messages[0]!.review!.revisionId, subject: thread.subject, body: "Please approve the same cut.", deliveryKey: newId() };
    const restored = await ctx.request("POST", `/api/v1/agents/me/tasks/${short.task.id}/request-review`, { summary: draft.body, draft }, boundAgent(short.token, repair.id));
    expect(restored.status, await restored.clone().text()).toBe(200);
    expect(await ctx.services.requestThreadReads.detail(actor, thread.id)).toMatchObject({ needsAction: true, source: { id: orphan!.id } });
    expect((await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, short.task.id)))
      .filter(({ payload, status }) => status === "pending" && payload.revisionId === orphan!.payload.revisionId)
      .map(({ id }) => id)).toEqual([orphan!.id]);
    const [superseded] = await ctx.db.select().from(requestThreadAttempts).where(eq(requestThreadAttempts.id, thread.currentAttemptId!));
    expect(superseded?.status).toBe("superseded");
  }, 15_000);

  it("exhausts two recovery deliveries before notifying the team lead once", async () => {
    const short = await aShort({ rule: true });
    const actor = { companyId, userId: ctx.operator.id, role: "owner" as const };
    await short.final("review.mp4", "The cut.");
    await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    await finishRun(ctx, short.runId, { outcome: "no_progress" });
    const [review] = await ctx.services.requestThreadReads.list(actor);
    const thread = (await ctx.services.requestThreadReads.detail(actor, review!.id))!;
    const receipt = await ctx.services.requestThreadMutations.replyToRequest(thread.id, {
      deliveryKey: newId(), body: "Which voice is this?", expectedAttemptId: thread.currentAttemptId,
    }, actor);
    const run = async () => {
      ctx.fakeAdapter.behave({ noComment: true });
      await ctx.runtime.tick();
      await ctx.runtime.drain();
    };
    const recoveryWakes = async () => (await wakesFor(ctx, companyId, short.editorId)).filter(({ payload }) => payload.reviewRecovery);
    await run();
    const now = new Date(Date.now() + 16 * 60_000);
    await ctx.runtime.supervisor.sweep(now);
    await run();
    await ctx.runtime.supervisor.sweep(new Date(now.getTime() + 60_000));
    expect(await recoveryWakes()).toHaveLength(1);
    await ctx.runtime.supervisor.sweep(new Date(now.getTime() + 16 * 60_000));
    await run();
    const pageAt = new Date(now.getTime() + 32 * 60_000);
    await Promise.all([ctx.runtime.supervisor.sweep(pageAt), ctx.runtime.supervisor.sweep(pageAt)]);
    await ctx.runtime.supervisor.sweep(new Date(now.getTime() + 60 * 60_000));
    const blocked = (await ctx.db.select().from(requestThreads).where(eq(requestThreads.id, thread.id)))[0]?.handoff?.recovery;
    expect(blocked).toMatchObject({ deliveries: 2, blocked: { reason: "no_disposition" } });
    const pages = async () => (await wakesFor(ctx, companyId, short.editorId)).filter(w => w.idempotencyKey.includes("review-handoff-blocked:"));
    expect(await pages()).toHaveLength(1);
    const [page] = await pages();
    await ctx.db.update(agentWakeupRequests).set({ status: "refused" }).where(eq(agentWakeupRequests.id, page!.id));
    await ctx.runtime.supervisor.sweep(new Date(now.getTime() + 120 * 60_000));
    expect(await pages()).toHaveLength(1);
    expect((await recoveryWakes()).filter(({ reason }) => reason === "continuation")).toHaveLength(2);
    expect(await ctx.services.requestThreadReads.detail(actor, thread.id)).toMatchObject({ currentAttemptId: null });
    expect((await detailOf(short.workProduct.id)).approved).toBeNull();

    const manual = await startRun(ctx, companyId, short.editorId, short.task.id);
    const draft = { threadId: thread.id, expectedAttemptId: thread.currentAttemptId, expectedOwnerMessageId: receipt.messageId, revisionId: thread.messages[0]!.review!.revisionId, subject: thread.subject, body: "Please approve the cut.", deliveryKey: newId() };
    const restored = await ctx.request("POST", `/api/v1/agents/me/tasks/${short.task.id}/request-review`, { summary: draft.body, draft }, boundAgent(short.token, manual.id));
    expect(restored.status, await restored.clone().text()).toBe(200);
    await finishRun(ctx, manual.id);
    const current = (await ctx.services.requestThreadReads.detail(actor, thread.id))!;
    await ctx.services.requestThreadMutations.replyToRequest(thread.id, {
      deliveryKey: newId(), body: "Which voice at the end?", expectedAttemptId: current.currentAttemptId,
    }, actor);
    await run();
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 16 * 60_000));
    expect(await recoveryWakes()).toHaveLength(3);
  }, 15_000);

  it("resumes the original reviewer outside a different agent's completed revision task", async () => {
    const short = await aShort({ rule: true });
    const actor = { companyId, userId: ctx.operator.id, role: "owner" as const };
    await short.final("proposal.mp4", "A proposal to review.");
    await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    const [item] = await ctx.services.requestThreadReads.list(actor);
    const thread = (await ctx.services.requestThreadReads.detail(actor, item!.id))!;
    const question = "Which assumptions did you check?";
    const reply = await ctx.services.requestThreadMutations.replyToRequest(thread.id, {
      deliveryKey: newId(), body: question, expectedAttemptId: thread.currentAttemptId,
    }, actor);
    await finishRun(ctx, short.runId);
    const writer = await hireAgent(ctx, companyId, { role: "general", name: "Proposal writer" });
    const revision = await createTask(ctx, companyId, { title: "Revise the proposal", assignee: { kind: "agent", id: writer.id } });
    await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.id, short.task.id));
    await ctx.db.update(requestReviewObligations).set({ taskId: revision.id }).where(eq(requestReviewObligations.threadId, thread.id));
    await ctx.db.update(agentWakeupRequests).set({ status: "done", resolvedAt: new Date() }).where(eq(agentWakeupRequests.companyId, companyId));
    const recover = () => ctx.services.requestThreadMutations.retryDeliveries(new Date(Date.now() + 18 * 60_000));
    const recoveryWakes = async () => (await wakesFor(ctx, companyId, short.editorId)).filter(w => w.idempotencyKey.includes(":review-handoff:"));
    await recover();
    expect(await recoveryWakes()).toHaveLength(0);
    await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.id, revision.id));
    // A folded reply may run under a different wake key with no task attached.
    const carrier = newId();
    await ctx.db.insert(agentWakeupRequests).values({ id: carrier, companyId, agentId: short.editorId, taskId: null, reason: "manual",
      status: "claimed", idempotencyKey: newId(), payload: { requestThreadReplies: [{ threadId: thread.id, attemptId: thread.currentAttemptId, messageId: reply.messageId }] } });
    const handling = await ctx.runtime.runs.create(null, { companyId, agentId: short.editorId, taskId: null, wakeId: carrier, invocationSource: "manual", harness: "fake" });
    await recover();
    expect(await recoveryWakes()).toHaveLength(0);
    await ctx.db.update(runs).set({ status: "completed", finishedAt: new Date() }).where(eq(runs.id, handling.id));
    // Backoff for a different task of the same agent must not hold this decision.
    const unrelated = await createTask(ctx, companyId, { title: "Prepare next month's outline" });
    const backoff = await ctx.runtime.runs.create(null, { companyId, agentId: short.editorId, taskId: unrelated.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.db.update(runs).set({ status: "scheduled_retry", retryAt: new Date(Date.now() + 86400000) }).where(eq(runs.id, backoff.id));
    await recover();
    expect(await recoveryWakes()).toMatchObject([{ taskId: null, status: "pending" }]);
    ctx.fakeAdapter.behave({ noComment: true });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const [delivered] = await recoveryWakes();
    expect(ctx.fakeAdapter.calls.find(call => call.runId === delivered?.runId)?.prompt).toContain(question);
  });

  it.each(["revising", "stopped", "approved"] as const)("avoids duplicate recovery during rework and after closure for a %s review", async (state) => {
    const short = await aShort({ rule: true });
    const actor = { companyId, userId: ctx.operator.id, role: "owner" as const };
    await short.final("review.mp4", "The cut.");
    const held = await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    expect(await held.json()).toMatchObject({ error: { code: "held" } });
    const [review] = await ctx.services.requestThreadReads.list(actor);
    const thread = (await ctx.services.requestThreadReads.detail(actor, review!.id))!;
    if (state === "approved") {
      await ctx.services.requestThreadMutations.actOnRequest(thread.id, {
        action: "approve", deliveryKey: newId(), attemptId: thread.currentAttemptId!,
      }, actor);
    } else {
      await ctx.services.requestThreadMutations.replyToRequest(thread.id, {
        deliveryKey: newId(), body: "Which voice is this?", expectedAttemptId: thread.currentAttemptId,
      }, actor);
      if (state === "revising") await short.final("rework.mp4", "A new cut.");
      else await ctx.services.workProducts.stop(companyId, short.workProduct.id, { reason: "The boss stopped the concept." }, { kind: "user", id: ctx.operator.id });
    }
    await finishRun(ctx, short.runId);
    ctx.fakeAdapter.behave({ noComment: true });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const [obligation] = await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.threadId, thread.id));
    expect(obligation?.status).toBe(state === "stopped" ? "withdrawn" : state);
    await ctx.runtime.supervisor.sweep();
    const wakes = await wakesFor(ctx, companyId, short.editorId);
    if (state === "revising") expect(wakes.some(wake => wake.payload.requestThreadReplies && wake.status === "pending")).toBe(true);
    expect(wakes.filter(wake => wake.payload.reviewRecovery)).toHaveLength(0);
  });

  it("keeps concurrent completion and owner review in one conversation", async () => {
    const work = await aShort({ rule: true });
    await work.final("proposal.mp4", "The proposed cut.");
    const path = `${base()}/tasks/${work.task.id}`;
    const draft = { subject: "Review the cut", body: "Does the closing scene work for you?", deliveryKey: newId() };
    await Promise.all([
      ctx.request("PATCH", path, { status: "done" }, work.key),
      ctx.request("POST", `/api/v1/agents/me/tasks/${work.task.id}/request-review`, { summary: draft.body,
        scope: { kind: "product_checkpoint", workProductId: work.workProduct.id, stageId: work.workProduct.stageId },
        draft: { ...draft, revisionId: (await deliverableBase(ctx, work.key)).baseRevisionId } }, work.key),
      ctx.request("PATCH", path, { status: "done" }, work.key),
    ]);
    const reader = { companyId, userId: ctx.operator.id, role: "owner" as const };
    const threads = await ctx.services.requestThreadReads.list(reader);
    expect(threads).toHaveLength(1);
    const thread = await ctx.services.requestThreadReads.detail(reader, threads[0]!.id);
    expect(thread?.messages).toEqual([expect.objectContaining({ sender: expect.objectContaining({ kind: "agent" }), body: draft.body })]);
    expect(threads[0]).toMatchObject({ ownerAgentId: work.editorId, needsAction: true });
    const attempts = await ctx.db.select().from(requestThreadAttempts).where(eq(requestThreadAttempts.threadId, threads[0]!.id));
    expect(attempts.filter(attempt => attempt.status === "open")).toHaveLength(1);
  });

  it("prepares a configured preview without asking the boss until the exact version can be reviewed", async () => {
    const work = await aShort({ rule: true });
    const [stage] = await ctx.db.select().from(pipelineStages).where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.key, "build")));
    await ctx.db.update(pipelineStages).set({ review: { material: "preview", authorizationLabel: "Approve for client review" } }).where(eq(pipelineStages.id, stage!.id));
    await work.final("pitch.mp4", "The current pitch.");
    const path = `${base()}/tasks/${work.task.id}`;
    const owner = { companyId, userId: ctx.operator.id, role: "owner" as const };
    const first = await ctx.request("PATCH", path, { status: "done" }, work.key);
    expect(first.status).toBe(409);
    expect(await ctx.services.requestThreadReads.list(owner)).toHaveLength(0);
    const offer = { deliveryKey: newId(), revisionId: newId(), previewUrl: "https://preview.example.org/pitch/r1", subject: "Client pitch", body: "Is this pitch ready to send to the client for review?" };
    expect((await ctx.request("PATCH", path, { status: "done", reviewOffer: offer }, work.key)).status).toBe(409);
    expect(await ctx.services.requestThreadReads.list(owner)).toHaveLength(0);
    offer.revisionId = (await detailOf(work.workProduct.id)).deliverable!.revisions[0]!.id;
    await ctx.request("PATCH", path, { status: "done", reviewOffer: offer }, work.key);
    const [entry] = await ctx.services.requestThreadReads.list(owner);
    const detail = await ctx.services.requestThreadReads.detail(owner, entry!.id);
    expect(detail?.messages[0]).toMatchObject({ sender: { kind: "agent" }, body: offer.body,
      review: { revisionId: offer.revisionId, previewUrl: offer.previewUrl, authorizationLabel: "Approve for client review" } });
  });

  it("retains the 84-second cut and approves only the displayed 71-second cut", async () => {
    const short = await aShort({ rule: true });
    const actor = { companyId, userId: ctx.operator.id, role: "owner" as const };
    const markDone = () => ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    const list = () => ctx.services.requestThreadReads.list(actor);
    const read = async (id: string) => (await ctx.services.requestThreadReads.detail(actor, id))!;
    const firstCut = await short.final("cut-84s.mp4", "First cut, 84 seconds.");
    await markDone();
    const [entry] = await list();
    const first = await read(entry!.id);
    expect(first).toMatchObject({ needsAction: true, messages: [{ review: { mediaArtifactId: firstCut.id, effectKind: "send_out" } }] });
    const firstAttachment = first.messages[0]!.attachments[0]!;
    expect(Buffer.from(await (await ctx.request("GET", firstAttachment.contentUrl)).arrayBuffer())).toEqual(fileFixture("cut-84s.mp4"));
    const reply = await ctx.services.requestThreadMutations.replyToRequest(first.id, {
      deliveryKey: newId(), body: "Please tighten the story to 71 seconds.", expectedAttemptId: first.currentAttemptId,
    }, actor);
    const [ready] = await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.threadId, first.id));
    expect(ready?.status).toBe("revising");

    const secondCut = await short.final("cut-71s.mp4", "Revised cut, 71 seconds.");
    await short.upload("wrong-working-cut.mp4");
    expect((await read(first.id)).currentAttemptId).toBeNull();
    expect((await markDone()).status).toBe(409);
    const revisionId = (await detailOf(short.workProduct.id)).deliverable!.revisions[0]!.id;
    await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done", reviewOffer: {
      revisionId, expectedAttemptId: first.currentAttemptId, expectedOwnerMessageId: reply.messageId, threadId: first.id, deliveryKey: newId(),
      subject: first.subject, body: "I tightened the cut to 71 seconds. Does this version work for you?",
    } }, short.key);
    const second = await read(first.id);
    expect(second.currentAttemptId).not.toBeNull();
    const revised = second.messages.at(-1)!;
    expect((await ctx.request("POST", `${base()}/interactions/${second.source!.id}/accept`, {})).status).toBe(409);
    expect(revised.review).toMatchObject({ mediaArtifactId: secondCut.id, markdown: "Revised cut, 71 seconds." });
    expect(revised.attachments.map(({ filename }) => filename)).toEqual(["cut-71s.mp4"]);
    expect(Buffer.from(await (await ctx.request("GET", firstAttachment.contentUrl)).arrayBuffer())).toEqual(fileFixture("cut-84s.mp4"));
    expect(Buffer.from(await (await ctx.request("GET", revised.attachments[0]!.contentUrl)).arrayBuffer())).toEqual(fileFixture("cut-71s.mp4"));
    await expect(ctx.services.requestThreadMutations.actOnRequest(first.id, {
      action: "approve", deliveryKey: newId(), attemptId: first.currentAttemptId!,
    }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(ctx.services.requestThreadMutations.actOnRequest(second.id, {
      action: "approve", deliveryKey: newId(), attemptId: second.currentAttemptId!, input: { shownRevision: first.messages[0]!.review!.revisionId },
    }, actor)).rejects.toMatchObject({ status: 409 });
    expect(await ctx.services.requestThreadMutations.actOnRequest(second.id, {
      action: "approve", deliveryKey: newId(), attemptId: second.currentAttemptId!,
    }, actor)).toMatchObject({ status: "accepted" });
    expect((await detailOf(short.workProduct.id)).approved).toMatchObject({
      mediaArtifactId: secondCut.id, assetId: revised.review!.assetId, revisionId: revised.review!.revisionId,
    });
    const [approved] = await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.threadId, first.id));
    expect(approved?.status).toBe("approved");

  });

  it("withdraws approval after the boss stops a concept whose inbox attempt was already answered", async () => {
    const actor = { companyId, userId: ctx.operator.id, role: "owner" as const };
    const read = async (id: string) => (await ctx.services.requestThreadReads.detail(actor, id))!;
    const concept = await aShort({ rule: true });
    await concept.final("stopped-concept.mp4", "Concept under review.");
    await ctx.request("PATCH", `${base()}/tasks/${concept.task.id}`, { status: "done" }, concept.key);
    const [stoppable] = await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.workProductId, concept.workProduct.id));
    const stopThread = await read(stoppable!.threadId);
    await ctx.services.requestThreadMutations.replyToRequest(stopThread.id, {
      deliveryKey: newId(), body: "Stop this concept.", expectedAttemptId: stopThread.currentAttemptId,
    }, actor);
    await ctx.services.workProducts.stop(companyId, concept.workProduct.id, { reason: "The boss stopped the concept." }, { kind: "user", id: ctx.operator.id });
    const [withdrawn] = await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.threadId, stopThread.id));
    expect(withdrawn?.status).toBe("withdrawn");
    expect(await read(stopThread.id)).toMatchObject({ currentAttemptId: null, needsAction: false });
  });
});
