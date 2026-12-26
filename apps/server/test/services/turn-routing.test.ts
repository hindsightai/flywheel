import { afterEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agentWakeupRequests as wakes, newId, tasks, taskComments, runs } from "@hindsightai/db";
import { createTestContext, type TestContext } from "../support/harness";
import { boundAgent, createCompany, createTask, finishRun, startRun } from "../support/fixtures";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";

let lab: TestContext;
afterEach(async () => {
  await lab?.fakeAdapter.releaseAll();
  await lab?.close();
});

async function setup(entry="start-from-nothing") {
  lab = await createTestContext({}, {runtime:"manual"});
  const {id} = await createCompany(lab);
  const user = {kind:"user" as const,id:lab.operator.id};
  const team = await lab.services.solutions.instantiate(id,entry,{
    name:"Field guide",want:"Plan an accessible route",variables:{},harness:{kind:"fake",model:null}
  },user);
  const a=team.taskIds[0]!, t=team.introductionTaskId!, agent=team.agentIds[0]!;
  const base="/api/v1/companies/"+id;
  const key=await lab.services.keys.issueForAgent(id,agent,"test","standing");
  const events=(task=a)=>lab.db.select().from(wakes).where(eq(wakes.taskId,task));
  const clear=async (task:string)=>lab.db.update(wakes).set({status:"done"}).where(eq(wakes.taskId,task));
  // Separate the installation wake from continuations due to the messages below.
  await clear(a);
  const owner=await startRun(lab,id,agent,a);
  await finishRun(lab,owner.id);
  const send=(deliveryKey:string,assignmentAction?:"pause"|"resume")=>lab.request("POST",base+"/mailbox/threads/"+t,
    {body:"Where is the route?",deliveryKey,assignmentAction});
  const post=async(action?:"pause"|"resume")=>{
    const turn=newId();
    const r=await send(turn,action);
    expect(r.status,await r.clone().text()).toBe(200);
    return turn;
  };
  const answer=(turnId:string,run:string,effect:"amend"|"unchanged"="unchanged",deliveryKey=newId())=>
    lab.request("POST",base+"/tasks/"+t+"/comments",{body:"North gate.",privateReply:{
      turnId,intent:"final",deliveryKey,assignmentEffect:{effect}
    }},boundAgent(key.token,run));
  const direct=()=>lab.services.tasks.addComment(id,a,{body:"Use the north gate."},user);
  const starts=async(task=a)=>(await lab.db.select().from(runs).where(eq(runs.taskId,task))).filter(r=>r.wakeId);
  const pending=async(task=a)=>(await events(task)).filter(w=>["pending","deferred"].includes(w.status));
  const tick=async(task=a)=>{
    const count=(await starts(task)).length;
    lab.fakeAdapter.behave({sleepMs:60000,noComment:true});
    await lab.runtime.tick();
    await expect.poll(async()=>(await starts(task)).length).toBe(count+1);
    await expect.poll(()=>lab.fakeAdapter.calls.filter(c=>c.env.FLYWHEEL_TASK_ID===task).length).toBe(count+1);
    return lab.fakeAdapter.calls.filter(c=>c.env.FLYWHEEL_TASK_ID===task).at(-1)!;
  };
  const row=async()=>(await lab.db.select().from(tasks).where(eq(tasks.id,a)))[0]!;
  return {id,user,team,a,t,agent,send,post,answer,direct,starts,pending,events,tick,clear,row};
}

it("binds message replay to the original action, including after a later resume",async()=>{
  const x=await setup();
  const pause=await x.post("pause");
  expect((await x.send(pause,"resume")).status).toBe(409);
  expect((await x.send(pause)).status).toBe(409);
  await x.post("resume");
  expect((await x.send(pause,"pause")).status).toBe(200);
  expect((await x.row()).status).not.toBe("blocked");
});

it.each(["amend","edit","resume","direct","agent_blocked"] as const)("routes %s behind an Inbox head before starting work",async mode=>{
  const x=await setup();
  const first=await x.post(mode==="resume"?"pause":undefined);
  const next=mode==="resume"?await x.post("resume"):mode==="amend"?await x.post():null;
  if(mode==="edit") await lab.services.tasks.patch(x.id,x.a,{description:"Include the bridge."},x.user);
  if(mode==="direct") await x.direct();
  if(mode==="agent_blocked") await lab.db.update(tasks).set({status:"blocked",blockedReasonCode:"agent_blocked"}).where(eq(tasks.id,x.a));
  expect((await x.pending()).map(w=>[w.reason,w.payload])).toEqual([]);
  const run=await x.tick(x.t);
  expect(await x.starts()).toHaveLength(0);
  const r=await x.answer(first,run.runId,mode==="amend"||mode==="agent_blocked"?"amend":"unchanged");
  expect(r.status,await r.clone().text()).toBe(201);
  if(next){
    expect((await x.pending()).map(w=>[w.reason,w.payload])).toEqual([]);
    const reply=newId();
    for(let i=0;i<2;i++) expect((await x.answer(next,run.runId,"unchanged",reply)).status).toBe(201);
  }
  expect(await x.pending()).toHaveLength(1);
  await lab.fakeAdapter.releaseAll();
  await lab.runtime.drain();
  await x.tick();
  expect(await x.starts()).toHaveLength(1);
});

