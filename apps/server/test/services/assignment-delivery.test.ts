import { updateTask } from "../../src/repos/tasks";
import { SYSTEM_ACTOR } from "@hindsightai/shared";
import { it, expect, vi, beforeEach } from "vitest";
import { createTestContext } from "../support/harness";
import { createTask, createCompany, boundAgent, startRun, finishRun } from "../support/fixtures";
import { taskComments, agents, runs, routines, routineTriggers, agentWakeupRequests, businessFunctions, tasks, workProducts, newId, workProductLookbacks } from "@hindsightai/db";
import * as db from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";
import { assignmentReplies } from "../../src/repos/assignment-replies";
import { priorFindings, resultOrigin } from "../../src/services/assignment-delivery";
import { lookbackEvidence } from "../../src/services/lookback-evidence";
import { findSession } from "../../src/repos/sessions";
import { executionForTask } from "../../src/services/assignment-delivery";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import * as claude from "../../src/adapters/claude-local/args";
import { ensureAgentWorkDir } from "../../src/runtime/workdir";

const fakeClaude = fileURLToPath(new URL("../adapters/claude-local/__fixtures__/fake-claude.mjs", import.meta.url));
beforeEach(() => {
  const binary = vi.spyOn(claude, "resolveClaudeBinary").mockReturnValue(fakeClaude);
  return () => binary.mockRestore();
});

