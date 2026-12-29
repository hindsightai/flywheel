import { mkdtemp, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureAgentWorkDir } from "../../src/runtime/workdir";
import { expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { SOLUTIONS } from "@hindsightai/shared";
import { agents, assets, documents, kpis, businessFunctions, deliverableTypes, tasks, newId, pipelineStages, workProductLookbacks, workProducts } from "@hindsightai/db";
import { createTestContext } from "../support/harness";
import { createCompany, boundAgent, startRun, finishRun } from "../support/fixtures";
import { deliveryAuthorization } from "../../src/services/rule-holds";
import { executionForTask } from "../../src/services/assignment-delivery";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";

it("starts every catalog entry with one reviewed assignment and preserves original delivery requirements", async () => {
  const instanceDir = await mkdtemp(join(tmpdir(), "catalog-results-"));
  const lab = await createTestContext({ instanceDir }, { runtime: "manual", databaseSuffix: "catalog_delivery" });
  try {
    const channel = lab.services.solutions.get("run-a-youtube-channel");
    expect(channel.assignmentMedia).toBe("video");
    expect(channel.startingWork.connections).toEqual([]);
    expect(channel.roles).toMatchObject([{ codeAccess: true }]);
    expect(lab.services.solutions.list().filter(item => item.name === channel.identity.name)).toHaveLength(1);
    // Keep hidden compatibility entries covered alongside separately published pilot packages.
    const entries = new Set([...Object.keys(SOLUTIONS), ...lab.services.solutions.list().map(item => item.key)]);
    for (const entry of entries) {
      const solution = lab.services.solutions.get(entry);
      const { id } = await createCompany(lab, { name: entry, slug: entry });
      const previousForm = entry === "run-a-youtube-channel";
      const want = previousForm ? "I want to make education videos about AI concepts." : solution.startingWork.asksWhatToDo ? "Prepare an equipment list." : "";
      const ask = solution.startingWork.asks.find((item) => !item.shownWhen);
      const option = ask?.field.kind === "choice" ? ask.field.options[0] : null;
      const answer = option?.key ?? "https://example.org";
      const input = {
        name: "",
        variables: {},
        want: previousForm ? "" : want,
        answers: ask ? { [ask.key]: answer } : {},
        additionalInstructions: previousForm ? want : "Internal use only.",
        team: { kind: "new", name: "Department" },
      };
      // Exercise the browser preview/apply path as well as the old direct install link.
      const previewRequest = { companyId: id, releaseId: "hindsight/run-a-youtube-channel" };
      const result = entry === channel.key
        ? await lab.request("POST", "/api/v1/solutions/apply", {
            ...previewRequest,
            previewDigest: (await lab.services.solutions.previewPackage(previewRequest)).digest,
            requestKey: "channel-preview", input,
          })
        : await lab.request("POST", "/api/v1/companies/" + id + "/solutions/" + entry + "/instantiate", input);
      expect(result.status, entry + " " + (await result.clone().text())).toBe(201);
      const made = await result.json();
      expect(made.introductionTaskId, entry).toBeTruthy();
      const mailbox = "/api/v1/companies/" + id + "/mailbox/threads";
      const thread = mailbox + "/" + made.introductionTaskId;
      const messages = async () => (await (await lab.request("GET", thread)).json()).items;
      const welcome = await messages();
      expect(welcome).toHaveLength(1);
      expect(welcome[0].body).toContain("pause");
      expect(welcome[0].body).toContain("outside Flywheel");
      if (want) expect(welcome[0].body).toContain(want);
      expect(made.agentIds, entry).toHaveLength(1);
      const [lead] = await lab.db.select().from(agents).where(eq(agents.id, made.agentIds[0]));
      const responsibility = solution.roles.find(role => role.lead)?.responsibility;
      expect(responsibility, entry).toBeTruthy();
      expect(lead!.charter, entry).toBe(responsibility);
      if (!solution.roles.find(role => role.lead)?.toolsDenied.includes("Agent"))
        expect(lead!.permissions.revokedClaims, entry).not.toContain("delegation:tasks:assign");
      expect(made.taskIds, entry).toHaveLength(1);
      const assigned = (await lab.db.select().from(tasks).where(eq(tasks.companyId, id))).filter((t) => t.assigneeKind === "agent" && !t.conversationAgentId);
      expect(assigned, entry).toHaveLength(1);
      const task = assigned[0]!;
      expect(task.identifier, entry).toBe(made.assignmentIdentifier);
      await expect(lab.services.tasks.patch(id, task.id, { assignee: null }, { kind: "user", id: lab.operator.id }))
        .rejects.toThrow(/worker/);
      if (previousForm) expect(task.description).toBe(want);
      else expect(task.description).toContain("Internal use only.");
      if (ask) expect(task.description).toContain(option?.label ?? answer);
      expect(task.description).toContain(want || solution.identity.oneLine);
      const [answers] = (await lab.db.select().from(documents).where(eq(documents.ownerId, made.pipelineId))).filter(doc => doc.key === "answers");
      const brief = (await lab.services.documents.get(id, answers!.id)).currentRevision.body;
      expect(brief, entry).not.toContain("What the lead does with the answer:");
      if (!solution.startingWork.asksWhatToDo) {
        expect(task.description, entry).toMatch(/^Internal use only\./);
        expect(task.description, entry).toContain("Catalog context");
      }
      expect(await executionForTask(lab.db, id, task.id)).toMatchObject({ phase: "owner" });
      const [fn] = await lab.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
      expect(fn?.kickoffPath).toEqual([]);
      const types = await lab.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId));
      const internal = types.filter((t) => t.completedBy === "internal_assignment");
      expect(internal, entry).toHaveLength(1);
      const stages = await lab.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, internal[0]!.pipelineId!));
      expect(stages).toHaveLength(2);
      for (const declared of solution.produces) expect(types.find((t) => t.key === declared.key)?.completedBy).toBe(declared.completedBy);
      expect((await readDashboardLifecycle(lab.db, id, made.businessFunctionId)).delivery?.identifier).toBe(task.identifier);
      const agentId = made.agentIds[0]!;
      const token = await lab.services.keys.issueForAgent(id, agentId, "test", "standing");
      const call = async (run: string, body: Record<string, unknown>) => {
        const r = await lab.request("POST", "/api/v1/agents/me/assignment-delivery", body, boundAgent(token.token, run));
        expect(r.status, entry + " " + (await r.clone().text())).toBe(200);
        return r.json();
      };
      const owner = await startRun(lab, id, agentId, task.id);
      // A lead can measure a user-defined outcome alongside any preset instruments.
      const target = "verified-resolutions";
      const response = await lab.request("POST", `/api/v1/companies/${id}/business-functions/${made.businessFunctionId}/measures`, {
        key:target, name:"Verified resolutions", unit:"count", source:"agent", timezone:"UTC", from:"Operator records",
        meaning:{question:"How many cases were verified?",subject:"function",reading:"period_total"},
        reason:"Count successful outcomes rather than work volume.",
      },boundAgent(token.token, owner.id));
      expect(response.status,entry+" "+await response.clone().text()).toBe(201);
      const metrics = await lab.db.select().from(kpis).where(eq(kpis.businessFunctionId,made.businessFunctionId));
      expect(metrics.filter(metric=>metric.key===target),entry).toHaveLength(1);
      const {id:measureId} = await response.json();
      const readAt = new Date(Date.now()-86400000).toISOString();
      await lab.services.facts.record(id, {
        measureId, taskId:null, value:7, dimensions:{}, sampleSize:null, readAt, observationKey:"verified", effectiveDate:readAt.slice(0,10),
      }, {kind:"agent",id:agentId}, "agent");
      const set = await lab.request("POST","/api/v1/agents/me/kpi-targets",{
        businessFunctionId:made.businessFunctionId, measureKey:target, target:12,
        targetBy:new Date(Date.now()+30*86400000).toISOString().slice(0,10), reason:"Improve verified results.",
      },boundAgent(token.token,owner.id));
      expect(set.status,entry+" "+await set.clone().text()).toBe(200);
      expect((await set.json()).kpi).toMatchObject({key:target,baseline:7,target:12});
      const save = {
        action: "save_work_product",
        operationId: newId(),
        baseRevisionId: null,
        key: "reference",
        title: "Reference",
        note: "First version",
        initialSpec: {
          version: 1, responsibility: {kind:"bounded" as const},
          recipient: "Operator",
          intendedUse: "Decide",
          outcome: "Verify",
          outputs: [{ key: "reference", title: "Reference", purpose: "Decide", completionCriteria: ["Readable"] }],
        },
      };
      let content: Record<string, string> = { body: "An internal reference." };
      if (solution.assignmentMedia) {
        expect(internal[0]?.deliverableMedia).toBe(solution.assignmentMedia);
        const res = await lab.request("POST", "/api/v1/agents/me/assignment-delivery", { ...save, ...content }, boundAgent(token.token, owner.id));
        expect(await res.text()).toContain("requires a video file");
        const dir = ensureAgentWorkDir({ instanceDir, companyId: id, taskId: task.id });
        await copyFile(new URL("../../../web/e2e/fixtures/inbox-original.mp4", import.meta.url), join(dir, "cut.mp4"));
        content = { path: "cut.mp4" };
      }
      const saved = await call(owner.id, { ...save, ...content });
      expect((await readDashboardLifecycle(lab.db, id, made.businessFunctionId)).delivery?.outputs).toMatchObject([
        { key: "reference", workProductId: saved.workProductId },
      ]);
      if (solution.assignmentMedia) {
        const inventory = await call(owner.id, { action: "read_delivery" });
        const file = inventory.items[0].file;
        // A revision changed outside save_work_product must still fail the review boundary.
        await lab.db.update(assets).set({ contentType: "text/plain" }).where(eq(assets.id, file.assetId));
        const refused = await lab.request("POST", "/api/v1/agents/me/assignment-delivery",
          { action: "request_delivery_review" }, boundAgent(token.token, owner.id));
        expect(refused.status).toBe(409);
        expect(await refused.text()).toContain("unreadable result");
        await lab.db.update(assets).set({ contentType: "video/mp4" }).where(eq(assets.id, file.assetId));
      }
      await call(owner.id, { action: "request_delivery_review" });
      await finishRun(lab, owner.id);
      const reviewer = await startRun(lab, id, agentId, task.id);
      const read = await call(reviewer.id, { action: "read_delivery", key: "reference" });
      if (solution.assignmentMedia) expect(read.inspection).toMatchObject({ version: 1, facts: { kind: "video", audio: "absent" } });
      else expect(read).not.toHaveProperty("inspection");
      await call(reviewer.id, { action: "record_delivery_review", reviewedKind:"bounded", decision: "accept", requirements: ["outputs"], assessment: "Checked internal reference." });
      await lab.db.transaction((tx) => lab.services.tasks.doneWithin(tx, id, task.id, "Ready", { kind: "agent", id: agentId }));
      const [product] = await lab.db.select().from(workProducts).where(eq(workProducts.id, saved.workProductId));
      const delivered = await messages();
      expect(delivered).toHaveLength(2);
      expect(delivered[1].deliveredWork).toMatchObject([{ workProductId: saved.workProductId, revisionId: saved.revisionId }]);
      expect(delivered[1].body).toContain("Reply");
      expect((await lab.request("POST", thread, { body: "Keep this style.", deliveryKey: newId() })).status).toBe(200);
      expect((await messages()).at(-1).body).toBe("Keep this style.");
      expect((await lab.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]?.status).toBe("done");
      expect(product?.typeId).toBe(internal[0]!.id);
      expect(product?.closedAt).toBeTruthy();
      expect(product?.sentOutAt).toBeNull();
      expect(product?.deliveryAuthorization).toBeNull();
      expect(product?.approvedRevisionId).toBe(saved.revisionId);
      const lookbacks = await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, saved.workProductId));
      expect(lookbacks, entry).toHaveLength(1);
      // A default hold on sending work still applies after internal acceptance.
      if (solution.produces.length > 0 && !solution.rules.some((rule) => rule.act === "send_out_deliverable")) {
        await expect(
          lab.db.transaction((tx) => deliveryAuthorization(tx, product!)),
          entry,
        ).rejects.toThrow("Review the current deliverable");
      }
      expect((await lab.services.workProducts.list(id, { library: true, limit: 10 })).items.map((i) => i.id)).toEqual([
        saved.workProductId,
      ]);
      await finishRun(lab, reviewer.id);
    }
  } finally {
    await lab.close();
    await rm(instanceDir, { recursive: true, force: true });
  }
}, 120000);

it("starts a reviewed assignment when the user selects Codex", async () => {
  const lab = await createTestContext({}, { runtime: "manual", databaseSuffix: "codex_delivery" });
  try {
    const { id } = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(id, "start-from-nothing", {
      name: "Copy desk", variables: {}, want: "Rewrite the entrance notice.",
      harness: { kind: "codex_local", model: null },
    }, { kind: "user", id: lab.operator.id });
    expect(made.assignmentIdentifier).toBeTruthy();
    expect(made.taskIds).toHaveLength(1);
    const team = await lab.db.select().from(agents).where(eq(agents.companyId, id));
    expect(team.map(agent => agent.harness?.kind)).toEqual(["codex_local"]);
  } finally {
    await lab.close();
  }
});