it.each(["awaiting_reply","stranded"] as const)("a direct comment releases %s through admission",async reason=>{
  const x=await setup();
  await lab.db.update(tasks).set({status:"blocked",blockedReasonCode:reason}).where(eq(tasks.id,x.a));
  await x.direct();
  await x.tick();
  expect((await x.row()).blockedReasonCode).not.toBe(reason);
});

it.each(["close","remove"] as const)("waits for prerequisite %s without depending on a status sentence",async mode=>{
  const x=await setup();
  const pre=await createTask(lab,x.id,{title:"Unlock the gate"});
  const rel=await lab.services.tasks.addRelation(x.id,pre.id,{kind:"blocks",relatedTaskId:x.a},x.user);
  if(mode==="remove"){
    await lab.db.update(tasks).set({status:"blocked",blockedReasonCode:"stranded"}).where(eq(tasks.id,x.a));
    const turn=await x.post();
    const run=await x.tick(x.t);
    expect((await x.answer(turn,run.runId,"amend")).status).toBe(201);
    await lab.fakeAdapter.releaseAll();
    await lab.runtime.drain();
  }else await x.direct();
  // The legacy Inbox can independently enqueue a question_answered wake.
  // Real admission must refuse it while the prerequisite remains open.
  expect((await x.pending()).filter(w=>w.reason!=="question_answered")).toEqual([]);
  await lab.runtime.tick();
  for(let i=1;i<=4;i++) await lab.services.mail.recoverReplies(new Date(Date.now()+i*360000));
  expect(await x.starts()).toHaveLength(0);
  expect((await x.events()).some(w=>w.payload.privateReplyRecovery)).toBe(false);
  if(mode==="close") await lab.services.tasks.patch(x.id,pre.id,{status:"done"},x.user);
  else await lab.services.tasks.removeRelation(x.id,rel.id,x.user);
  await x.tick();
});

it("rejects a reviewed source without recording a disposition",async()=>{
  const x=await setup(),turn=await x.post();
  await lab.db.update(taskComments).set({mailKind:"reviewed_question"}).where(eq(taskComments.id,turn));
  const run=await x.tick(x.t);
  expect((await x.answer(turn,run.runId)).status).toBe(409);
  expect((await readDashboardLifecycle(lab.db,x.id,x.team.businessFunctionId)).delivery?.phase).toBe("responding");
});

it("a paused direct head keeps its place ahead of later Inbox messages",async()=>{
  const x=await setup();
  const pause=await x.post("pause");
  const run=await x.tick(x.t);
  expect((await x.answer(pause,run.runId)).status).toBe(201);
  await lab.fakeAdapter.releaseAll();
  await lab.runtime.drain();
  const direct=await x.direct();
  await x.post();
  for(let i=1;i<=4;i++) await lab.services.mail.recoverReplies(new Date(Date.now()+i*360000));
  expect((await x.pending()).map(w=>[w.reason,w.payload])).toEqual([]);
  expect(await x.pending(x.t)).toHaveLength(0);
  await x.post("resume");
  const active=await x.tick();
  expect(active.prompt).toContain(direct.id);
  const reply=await lab.request("POST","/api/v1/companies/"+x.id+"/tasks/"+x.a+"/comments",{
    body:"Understood.",assignmentResponse:{turnId:direct.id,assignmentEffect:{effect:"unchanged"}}
  },boundAgent(active.env.FLYWHEEL_API_KEY!,active.runId));
  expect(reply.status,await reply.clone().text()).toBe(201);
  expect(await x.pending(x.t)).toHaveLength(1);
});

it("keeps a prior human answer and rejects a new disposition",async()=>{
  const x=await setup(), turn=await x.post();
  const run=await x.tick(x.t);
  await lab.db.insert(taskComments).values({companyId:x.id,id:newId(),taskId:x.t,authorKind:"user",
    authorId:x.user.id,body:"Already answered.",replyTo:turn,mailKind:"final"});
  expect((await x.answer(turn,run.runId)).status).toBe(409);
});

it("does not replay an answer whose source link has changed",async()=>{
  const x=await setup(), turn=await x.post(), key=newId();
  const run=await x.tick(x.t);
  expect((await x.answer(turn,run.runId,"unchanged",key)).status).toBe(201);
  await lab.db.update(taskComments).set({replyTo:null}).where(eq(taskComments.id,key));
  expect((await x.answer(turn,run.runId,"unchanged",key)).status).toBe(409);
});