const cases = ["receipt","unchanged","amend","edit","cancel","steer","message-first","pause-first","release-first"] as const;
it.each([
  ...cases.map(effect => ({effect, olderThread:false})),
  ...(["unchanged","amend","message-first","pause-first","release-first"] as const).map(effect => ({effect, olderThread:true})),
])("serializes $effect with accepted delivery (older thread $olderThread)", async ({effect,olderThread}) => {
  const lab = await createTestContext({}, {databaseSuffix: "turn_" + effect.replace("-","_") + (olderThread ? "_rev" : "")});
  try {
    const {id} = await createCompany(lab);
    // Exercise both UUID lock orders without changing any task or comment after creation.
    let sequence = 99999999;
    const original = db.newId;
    const setup = olderThread && vi.spyOn(db, "newId").mockImplementation(() =>
      String(sequence--) + original().slice(8));
    const made = await lab.services.solutions.instantiate(id, "start-from-nothing", {
      name:"Visitor kit", want:"Give technicians a route map.", variables:{}, harness:{kind:"claude_local",model:null},
    }, {kind:"user",id:lab.operator.id}).finally(() => { if (setup) setup.mockRestore(); });
    const taskId = made.taskIds[0]!, thread = made.introductionTaskId!, agent = made.agentIds[0]!;
    expect(thread < taskId).toBe(olderThread);
    const key = await lab.services.keys.issueForAgent(id,agent,"test","standing");
    const post = (path:string, body:object, run:string) => lab.request("POST", "/api/v1/" + path,body,boundAgent(key.token,run));
    const command = async (body:object, run:string) => {
      const res = await post("agents/me/assignment-delivery",body,run);
      expect(res.status,await res.clone().text()).toBe(200);
      return res.json();
    };
    const owner = await startRun(lab,id,agent,taskId);
    const item = await command({action:"save_work_product",title:"Route",key:"map",body:"Use the north gate.",
      note:"Directions",operationId:newId(),baseRevisionId:null,initialSpec:{version:1, responsibility: {kind:"bounded" as const},outcome:"Arrival",recipient:"Visitors",
      intendedUse:"On site",outputs:[{key:"map",title:"Route",purpose:"Arrival",completionCriteria:["Entrance"]}]}},owner.id);
    const request = {action:"request_delivery_review"};
    await command(request,owner.id);
    await finishRun(lab,owner.id);
    const reviewer = await startRun(lab,id,agent,taskId);
    await command({action:"read_delivery",key:"map"},reviewer.id);
    const accept = {action:"record_delivery_review", reviewedKind:"bounded",decision:"accept",requirements:["outputs"],assessment:"Correct."};
    const finish = () => lab.db.transaction(tx => lab.services.tasks.doneWithin(tx,id,taskId,"Ready",{kind:"agent",id:agent}));
    const mailbox = "companies/"+id+"/mailbox/threads";
    const turnId = newId();
    const note = effect === "unchanged" ? "Thanks! Where can I see the work?" : "Thanks! Please change the entrance to south.";
    const message = (pause = false) => lab.request("POST","/api/v1/"+mailbox+"/"+thread,
      {body:note,deliveryKey:turnId,...(pause && {assignmentAction:"pause"})});
    // Queue both commands at a held row, observing actual lock contention
    // on separate connections before releasing the barrier.
    const race = async (first:()=>Promise<number>, second:()=>Promise<number>) => {
      const wait = (n:number) => vi.waitFor(async () => {
        const rows = await lab.sql`select pid from pg_stat_activity where datname = current_database()
          and wait_event_type = 'Lock' and cardinality(pg_blocking_pids(pid)) > 0`;
        expect(rows.length).toBeGreaterThanOrEqual(n);
      },{timeout:5000});
      const calls: Promise<number>[] = [];
      await lab.db.transaction(async tx => {
        await tx.select().from(tasks).where(eq(tasks.id,taskId)).for("update");
        calls.push(first());
        await wait(1);
        calls.push(second());
        await wait(2);
      });
      return Promise.all(calls);
    };
    const approve = async () => (await post("agents/me/assignment-delivery",accept,reviewer.id)).status;
    const reply = async () => (await message()).status;
    if (effect === "receipt") {
      await command(accept,reviewer.id);
      expect(await finish()).toBe(true);
      await finishRun(lab,reviewer.id);
      const sent = await message();
      expect(sent.status,await sent.clone().text()).toBe(200);
      await lab.services.tasks.patch(id,taskId,{status:"todo"},{kind:"user",id:lab.operator.id});
      const conversation = await startRun(lab,id,agent,thread);
      const answer = await post("companies/"+id+"/tasks/"+thread+"/comments",{
        body:"I'll change the entrance.",privateReply:{turnId,deliveryKey:newId(),intent:"final",assignmentEffect:{effect:"amend"}}
      },conversation.id);
      expect(answer.status,await answer.clone().text()).toBe(201);
      return;
    }
    if (effect === "steer") {
      const queued = await lab.request("POST","/api/v1/companies/"+id+"/tasks/"+taskId+"/queued-comments",
        {body:"The south gate is closed. Please change the route.",mode:"steer"});
      const received = await queued.json();
      expect(received.status).toBe("delivered");
      expect((await command({action:"read_delivery"},reviewer.id)).pendingTurns).toContain(received.id);
      expect(await approve()).toBe(409);
      await expect(finish()).rejects.toThrow(/pending/i);
      return;
    }
    if (effect === "cancel") {
      await command(accept,reviewer.id);
      const user={kind:"user" as const,id:lab.operator.id};
      await finishRun(lab,reviewer.id);
      await lab.services.tasks.patch(id,taskId,{status:"cancelled"},user);
      await lab.services.tasks.patch(id,taskId,{status:"todo"},user);
      expect(await executionForTask(lab.db,id,taskId)).toMatchObject({phase:"owner"});
      await expect(finish()).rejects.toThrow(/changed/i);
      return;
    }
    if (effect === "edit") {
      await expect(lab.services.tasks.patch(id,taskId,{description:"Waive the map."},
        {kind:"agent",id:agent,runId:reviewer.id})).rejects.toThrow(/requester/);
      await command(accept,reviewer.id);
      await finishRun(lab,reviewer.id);
      const queued = () => lab.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId,taskId));
      const before = (await queued()).length;
      const edit = () => lab.services.tasks.patch(id,taskId,{description:"Use the south entrance."},{kind:"user",id:lab.operator.id});
      await edit(); await edit();
      expect(await queued()).toHaveLength(before+1);
      expect(await executionForTask(lab.db,id,taskId)).toMatchObject({phase:"owner"});
      return;
    }
    if (effect === "message-first") {
      expect(await race(reply,approve)).toEqual([200,409]);
      expect((await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.companyId,id)))).toHaveLength(0);
      return;
    }
    if (effect === "pause-first" || effect === "release-first") {
      await command(accept,reviewer.id);
      const pause = async () => (await message(true)).status;
      const close = async () => finish().then(ok=>ok?200:409, (e:Error) => {
        expect(e.message).toMatch(/paused|pending/i);
        return 409;
      });
      const releasing = effect === "release-first";
      expect(await (releasing ? race(close,pause) : race(pause,close))).toEqual([200,409]);
      const [product] = await lab.db.select().from(workProducts).where(eq(workProducts.id,item.workProductId));
      expect(product!.approvedRevisionId).toBe(releasing ? item.revisionId : null);
      return;
    }
    expect(await race(approve,reply)).toEqual([200,200]);
    await expect(finish()).rejects.toThrow(/pending/i);
    expect((await readDashboardLifecycle(lab.db,id,made.businessFunctionId)).delivery?.phase).toBe("responding");
    if (effect === "unchanged") {
      await lab.db.insert(taskComments).values({companyId:id,id:newId(),taskId:thread,authorKind:SYSTEM_ACTOR.kind,
        authorId:SYSTEM_ACTOR.id,body:"No answer arrived.",mailKind:"final",replyTo:turnId});
    }
    const conversation = await startRun(lab,id,agent,thread);
    const envelope = {turnId,deliveryKey:newId(),intent:"final"};
    const answer = (privateReply:object) => post("companies/"+id+"/tasks/"+thread+"/comments",
      {body:effect === "unchanged" ? "On Home." : "I’ll change the entrance.",privateReply},conversation.id);
    expect((await answer(envelope)).status).toBe(409);
    const response = {...envelope,assignmentEffect:{effect,...(effect==="amend" && {productIds:[item.workProductId]})}};
    const sent = await answer(response);
    expect(sent.status,await sent.clone().text()).toBe(201);
    expect((await answer(response)).status).toBe(201);
    expect((await answer({...envelope,assignmentEffect:{effect:effect==="amend"?"unchanged":"amend"}})).status).toBe(409);
    await expect(lab.services.tasks.editComment(id,turnId,{body:"Replace it."})).rejects.toThrow(/follow-up/);
    await expect(lab.services.tasks.removeComment(id,turnId)).rejects.toThrow(/follow-up/);
    const preserved = effect === "unchanged";
    const home = await readDashboardLifecycle(lab.db,id,made.businessFunctionId);
    expect(home.delivery?.phase).toBe(preserved ? "accepted" : "working");
    expect(await executionForTask(lab.db,id,taskId)).toMatchObject({phase:preserved?"deliveryReview":"owner",generation:1});
    const seen = await command({action:"read_delivery"},reviewer.id);
    expect(seen.review?.status ?? null).toBe(preserved ? "accepted" : null);
    if (preserved) {
      const direct = await lab.services.tasks.addComment(id,taskId,{body:"Where is the map?"},{kind:"user",id:lab.operator.id});
      await expect(finish()).rejects.toThrow(/pending/i);
      const answer = {body:"In the visitor kit.",assignmentResponse:{turnId:direct.id,assignmentEffect:{effect:"unchanged"}}};
      const send = () => post("companies/"+id+"/tasks/"+taskId+"/comments",answer,reviewer.id);
      const first = await send();
      expect(first.status,await first.clone().text()).toBe(201);
      expect((await (await send()).json()).id).toBe((await first.json()).id);
      await expect(lab.services.tasks.removeComment(id,direct.id)).rejects.toThrow(/follow-up/);
      await finish();
    }
    else {
      await expect(finish()).rejects.toThrow(/changed/i);
      expect((await post("agents/me/assignment-delivery",request,reviewer.id)).status).toBe(409);
    }
  } finally { await lab.close(); }
}, 30000);

