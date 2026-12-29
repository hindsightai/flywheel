import { expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agents, routineRuns, documents, newId, routines, routineTriggers } from "@hindsightai/db";
import { createTestContext } from "../support/harness";
import { boundAgent, createCompany, finishRun, startRun } from "../support/fixtures";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";
import { reviewedDecisions } from "../../src/services/assignment-delivery";

it.each(["schedule","public"] as const)("pins the decision and checks the %s trigger again at close",async kind=>{
  const lab = await createTestContext({}, {databaseSuffix:"responsibility_"+kind});
  try {
    const {id} = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(id,"start-from-nothing",
      {name:"Capacity",want:"Keep the queue short",variables:{}},{kind:"user",id:lab.operator.id});
    const taskId=made.taskIds[0]!,agentId=made.agentIds[0]!;
    const key=await lab.services.keys.issueForAgent(id,agentId,"test","standing");
    const owner = await startRun(lab,id,agentId,taskId);
    const post = (body:object,run=owner.id)=>lab.request("POST","/api/v1/agents/me/assignment-delivery",body,boundAgent(key.token,run));
    const ok = async(body:object,run=owner.id)=>{
      const res=await post(body,run);
      expect(res.status,await res.clone().text()).toBe(200);
      return res.json();
    };
    const plan=await lab.request("POST","/api/v1/agents/me/plan",{businessFunctionId:made.businessFunctionId,
      baseRevisionId:null,body:"Check wait times. Change shifts if the queue stays above ten.",reason:"First decision"},boundAgent(key.token,owner.id));
    expect(plan.ok,await plan.clone().text()).toBe(true);
    const [doc]=await lab.db.select().from(documents).where(eq(documents.ownerId,made.pipelineId!)).then(rows=>rows.filter(r=>r.key==="plan"));
    const revisionId=doc!.currentRevisionId!;
    const routineId=newId(), triggerId=newId();
    await lab.db.insert(routines).values({id:routineId,companyId:id,businessFunctionId:made.businessFunctionId,
      agentId,name:"Respond to saturation",instructions:"Check the queue",taskTitle:"Check capacity"});
    await lab.db.insert(routineTriggers).values({id:triggerId,routineId,kind,companyId:id,...(kind==="schedule"?
      {schedule:{kind:"interval",everyMinutes:90},nextDueAt:new Date(Date.now()+1e6)}:{publicId:"local-test",secretHash:"hidden-test-hash",secretRotatedAt:new Date()})});
    const spec={version:1,recipient:"Ops",outcome:"Reduce the queue",intendedUse:"Staffing",outputs:[],
      responsibility:{kind:"ongoing",decision:"Keep checking occupancy",decisionRevisionId:revisionId,nextTriggerId:triggerId}};
    const set={action:"set_delivery_spec",reason:"Set scope",spec,operationId:newId(),baseRevisionId:null};
    const saved=await ok(set);
    expect((await post({...set,baseRevisionId:saved.revisionId,operationId:newId(),spec:{...spec,agentIds:[newId()],
      responsibility:{kind:"setup",requestedEndState:"Staffed"}}})).status).toBe(409);
    await ok({action:"request_delivery_review"});
    await finishRun(lab,owner.id);
    const reviewer=await startRun(lab,id,agentId,taskId);
    const read=await ok({action:"read_delivery"},reviewer.id);
    expect(read.operation.decision.revisionId).toBe(revisionId);
    expect(JSON.stringify(read)).not.toContain("hidden-test-hash");
    const accept={action:"record_delivery_review",reviewedKind:"ongoing",decision:"accept",requirements:["ongoing"],assessment:"The request is ongoing. The check is active."};
    expect((await post({...accept,reviewedKind:"setup"},reviewer.id)).status).toBe(409);
    await ok(accept,reviewer.id);
    const finish=()=>lab.db.transaction(tx=>lab.services.tasks.doneWithin(tx,id,taskId,"Started",{kind:"agent",id:agentId}));
    const toggle=(enabled:boolean)=>lab.db.update(routineTriggers).set({enabled}).where(eq(routineTriggers.id,triggerId));
    await toggle(false);
    await expect(finish()).rejects.toThrow(/trigger|review/i);
    await toggle(true);
    await lab.db.update(agents).set({pausedAt:new Date()}).where(eq(agents.id,agentId));
    await expect(finish()).rejects.toThrow();
    await lab.db.update(agents).set({pausedAt:null}).where(eq(agents.id,agentId));
    await lab.db.update(documents).set({currentRevisionId:null}).where(eq(documents.id,doc!.id));
    await expect(finish()).rejects.toThrow(/decision|review/i);
    await lab.db.update(documents).set({currentRevisionId:revisionId}).where(eq(documents.id,doc!.id));
    await finish();
    if (kind==="schedule") {
      const checkpoint = new Date(Date.now()+1_010_000);
      await lab.services.routines.sweep(checkpoint);
      await lab.services.routines.sweep(checkpoint);
      const fired = await lab.db.select().from(routineRuns).where(eq(routineRuns.routineId,routineId));
      expect(fired.map(row=>row.outcome)).toEqual(["materialised"]);
    }
    expect((await readDashboardLifecycle(lab.db,id,made.businessFunctionId)).reviewedDecision?.revisionId).toBe(revisionId);
    expect((await reviewedDecisions(lab.db,id,{assignmentIds:[taskId]})).get(taskId)?.revisionId).toBe(revisionId);
  } finally {await lab.close();}
},60000);
