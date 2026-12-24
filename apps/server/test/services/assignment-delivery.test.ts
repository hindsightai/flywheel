import { it, expect } from "vitest";
import { createTestContext } from "../support/harness";
import { createCompany, boundAgent, startRun, finishRun } from "../support/fixtures";
import { tasks, workProducts, newId, workProductLookbacks } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";
import { lookbackEvidence } from "../../src/services/lookback-evidence";
import { assignmentPhase } from "../../src/repos/runs";

it("starts one task with zero products and resumes without a draft after flag rollback", async () => {
 const lab = await createTestContext({singleOwner:true,assignmentDelivery:true},{databaseSuffix:"delivery"});
 try {
  const {id} = await createCompany(lab);
  const made = await lab.services.solutions.instantiate(id,"start-from-nothing",{
    name:"Field kit",want:"Give visiting technicians a map and a separate checklist.",variables:{}
  },{kind:"user",id:lab.operator.id});
  const [task] = await lab.db.select().from(tasks).where(eq(tasks.id,made.taskIds[0]!));
  expect(task!.workProductId).toBeNull();
  expect(await lab.db.select().from(workProducts).where(eq(workProducts.companyId,id))).toEqual([]);
  expect(await assignmentPhase(lab.db,id,task!.id)).toMatchObject({kind:"owner"});
  const dashboard=()=>readDashboardLifecycle(lab.db,id,made.businessFunctionId);
  expect((await dashboard()).delivery).toMatchObject({identifier:task!.identifier,outputs:[],phase:"queued"});
  const by = {kind:"agent" as const,id:made.agentIds[0]!};
  const finish = () => lab.db.transaction(tx=>lab.services.tasks.doneWithin(tx,id,task!.id,"Ready",by));
  await expect(finish()).rejects.toThrow(/delivery/i);
  const key = await lab.services.keys.issueForAgent(id,by.id,"test","standing");
  const owner = await startRun(lab,id,by.id,task!.id);
  const send = (body:Record<string,unknown>,run=owner.id) => lab.request("POST","/api/v1/agents/me/assignment-delivery",body,boundAgent(key.token,run));
  const call = async (body:Record<string,unknown>,run=owner.id) => {
    const res=await send(body,run);
    expect(res.status,await res.clone().text()).toBe(200);
    return res.json();
  };
  const outputs=["map","checklist"].map(key=>({key,title:key,purpose:"Carry "+key,completionCriteria:["Opens separately"]}));
  const spec={version:1,recipient:"Technician",outcome:"Find site",intendedUse:"On arrival",outputs};
  const setup={action:"set_delivery_spec",spec,operationId:newId(),baseRevisionId:null,reason:"Initial"};
  expect((await send({...setup,spec:{...spec,outputs:[outputs[0],outputs[0]]}})).status).toBe(400);
  const plan=await call(setup);
  expect((await call(setup)).revisionId).toBe(plan.revisionId);
  const save={action:"save_work_product",key:"map",title:"map",operationId:newId(),baseRevisionId:null,note:"Ready",body:"Enter north."};
  const [a,b]=await Promise.all([call(save),call(save)]);
  expect(a.revisionId).toBe(b.revisionId);
  expect((await send({...save,body:"Changed"})).status).toBe(409);
  expect((await send({...save,operationId:newId()})).status).toBe(409);
  expect((await send({...save,key:"extra",operationId:newId()})).status).toBe(409);
  expect((await dashboard()).delivery?.outputs.map(o=>o.workProductId)).toEqual([a.workProductId,null]);
  const handoff={action:"request_delivery_review"};
  expect((await send(handoff)).status).toBe(409);
  const other=await call({...save,key:"checklist",title:"checklist",body:"Bring boots.",operationId:newId()});
  expect(other.workProductId).not.toBe(a.workProductId);
  expect((await call({action:"read_delivery"})).items).toHaveLength(2);
  const requested=await call(handoff);
  expect((await call(handoff)).generation).toBe(requested.generation);
  expect((await dashboard()).delivery?.phase).toBe("reviewing");
  const approve={action:"record_delivery_review",decision:"accept",assessment:"Both open independently with actionable field information."};
  expect((await send(approve)).status).toBe(409);
  await finishRun(lab,owner.id);
  const reviewer = await startRun(lab,id,by.id,task!.id);
  expect(await assignmentPhase(lab.db,id,task!.id)).toMatchObject({kind:"deliveryReview"});
  expect((await send(approve,reviewer.id)).status).toBe(409);
  const read=(key:string)=>call({action:"read_delivery",key},reviewer.id);
  expect((await read("map")).body).toBe("Enter north.");
  expect((await send(approve,reviewer.id)).status).toBe(409);
  await read("checklist");
  expect((await call(approve,reviewer.id)).status).toBe("accepted");
  await finish();
  expect((await dashboard()).delivery).toBeUndefined();
  const published=await lab.services.workProducts.list(id,{library:true,limit:10});
  expect(published.items.map(i=>i.id).sort()).toEqual([a.workProductId,other.workProductId].sort());
  expect((await lab.services.tasks.get(id,task!.id)).results?.map(i=>i.id).sort()).toEqual([a.workProductId,other.workProductId].sort());
  expect((await lab.services.workProducts.get(id,a.workProductId)).assignment?.identifier).toBe(task!.identifier);  const cases=await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.companyId,id));
  expect(cases).toHaveLength(2);
  for(const receipt of cases) {
    const evidence=await lookbackEvidence(lab.db,receipt);
    expect(evidence.sourceRefs).toContain("task:"+task!.id);
    expect(JSON.stringify(evidence.facts)).toContain("2 verified results");
    expect(JSON.stringify(evidence.facts)).toContain(approve.assessment);
  }
  expect(await finish()).toBe(false);
 } finally {await lab.close();}
},60000);