it("starts with zero products and resumes from the saved delivery after reopening", async () => {
  const instanceDir = await mkdtemp(join(tmpdir(), "delivery-edit-"));
  const lab = await createTestContext({ instanceDir }, { databaseSuffix: "delivery" });
  try {
    const { id } = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(
      id,
      "start-from-nothing",
      {
        name: "Field kit",
        want: "Give visiting technicians a map and a separate checklist.",
        variables: {},
      },
      { kind: "user", id: lab.operator.id },
    );
    const [task] = await lab.db.select().from(tasks).where(eq(tasks.id, made.taskIds[0]!));
    expect(task!.workProductId).toBeNull();
    expect(await lab.db.select().from(workProducts).where(eq(workProducts.companyId, id))).toEqual([]);
    expect(await executionForTask(lab.db, id, task!.id)).toMatchObject({ phase: "owner" });
    const dashboard = () => readDashboardLifecycle(lab.db, id, made.businessFunctionId);
    expect((await dashboard()).delivery).toMatchObject({ identifier: task!.identifier, outputs: [], phase: "queued" });
    const by = { kind: "agent" as const, id: made.agentIds[0]! };
    const finish = () => lab.db.transaction((tx) => lab.services.tasks.doneWithin(tx, id, task!.id, "Ready", by));
    await expect(finish()).rejects.toThrow(/delivery/i);
    const key = await lab.services.keys.issueForAgent(id, by.id, "test", "standing");
    const owner = await startRun(lab, id, by.id, task!.id);
    const send = (body: Record<string, unknown>, run = owner.id) =>
      lab.request("POST", "/api/v1/agents/me/assignment-delivery", body, boundAgent(key.token, run));
    const call = async (body: Record<string, unknown>, run = owner.id) => {
      const res = await send(body, run);
      expect(res.status, await res.clone().text()).toBe(200);
      return res.json();
    };
    const outputs = ["map", "checklist"].map((key) => ({
      key,
      title: key,
      purpose: "Carry " + key,
      completionCriteria: ["Opens separately"],
    }));
    const spec = { version: 1, responsibility: {kind:"bounded" as const}, recipient: "Technician", outcome: "Find site", intendedUse: "On arrival", outputs };
    const setup = { action: "set_delivery_spec", spec, operationId: newId(), baseRevisionId: null, reason: "Initial" };
    expect((await send({ ...setup, spec: { ...spec, outputs: [outputs[0], outputs[0]] } })).status).toBe(400);
    const draftSpec = { ...setup, operationId: newId(),
      spec: { ...spec, outputs: outputs.map(o => o.key === "map" ? { ...o, title: "Draft route" } : o) } };
    const draft = await call(draftSpec);
    const firstWrite = { action: "save_work_product", key: "map", title: "Draft route",
      note: "Draft", body: "Entrance unknown", baseRevisionId: null, operationId: newId() };
    const first = await call(firstWrite);
    // Delegated producers can rename the product independently of the document.
    const renamed = await lab.services.workProducts.patch(id, first.workProductId, { title: "Revised route" },
      { kind: "user", id: lab.operator.id });
    expect(renamed).toMatchObject({ title: "Revised route", preview: { title: "Revised route" },
      deliverable: { title: "Revised route", body: "Entrance unknown" } });
    const revised = { ...setup, baseRevisionId: draft.revisionId };
    const plan = await call(revised);
    expect((await call(revised)).revisionId).toBe(plan.revisionId);
    const save = {
      action: "save_work_product",
      key: "map",
      title: "map",
      operationId: newId(),
      baseRevisionId: first.revisionId,
      note: "Ready",
      body: "Enter north.",
    };
    const [a, b] = await Promise.all([call(save), call(save)]);
    expect(a.revisionId).toBe(b.revisionId);
    // The original key and title can become valid again. Replaying an older operation must remain read-only.
    const back = await call({ ...draftSpec, operationId: newId(), baseRevisionId: plan.revisionId });
    expect((await call(firstWrite)).revisionId).toBe(first.revisionId);
    expect(await lab.services.workProducts.get(id, a.workProductId)).toMatchObject({
      title: save.title, deliverable: { title: save.title, body: save.body },
    });
    const source = await lab.services.documents.create(id,
      { ownerKind: "task", ownerId: task!.id, title: "Source", key: "source", body: "North gate" },
      { kind: "user", id: lab.operator.id });
    const changed = await call({ ...setup, operationId: newId(), baseRevisionId: back.revisionId,
      spec: { ...spec, outputs: outputs.map(output => ({ ...output, sourceRevisionIds: [source.currentRevision.id] })) } });
    expect((await send(save)).status).toBe(409);
    const original = await call({ ...setup, operationId: newId(), baseRevisionId: changed.revisionId });
    const [product] = await lab.db.select().from(workProducts).where(eq(workProducts.id, a.workProductId));
    expect(product!.externalRef).toBeNull();
    // An external identifier must not change membership or grant editing rights.
    await lab.db.update(workProducts).set({ externalRef: "source-42" }).where(eq(workProducts.id, a.workProductId));
    await expect(lab.services.workProducts.move(id, a.workProductId, { stageKey: "done" }, { ...by, runId: owner.id })).rejects.toThrow(/finish the assignment/i);
    expect((await send({ ...save, body: "Changed" })).status).toBe(409);
    expect((await send({ ...save, operationId: newId() })).status).toBe(409);
    expect((await send({ ...save, key: "extra", operationId: newId() })).status).toBe(409);
    expect((await dashboard()).delivery?.outputs.map((o) => o.workProductId)).toEqual([a.workProductId, null]);
    const handoff = { action: "request_delivery_review" };
    expect((await send(handoff)).status).toBe(409);
    const other = await call({ ...save, baseRevisionId: null, key: "checklist", title: "checklist", body: "Bring boots.", operationId: newId() });
    expect(other.workProductId).not.toBe(a.workProductId);
    expect((await call({ action: "read_delivery" })).items).toHaveLength(2);
    const consumed = vi.spyOn(lab.services.wakes, "enqueue").mockResolvedValueOnce({ kind: "duplicate" });
    try {
      expect((await send(handoff)).status).toBe(409);
      expect((await dashboard()).delivery?.phase).not.toBe("reviewing");
    } finally {
      consumed.mockRestore();
    }
    const [requested, duplicate] = await Promise.all([call(handoff), call(handoff)]);
    expect(duplicate).toEqual(requested);
    expect((await call(handoff)).generation).toBe(requested.generation);
    expect((await dashboard()).delivery?.phase).toBe("reviewing");
    const approve = {
      action: "record_delivery_review", reviewedKind:"bounded",
      decision: "accept", requirements: ["outputs"],
      assessment: "Both open independently with actionable field information.",
    };
    expect((await send(approve)).status).toBe(409);
    await finishRun(lab, owner.id);
    const reviewer = await startRun(lab, id, by.id, task!.id);
    expect(await executionForTask(lab.db, id, task!.id)).toMatchObject({ phase: "deliveryReview" });
    expect((await send(approve, reviewer.id)).status).toBe(409);
    const rejectMap = { ...approve, decision: "changes", affectedKeys: ["map"] };
    expect((await send(rejectMap, reviewer.id)).status).toBe(409);
    expect((await send({...rejectMap,affectedKeys:undefined}, reviewer.id)).status).toBe(409);
    expect((await send({ ...setup, operationId: newId(), baseRevisionId: original.revisionId,
      spec: { ...spec, outputs: outputs.map(output => ({ ...output, completionCriteria: ["Any text"] })) } }, reviewer.id)).status).toBe(409);
    const read = (key: string) => call({ action: "read_delivery", key }, reviewer.id);
    expect((await read("map")).body).toBe("Enter north.");
    expect((await send(approve, reviewer.id)).status).toBe(409);
    await read("checklist");
    expect((await send({ ...approve, requirements: ["outputs", "team"] }, reviewer.id)).status).toBe(409);
    expect((await send({ ...approve, requirements: undefined }, reviewer.id)).status).toBe(409);
    expect((await call(approve, reviewer.id)).status).toBe("accepted");
    const queue = () => lab.db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests)
      .where(eq(agentWakeupRequests.taskId, task!.id)).orderBy(agentWakeupRequests.id);
    const before = await queue();
    expect(await call(handoff, reviewer.id)).toEqual({ generation: requested.generation, status: "accepted" });
    expect(await queue()).toEqual(before);
    const lateEdit = { ...save, operationId: newId(), baseRevisionId: a.revisionId, body: "Late edit." };
    expect((await send(lateEdit, reviewer.id)).status).toBe(409);
    await lab.db.update(tasks).set({ description: "Also include the south entrance." }).where(eq(tasks.id, task!.id));
    await expect(finish()).rejects.toThrow(/delivery changed/i);
    expect((await send(lateEdit, reviewer.id)).status).toBe(409);
    expect((await dashboard()).delivery?.phase).toBe("working");
    expect((await call({action:"read_delivery"},reviewer.id)).review).toBeNull();
    expect(await queue()).toEqual(before);
    await lab.db.update(tasks).set({ description: task!.description }).where(eq(tasks.id, task!.id));
    const [last] = await lab.db.select().from(workProducts).where(eq(workProducts.id, other.workProductId));
    await lab.db.update(workProducts).set({ stageId: null }).where(eq(workProducts.id, other.workProductId));
    await expect(finish()).rejects.toThrow(/workflow changed/i);
    expect((await lab.services.workProducts.list(id, { library: true, limit: 10 })).items).toHaveLength(0);
    expect(await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.companyId, id))).toHaveLength(0);
    await lab.db.update(workProducts).set({ stageId: last!.stageId }).where(eq(workProducts.id, other.workProductId));
    await finish();
    expect((await dashboard()).delivery).toBeUndefined();
    const published = await lab.services.workProducts.list(id, { library: true, limit: 10 });
    expect(published.items.find(i => i.id === a.workProductId)).toMatchObject({ title: save.title, preview: { title: save.title } });
    expect(published.items.map((i) => i.id).sort()).toEqual([a.workProductId, other.workProductId].sort());
    expect((await lab.services.tasks.get(id, task!.id)).results?.map((i) => i.id).sort()).toEqual(
      [a.workProductId, other.workProductId].sort(),
    );
    expect((await lab.services.workProducts.get(id, a.workProductId)).assignment?.identifier).toBe(task!.identifier);
    const cases = await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.companyId, id));
    expect(cases).toHaveLength(2);
    for (const receipt of cases) {
      const evidence = await lookbackEvidence(lab.db, receipt);
      expect(evidence.sourceRefs).toContain("task:" + task!.id);
      expect(JSON.stringify(evidence.facts)).toContain("2 verified results");
      expect(JSON.stringify(evidence.facts)).toContain(approve.assessment);
    }
    expect(await finish()).toBe(false);
    // A second correction request must not demote the author already working on the first.
    await finishRun(lab, reviewer.id);
    await lab.services.tasks.patch(id, task!.id, { status: "todo" }, by);
    const writer = await startRun(lab, id, by.id, task!.id);
    const peer = await startRun(lab, id, by.id, cases[0]!.leadTaskId!);
    await lab.services.tasks.patch(id, task!.id, { status: "todo" }, { ...by, runId: peer.id });    expect((await lab.services.tasks.get(id, task!.id)).status).toBe("in_progress");
    expect(await executionForTask(lab.db, id, task!.id)).toMatchObject({ phase: "owner" });
    const dir = ensureAgentWorkDir({ instanceDir, companyId: id, taskId: task!.id });
    // Both items cite a refreshed source. Only the map changes for the recipient.
    const refreshSpec = await call({ ...setup, operationId: newId(), baseRevisionId: original.revisionId,
      spec: { ...spec, outputs: outputs.map(output => ({ ...output, sourceRevisionIds: [source.currentRevision.id] })) } }, writer.id);
    const refreshed = await call({ ...save, key: "checklist", title: "checklist", body: "Bring boots.",
      operationId: newId(), baseRevisionId: other.revisionId }, writer.id);
    expect(refreshed.revisionId).toBe(other.revisionId);
    const edit = { ...save, body: undefined, path: "correction.md", operationId: newId(), baseRevisionId: a.revisionId };
    await writeFile(join(dir, edit.path), "Enter south.");
    const corrected = await call(edit, writer.id);
    expect((await call(edit, writer.id)).revisionId).toBe(corrected.revisionId);
    await writeFile(join(dir, edit.path), "Different content");
    expect((await send(edit, writer.id)).status).toBe(409);
    await writeFile(join(dir, edit.path), Buffer.from([0xff, 0x00]));
    expect((await send({ ...edit, operationId: newId(), baseRevisionId: corrected.revisionId }, writer.id)).status).toBe(400);
    const current = await call({ action: "read_delivery", key: edit.key }, writer.id);
    expect(current.body).toBe("Enter south.");
    expect(current.file).toBeNull();
    const pin = async () => (await lab.db.select().from(workProducts).where(eq(workProducts.id, a.workProductId)))[0]!.approvedRevisionId;
    expect(await pin()).toBe(a.revisionId);
    await expect(finish()).rejects.toThrow(/delivery changed/i);
    await call(handoff, writer.id);
    await finishRun(lab, writer.id);
    const check = await startRun(lab, id, by.id, task!.id);
    for (const item of outputs) await call({ action: "read_delivery", key: item.key }, check.id);
    expect((await send(approve, check.id)).status).toBe(409);
    const evidence = { key: "checklist", revisionId: other.revisionId, specRevisionId: refreshSpec.revisionId,
      sourceRevisionIds: [source.currentRevision.id] };
    expect((await send({ ...approve, evidenceRefresh: [{ ...evidence, revisionId: newId() }] }, check.id)).status).toBe(409);
    await call({ ...approve, evidenceRefresh: [evidence] }, check.id);
    await finish();
    expect(await pin()).toBe(corrected.revisionId);
    const firstCase = cases.find(c => c.workProductId === a.workProductId)!;
    const afterCorrection = await lookbackEvidence(lab.db, firstCase);
    expect(JSON.stringify(afterCorrection.facts)).toContain("Later correction");
    expect(afterCorrection.sourceRefs).toEqual(expect.arrayContaining(["revision:" + a.revisionId, "revision:" + corrected.revisionId]));
    const [checklist] = await lab.db.select().from(workProducts).where(eq(workProducts.id, other.workProductId));
    expect(checklist!.approvedRevisionId).toBe(refreshed.revisionId);
    expect((await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.companyId, id))).map(x => x.leadTaskId).sort())
      .toEqual(cases.map(x => x.leadTaskId).sort());
    const receipts = (await lab.db.select().from(taskComments).where(eq(taskComments.companyId, id)))
      .filter(c => c.deliveredWork).sort((a, b) => a.id.localeCompare(b.id));
    expect(receipts).toHaveLength(2);
    expect(receipts[1]!.deliveredWork).toEqual([expect.objectContaining({ workProductId: a.workProductId, revisionId: corrected.revisionId })]);
    const finding = await lab.services.documents.create(
      id,
      {
        ownerKind: "task",
        ownerId: task!.id,
        key: "lookback",
        title: "Correction",
        body: "Recheck the north entrance. The old map contradicts the site survey.",
      },
      { kind: "user", id: lab.operator.id },
    );
    await lab.db
      .update(workProductLookbacks)
      .set({ disposition: "finding", reportRevisionId: finding.currentRevision.id })
      .where(eq(workProductLookbacks.workProductId, a.workProductId));
    const prior = () => priorFindings(lab.db, id, made.businessFunctionId);
    expect(await prior()).toMatchObject([{ workProductId: a.workProductId, revisionId: finding.currentRevision.id, finding: expect.not.stringContaining("Recheck") }]);
    expect(await priorFindings(lab.db, id, newId())).toEqual([]);
    await lab.db.update(businessFunctions).set({ lookbacksEnabled: false }).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(await prior()).toEqual([]);
  } finally {
    await lab.close();
    await rm(instanceDir, { recursive: true, force: true });
  }
}, 60000);

it("hands a saved article to a fresh reviewer through the real wake queue and stops after a bounded correction", async () => {
  const lab = await createTestContext({}, { runtime: "manual", databaseSuffix: "delivery_queue" });
  try {
    const { id } = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(
      id,
      "start-from-nothing",
      {
        name: "Journal",
        want: "Write an article about the river crossing.",
        variables: {},
        harness: { kind: "fake", model: null },
      },
      { kind: "user", id: lab.operator.id },
    );
    const identity = "Own the accuracy of the field guide.";
    await lab.services.agents.patch(id, made.agentIds[0]!, { charter: identity }, { kind: "user", id: lab.operator.id });
    const start = async (n: number) => {
      lab.fakeAdapter.behave({ sleepMs: 60000, noComment: true, sessionId: "turn-" + n });
      await lab.runtime.tick();
      await expect
        .poll(() => lab.fakeAdapter.calls.filter((c) => c.env.FLYWHEEL_TASK_ID === made.taskIds[0]).length, { timeout: 3000 })
        .toBe(n);
      const run = lab.fakeAdapter.calls.filter((c) => c.env.FLYWHEEL_TASK_ID === made.taskIds[0])[n - 1]!;
      expect(run.env.FLYWHEEL_DELIVERY_RUN).toBe("1");
      expect(run.prompt).toContain("Write an article about the river crossing.");
      expect(run.systemPrompt + " " + run.prompt).toContain(n % 2 ? "Own the requested outcome" : "Identify all requirements independently");
      expect(run.systemPrompt).toContain(identity);
      expect(run.systemPrompt!.indexOf(identity)).toBeLessThan(run.systemPrompt!.indexOf(n % 2 ? "Own the requested outcome" : "Identify all requirements"));
      expect(run.systemPrompt).not.toContain(n % 2 ? "Identify all requirements" : "Own the requested outcome");
      expect(run.systemPrompt).toContain(n % 2 ? "professional examples" : "realistic situation");
      expect(run.systemPrompt).toContain(n % 2 ? "one output key per item" : "independently open");
      expect(run.systemPrompt).toContain(n % 2 ? "what changes the decision" : "strongest alternative");
      expect(run.systemPrompt).not.toContain(n % 2 ? "realistic situation" : "professional examples");
      if (n > 1) expect(run.session).toBeNull();
      return async (body: Record<string, unknown>) => {
        const r = await lab.request(
          "POST",
          "/api/v1/agents/me/assignment-delivery",
          body,
          boundAgent(run.env.FLYWHEEL_API_KEY!, run.runId),
        );
        expect(r.status, await r.clone().text()).toBe(200);
        return r.json();
      };
    };
    const end = async () => {
      await lab.fakeAdapter.releaseAll();
      await lab.runtime.drain();
    };
    let revision = null;
    for (let i = 0; i < 2; i++) {
      const owner = await start(i * 2 + 1);
      const article = await owner({
        action: "save_work_product",
        operationId: newId(),
        baseRevisionId: revision,
        key: "article",
        title: "Crossing",
        note: "Draft",
        body: i ? "Cross at the bridge by the pier." : "Cross at the bridge.",
        initialSpec: {
          version: 1, responsibility: {kind:"bounded" as const},
          recipient: "Visitor",
          outcome: "Reach shore",
          intendedUse: "Route planning",
          outputs: [{ key: "article", title: "Crossing", purpose: "Walk safely", completionCriteria: ["Directions"] }],
        },
      });
      revision = article.revisionId;
      await owner({ action: "request_delivery_review" });
      await end();
      expect(await findSession(lab.db, made.agentIds[0]!, made.taskIds[0]!)).toMatchObject({ sessionId: "turn-" + (i * 2 + 1) });
      const review = await start(i * 2 + 2);
      const state = await review({ action: "read_delivery" });
      if (i) expect(state.review.correction).toEqual({ assessment: "Missing access hours.", changedKeys: ["article"] });
      await review({ action: "read_delivery", key: "article" });
      expect((await review({ action: "record_delivery_review", reviewedKind:"bounded", decision: "changes", affectedKeys: ["article"], assessment: "Missing access hours." })).status).toBe(
        i ? "unresolved" : "changes",
      );
      await end();
      expect(await findSession(lab.db, made.agentIds[0]!, made.taskIds[0]!)).toBeNull();
    }
    const thread = await lab.db.select().from(taskComments).where(eq(taskComments.taskId, made.introductionTaskId!));
    expect(thread.filter(note => note.body.includes("Missing access hours."))).toMatchObject([{ deliveredWork: null }]);
    const history = await lab.db.select({ result: runs.result }).from(runs).where(eq(runs.taskId, made.taskIds[0]!)).orderBy(runs.createdAt);
    const records = history.map(r => r.result?.execution);
    expect(records).toMatchObject([
      { phase: "owner", generation: 0 },
      { phase: "deliveryReview", generation: 1 },
      { phase: "owner", generation: 1 },
      { phase: "deliveryReview", generation: 2 },
    ]);
    const revisionIds = records.map(record => (record as { charterRevisionId: string }).charterRevisionId);
    expect(revisionIds[0]).toBeTruthy();
    expect(new Set(revisionIds).size).toBe(1);
    await lab.runtime.tick(new Date(Date.now() + 60000));
    expect(lab.fakeAdapter.calls.filter((c) => c.env.FLYWHEEL_TASK_ID === made.taskIds[0])).toHaveLength(4);
  } finally {
    await lab.fakeAdapter.releaseAll();
    await lab.close();
  }
}, 60000);

it("reads the stored file even after the author changes the workspace copy", async () => {
  const instanceDir = await mkdtemp(join(tmpdir(), "delivery-"));
  const lab = await createTestContext({ instanceDir }, { runtime: "manual", databaseSuffix: "delivery_file" });
  try {
    const { id } = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(
      id,
      "start-from-nothing",
      { name: "Field manual", want: "Deliver a downloadable field manual.", variables: {} },
      { kind: "user", id: lab.operator.id },
    );
    const taskId = made.taskIds[0]!,
      agentId = made.agentIds[0]!;
    const dir = ensureAgentWorkDir({ instanceDir, companyId: id, taskId });
    const key = await lab.services.keys.issueForAgent(id, agentId, "test", "standing");
    const owner = await startRun(lab, id, agentId, taskId);
    const call = async (body: Record<string, unknown>, run = owner.id) => {
      const res = await lab.request("POST", "/api/v1/agents/me/assignment-delivery", body, boundAgent(key.token, run));
      expect(res.status, await res.clone().text()).toBe(200);
      return res.json();
    };
    await writeFile(join(dir, "manual.html"), "<h1>Manual</h1>");
    const save = {
      action: "save_work_product",
      operationId: newId(),
      baseRevisionId: null,
      key: "manual",
      title: "Manual",
      note: "Instructions",
      path: "manual.html",
      initialSpec: {
        version: 1, responsibility: {kind:"bounded" as const},
        recipient: "Visitor",
        outcome: "Safe arrival",
        intendedUse: "Read offline",
        outputs: [{ key: "manual", title: "Manual", purpose: "Directions", completionCriteria: ["Opens offline"] }],
      },
    };
    await writeFile(join(dir, "fake.mp4"), "not a movie");
    const malformed = await lab.request("POST", "/api/v1/agents/me/assignment-delivery",
      { ...save, path: "fake.mp4" }, boundAgent(key.token, owner.id));
    expect(malformed.status).toBe(400);
    expect(await lab.db.$count(db.assets, eq(db.assets.companyId, id))).toBe(0);
    expect(await lab.db.$count(workProducts, eq(workProducts.companyId, id))).toBe(0);
    // An extensionless filename is not evidence of a supported content type.
    await writeFile(join(dir, "txt"), "not a .txt file");
    const bare = await lab.request("POST", "/api/v1/agents/me/assignment-delivery",
      { ...save, path: "txt" }, boundAgent(key.token, owner.id));
    expect((await bare.json()).error?.message).toBe("That kind of file cannot be uploaded here");
    const result = await call(save);
    expect((await call(save)).revisionId).toBe(result.revisionId);
    await call({ action: "request_delivery_review" });
    await finishRun(lab, owner.id);
    await writeFile(join(dir, "manual.html"), "Different data");
    const reviewer = await startRun(lab, id, agentId, taskId);
    const read = await call({ action: "read_delivery", key: "manual" }, reviewer.id);
    expect(await readFile(read.path, "utf8")).toBe("<h1>Manual</h1>");
    expect(read.inspection).toMatchObject({version: 1, facts: {kind: "text", syntax: "html"}});
    await call({ action: "record_delivery_review", reviewedKind:"bounded", decision: "accept", requirements: ["outputs"], assessment: "The stored file opens." }, reviewer.id);
    await lab.db.transaction((tx) => lab.services.tasks.doneWithin(tx, id, taskId, "Ready", { kind: "agent", id: agentId }));
    expect((await lab.services.workProducts.list(id, { library: true, limit: 10 })).items.map((i) => i.id)).toEqual([result.workProductId]);
  } finally {
    await lab.close();
    await rm(instanceDir, { recursive: true, force: true });
  }
}, 60000);

// Fixtures exercise boundaries and provenance. Their prose is never sent to a live agent.
it("keeps peer revisions, sources and history separate across simulated teams", async () => {
  const lab = await createTestContext({}, { runtime: "manual", databaseSuffix: "delivery_scenarios" });
  try {
    const { id } = await createCompany(lab);
    const cases = [
      {
        name: "Competitive research",
        want: "Separate references for the four vendors.",
        keys: ["alpha", "beta", "gamma", "delta"],
        evidence: "Mock product manuals",
        updates: ["Comparison with cited alternative", "Corrected pricing caveat"],
      },
      {
        name: "SEO",
        want: "Rank the site changes.",
        keys: ["priority"],
        evidence: "Mock search export",
        updates: ["Fix missing redirects before title edits."],
      },
      {
        name: "Finance",
        want: "Reconcile spending.",
        keys: ["forecast", "variance"],
        evidence: "Mock ledger",
        updates: ["Budget 30, spent 40. Variance 10."],
      },
      {
        name: "Operations",
        want: "Report each incident with verification.",
        keys: ["event-1", "event-2"],
        evidence: "Mock PagerDuty alerts and probe logs",
        updates: ["Alert received", "Mitigation applied", "Probe failed; still unavailable", "Recovered, probe passed"],
      },
    ];
    const all: string[] = [];
    for (const scenario of cases) {
      const user = { kind: "user" as const, id: lab.operator.id };
      const made = await lab.services.solutions.instantiate(
        id,
        "start-from-nothing",
        { name: scenario.name, want: scenario.want, variables: {}, team: { kind: "new", name: scenario.name } },
        user,
      );
      const taskId = made.taskIds[0]!,
        agentId = made.agentIds[0]!;
      expect(made.taskIds).toHaveLength(1);
      const source = await lab.services.documents.create(
        id,
        { ownerKind: "task", ownerId: taskId, title: "Sources", key: "sources", body: scenario.evidence },
        user,
      );
      const key = await lab.services.keys.issueForAgent(id, agentId, "test", "standing");
      const owner = await startRun(lab, id, agentId, taskId);
      const call = async (body: Record<string, unknown>, run = owner.id) => {
        const res = await lab.request("POST", "/api/v1/agents/me/assignment-delivery", body, boundAgent(key.token, run));
        expect(res.status, await res.clone().text()).toBe(200);
        return res.json();
      };
      expect((await call({ action: "read_delivery" })).items).toEqual([]);
      const outputs = scenario.keys.map((key) => ({
        key,
        title: key,
        purpose: scenario.want,
        completionCriteria: ["Verifiable"],
        sourceRevisionIds: [source.currentRevision.id],
      }));
      await call({
        action: "set_delivery_spec",
        operationId: newId(),
        baseRevisionId: null,
        reason: "Scope",
        spec: { version: 1, responsibility: {kind:"bounded" as const}, recipient: "Operator", outcome: scenario.want, intendedUse: "Decide", outputs },
      });
      for (const output of outputs) {
        let base = null,
          product = null;
        for (const body of scenario.updates) {
          const saved = await call({
            action: "save_work_product",
            key: output.key,
            title: output.title,
            operationId: newId(),
            baseRevisionId: base,
            note: "Observation",
            body,
          });
          if (product) expect(saved.workProductId).toBe(product);
          expect(saved.revisionId).not.toBe(base);
          const duplicate = await call({action: "save_work_product", key: output.key, title: output.title,
            operationId: newId(), baseRevisionId: saved.revisionId, note: "Same evidence", body});
          expect(duplicate.revisionId).toBe(saved.revisionId);
          base = saved.revisionId;
          product = saved.workProductId;
          expect(
            (await readDashboardLifecycle(lab.db, id, made.businessFunctionId)).delivery?.outputs.find((o) => o.key === output.key)
              ?.workProductId,
          ).toBe(product);
        }
        expect(all).not.toContain(product);
        all.push(product!);
        await expect(lab.services.documents.remove(id, source.id)).rejects.toThrow(/supporting a result/i);
      }
      await call({ action: "request_delivery_review" });
      await finishRun(lab, owner.id);
      const reviewer = await startRun(lab, id, agentId, taskId);
      for (const output of outputs) {
        const read = await call({ action: "read_delivery", key: output.key }, reviewer.id);
        expect(read.body).toBe(scenario.updates.at(-1));
        const result = await lab.services.workProducts.get(id, read.workProductId);
        expect(result.assignment?.sources).toEqual([{ id: source.id, title: "Sources" }]);
        const [work] = await lab.db.select().from(workProducts).where(eq(workProducts.id,read.workProductId));
        const other = await createTask(lab,id,{ title:"Unrelated assignment",businessFunctionId:made.businessFunctionId });
        expect(await resultOrigin(lab.db,{...work!,createdByTaskId:other.id})).toBeUndefined();
      }
      await call({ action: "record_delivery_review", reviewedKind:"bounded", decision: "accept", requirements: ["outputs"], assessment: "Checked the fixture." }, reviewer.id);
      await lab.db.transaction((tx) => lab.services.tasks.doneWithin(tx, id, taskId, "Ready", { kind: "agent", id: agentId }));
      await finishRun(lab, reviewer.id);
      await expect(lab.services.tasks.remove(id, taskId, user)).rejects.toThrow(/result history/i);
      expect((await lab.services.workProducts.list(id, { library: true, limit: 50 })).items.map((i) => i.id).sort()).toEqual(
        [...all].sort(),
      );
    }
  } finally {
    await lab.close();
  }
}, 60000);

it("uses reviewed delivery for Claude and Codex and configured onboarding for HTTP and process", async () => {
  const lab = await createTestContext({}, { runtime: "manual", databaseSuffix: "delivery_default" });
  try {
    const { id } = await createCompany(lab);
    for (const kind of ["claude_local", "codex_local", "http", "process"] as const) {
      // Exercise real wake admission without depending on locally installed CLIs.
      if (kind === "claude_local" || kind === "codex_local")
        vi.spyOn(lab.services.registry.get(kind)!, "isConfigured").mockReturnValue(true);
      const made = await lab.services.solutions.instantiate(
        id,
        "start-from-nothing",
        {
          name: "Reference notes",
          want: "Prepare the shift notes.",
          variables: {},
          team: { kind: "new", name: kind },
          harness: { kind, model: null },
        },
        { kind: "user", id: lab.operator.id },
      );
      if (kind === "claude_local" || kind === "codex_local") {
        expect(made.assignmentIdentifier).toBeTruthy();
        expect(made.taskIds).toHaveLength(1);
        expect(made.agentIds).toHaveLength(1);
        const [lead] = await lab.db.select().from(agents).where(eq(agents.id, made.agentIds[0]!));
        expect(lead?.harness?.kind).toBe(kind);
        expect(made.introductionTaskId).toBeTruthy();
        const mailbox = "/api/v1/companies/" + id + "/mailbox/threads";
        const thread = mailbox + "/" + made.introductionTaskId;
        const status = async () => (await lab.db.select().from(tasks).where(eq(tasks.id, made.taskIds[0]!)))[0]?.status;
        await lab.db.update(tasks).set({blockedReasonCode:"deferred",blockedSince:new Date(),blockedReasonParams:{}})
          .where(eq(tasks.id,made.taskIds[0]!));
        const list = async () => (await (await lab.request("GET",mailbox)).json()).items.find((t:{id:string})=>t.id===made.introductionTaskId);
        expect((await list()).discussionAction).toBe("pause");
        const hold = { body: "Let’s discuss first.", deliveryKey: newId(), assignmentAction: "pause" };
        expect((await lab.request("POST", thread, hold)).status).toBe(200);
        expect(await status()).toBe("blocked");
        expect((await lab.request("POST", thread, hold)).status).toBe(200);
        const summary = (await (await lab.request("GET", mailbox)).json()).items.find((t: {id:string}) => t.id === made.introductionTaskId);
        expect(summary.discussionAction).toBe("resume");
        expect((await lab.request("POST", thread, { body: "Go ahead.", deliveryKey: newId(), assignmentAction: "resume" })).status).toBe(200);
        expect(await status()).toBe("todo");
        const mailWakes = await lab.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, made.introductionTaskId!));
        expect(mailWakes).toMatchObject([{ reason: "commented", status: "pending", payload: { commentIds: [expect.any(String), expect.any(String)] } }]);
        const replies = await assignmentReplies(lab.db, id, made.taskIds[0]!, made.agentIds[0]!);
        expect(replies.map(r => r.body)).toEqual([hold.body, "Go ahead."]);
        expect(await assignmentReplies(lab.db, id, made.taskIds[0]!, newId())).toEqual([]);
        expect(await executionForTask(lab.db, id, made.taskIds[0]!)).toMatchObject({ phase: "owner" });
      } else {
        expect(made.introductionTaskId).toBeTruthy();
        expect(made.assignmentIdentifier).toBeFalsy();
      }
    }
  } finally {
    await lab.close();
  }
}, 60000);

it("keeps a recurring service active without manufacturing work products", async () => {
  const lab = await createTestContext({}, { databaseSuffix: "service" });
  try {
    const { id } = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(
      id,
      "start-from-nothing",
      { name: "Inventory", want: "Run a weekly inventory reconciliation.", variables: {} },
      { kind: "user", id: lab.operator.id },
    );
    const agentId = made.agentIds[0]!,
      taskId = made.taskIds[0]!;
    const [lead] = await lab.db.select().from(agents).where(eq(agents.id, agentId));
    expect(lead!.permissions.revokedClaims).not.toContain("delegation:agents:create");
    const key = await lab.services.keys.issueForAgent(id, agentId, "test", "standing");
    const owner = await startRun(lab, id, agentId, taskId);
    const send = (body: Record<string, unknown>, run = owner.id) =>
      lab.request("POST", "/api/v1/agents/me/assignment-delivery", body, boundAgent(key.token, run));
    const hire = await lab.request(
      "POST",
      "/api/v1/agents/me/hires",
      { role: "general", name: "Auditor", taskId, rationale: "Own inventory audits." },
      boundAgent(key.token, owner.id),
    );
    expect(hire.status, await hire.clone().text()).toBe(201);
    const auditor = (await hire.json()).agent;
    expect((await lab.db.select().from(agents).where(eq(agents.id, auditor.id)))[0]?.teamId).toBe(made.teamId);
    const routineId = newId();
    const spec = {
      version: 1, responsibility: {kind:"setup",requestedEndState:"Configure the weekly operation"},
      outcome: "Reconcile inventory weekly",
      recipient: "Ops",
      intendedUse: "Stock control",
      outputs: [],
      agentIds: [auditor.id],
      routineIds: [routineId],
    };
    const setup = { action: "set_delivery_spec", spec, operationId: newId(), baseRevisionId: null, reason: "Ongoing" };
    expect((await send({ ...setup, spec: { ...spec, agentIds: [], routineIds: [] } })).status).toBe(400);
    const res = await send(setup);
    expect(res.status, await res.clone().text()).toBe(200);
    const request = { action: "request_delivery_review" };
    expect((await send(request)).status).toBe(409);
    await lab.db
      .insert(routines)
      .values({
        id: routineId,
        companyId: id,
        businessFunctionId: made.businessFunctionId,
        agentId: auditor.id,
        name: "Stock check",
        taskTitle: "Weekly check",
        instructions: "Reconcile stock",
      });
    expect((await send(request)).status).toBe(409);
    await lab.db
      .insert(routineTriggers)
      .values({
        id: newId(),
        companyId: id,
        routineId,
        kind: "schedule",
        schedule: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" },
        nextDueAt: new Date(Date.now() + 86400000),
      });
    await lab.db.update(routines).set({ keptKey: "managed" }).where(eq(routines.id, routineId));
    const managed = await send(request);
    expect(managed.status).toBe(409);
    expect(await managed.json()).toMatchObject({ error: {
      message: expect.stringContaining("Stock check"), details: { builtInRoutineIds: [routineId] },
    } });
    await lab.db.update(routines).set({ keptKey: null }).where(eq(routines.id, routineId));
    expect((await send(request)).status).toBe(200);
    await finishRun(lab, owner.id);
    const reviewer = await startRun(lab, id, agentId, taskId);
    const review = (requirements: string[]) =>
      send({ action: "record_delivery_review", reviewedKind:"setup", decision: "accept", requirements, assessment: "Checked weekly operation." }, reviewer.id);
    expect((await review(["routine"])).status).toBe(409);
    const current = await send({ action: "read_delivery" }, reviewer.id);
    expect(
      (
        await send(
          { ...setup, operationId: newId(), baseRevisionId: (await current.json()).revisionId, spec: { ...spec, agentIds: [] } },
          reviewer.id,
        )
      ).status,
    ).toBe(409);
    expect((await review(["routine"])).status).toBe(409);
    expect((await review(["team", "routine"])).status).toBe(200);
    const finish = () => lab.db.transaction((tx) => lab.services.tasks.doneWithin(tx, id, taskId, "Ready", { kind: "agent", id: agentId }));
    await lab.db.update(agents).set({ teamId: null }).where(eq(agents.id, auditor.id));
    await expect(finish()).rejects.toThrow(/team members/i);
    await lab.db.update(agents).set({ teamId: made.teamId }).where(eq(agents.id, auditor.id));
    await lab.db.update(routines).set({ enabled: false }).where(eq(routines.id, routineId));
    await expect(finish()).rejects.toThrow(/routine/i);
    await lab.db.update(routines).set({ enabled: true }).where(eq(routines.id, routineId));
    await finish();
    expect(await readDashboardLifecycle(lab.db, id, made.businessFunctionId)).toMatchObject({
      phase: "ongoing",
      startedWork: { kind: "task", id: taskId },
    });
    const check = await lab.services.routines.runNow(id, routineId, { kind: "user", id: lab.operator.id });
    expect(check.outcome).toBe("materialised");
    const audit = await startRun(lab, id, auditor.id, check.taskId!);
    const credential = await lab.services.keys.issueForAgent(id, auditor.id, "audit", "standing");
    const complete = await lab.request("PATCH", `/api/v1/companies/${id}/tasks/${check.taskId}`, {
      status: "done", resolution: "All recorded quantities reconcile. No discrepancies.",
    }, boundAgent(credential.token, audit.id));
    expect(complete.status, await complete.clone().text()).toBe(200);
    await finishRun(lab, audit.id);
    expect(await readDashboardLifecycle(lab.db, id, made.businessFunctionId)).toMatchObject({ phase: "ongoing" });
    expect(await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.companyId, id))).toEqual([]);
    expect(await lab.db.select().from(workProducts).where(eq(workProducts.companyId, id))).toEqual([]);
    await lab.db.update(agents).set({ teamId: null }).where(eq(agents.id, auditor.id));
    await expect(updateTask(lab.db, id, taskId, { status: "todo" })).rejects.toThrow(/worker/);
    await lab.db.update(agents).set({ teamId: made.teamId }).where(eq(agents.id, auditor.id));
    expect((await updateTask(lab.db, id, taskId, { status: "todo" }))?.status).toBe("todo");
  } finally {
    await lab.close();
  }
}, 60000);
