import * as turnRepo from "../../src/repos/assignment-replies";
import { SYSTEM_ACTOR } from "@hindsightai/shared";
import { afterEach, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { agents, agentWakeupRequests as wakes, newId, tasks, taskComments, runs } from "@hindsightai/db";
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

it("exhausts a missing reply once and lets the next user message recover the original first",async()=>{
  const x=await setup();
  const turn=await x.post();
  const finish=async()=>{await lab.fakeAdapter.releaseAll();await lab.runtime.drain()};
  await x.tick(x.t);
  await finish();
  let i=0;
  const sweep=async()=>lab.services.mail.recoverReplies(new Date(Date.now()+ ++i*360000));
  const notices=async()=> (await lab.db.select().from(taskComments).where(eq(taskComments.taskId,x.t))).filter(c=>c.authorKind==="system"&&c.replyTo);
  for(let n=0;n<3;n++){
    await sweep();
    expect((await x.pending(x.t)).map(w=>w.payload.privateReplyRecovery)).toEqual([turn]);
    await x.tick(x.t);
    await finish();
  }
  await sweep();await sweep();
  expect((await notices()).map(c=>c.replyTo)).toEqual([turn]);
  expect(await x.pending(x.t)).toHaveLength(0);
  const next=await x.post();
  await x.tick(x.t);
  await finish();
  await sweep();
  expect((await x.pending(x.t)).map(w=>w.payload.privateReplyRecovery)).toEqual([next]);
  const recovery=await x.tick(x.t);
  expect(recovery.prompt).toContain(turn);
  expect(recovery.prompt.indexOf(turn)).toBeLessThan(recovery.prompt.lastIndexOf(next));
  expect((await x.answer(next,recovery.runId)).status).toBe(409);
  for(const id of [turn,next]) expect((await x.answer(id,recovery.runId)).status).toBe(201);
  await finish();
  await sweep();
  expect(await x.pending(x.t)).toHaveLength(0);
  expect(await x.starts()).toHaveLength(0);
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

it("advances past 51 ineligible direct sources without spending the recovery budget",async()=>{
  const x=await setup();
  const pre=await createTask(lab,x.id,{title:"Open the gate"});
  await lab.services.tasks.addRelation(x.id,pre.id,{kind:"blocks",relatedTaskId:x.a},x.user);
  await lab.db.insert(taskComments).values(Array.from({length:51},()=>({
    companyId:x.id,taskId:x.a,id:newId(),body:"Check the entrance",authorKind:"user" as const,authorId:x.user.id,
    createdAt:new Date(Date.now()-3600000)
  })));
  const second=await lab.services.solutions.instantiate(x.id,"start-from-nothing",{
    name:"Second route",team:{kind:"new",name:"Field crew"},want:"Map a route",variables:{},harness:{kind:"fake",model:null}
  },x.user);
  const thread=second.introductionTaskId!, key=newId();
  await lab.services.mail.reply(x.id,x.user.id,thread,{body:"Which road?",deliveryKey:key});
  await x.clear(thread);
  await lab.services.mail.recoverReplies(new Date(Date.now()+360000));
  expect((await x.pending(thread)).map(w=>w.payload.privateReplyRecovery)).toEqual([key]);
  expect(await x.pending()).toEqual([]);
});

it("keeps exhausted direct replies visible only to the author and allows one late answer", async()=>{
  const x=await setup(), turn=await x.direct();
  await x.clear(x.a);
  await lab.db.insert(taskComments).values({id:newId(),companyId:x.id,taskId:x.a,replyTo:turn.id,
    mailKind:"final",authorKind:"system",authorId:SYSTEM_ACTOR.id,body:"No reply"});
  const home=async (userId:string)=>(await readDashboardLifecycle(lab.db,x.id,x.team.businessFunctionId,{userId,role:"owner"})).delivery;
  expect(await home(x.user.id)).toMatchObject({followUpThread:null,phase:"responding"});
  expect(await home(newId())).not.toHaveProperty("followUpThread");
  await lab.services.mail.recoverReplies(new Date(Date.now()+360000));
  expect(await x.pending()).toEqual([]);
  const run=await startRun(lab,x.id,x.agent,x.a);
  const reply=()=>lab.services.tasks.addComment(x.id,x.a,{body:"OK",assignmentResponse:{turnId:turn.id,
    assignmentEffect:{effect:"unchanged"}}},{kind:"agent",id:x.agent,runId:run.id});
  const [first,second]=await Promise.all([reply(),reply()]);
  expect(first.id).toBe(second.id);
  expect(await home(x.user.id)).not.toHaveProperty("followUpThread");
});

it.each(["start-from-nothing","watch-competitors"])("projects the same unstamped question into Home, duty, prompt, release and recovery for %s",async entry=>{
  const x=await setup(entry),turn=await x.post();
  await lab.db.update(taskComments).set({mailKind:null}).where(eq(taskComments.id,turn));
  const home=await readDashboardLifecycle(lab.db,x.id,x.team.businessFunctionId);
  expect.soft(home.delivery?.phase,"Home").toBe("responding");
  const worker=await startRun(lab,x.id,x.agent,x.a);
  const key=await lab.services.keys.issueForAgent(x.id,x.agent,"worker","standing");
  const delivery=await lab.request("POST","/api/v1/agents/me/assignment-delivery",{action:"read_delivery"},boundAgent(key.token,worker.id));
  expect.soft(await delivery.json(), "read_delivery").toMatchObject({
    phase: "responding", pending: 1, blocked: expect.stringMatching(/pending/i),
  });
  await finishRun(lab,worker.id);
  const prompt=await x.tick(x.t);
  expect.soft(prompt.prompt,"executor").toContain(turn);
  await lab.fakeAdapter.releaseAll();
  await lab.runtime.drain();
  const finish=lab.db.transaction(tx=>lab.services.tasks.doneWithin(tx,x.id,x.a,"Ready",{kind:"agent",id:x.agent}));
  await expect.soft(finish,"finish").rejects.toThrow(/pending/i);
  await lab.services.mail.recoverReplies(new Date(Date.now()+360000));
  expect.soft((await x.pending(x.t)).map(w=>w.payload.privateReplyRecovery),"sweep").toEqual([turn]);
});

it("fences an existing worker before a pause commits even without a cancellation callback",async()=>{
  const x=await setup(), worker=await startRun(lab,x.id,x.agent,x.a);
  const callbacks:Array<()=>void>=[];
  await lab.db.transaction(tx=>lab.services.mail.replyWithin(tx,x.id,x.user.id,x.t,
    {body:"Wait",assignmentAction:"pause",deliveryKey:newId()},callbacks));
  const [prior]=await lab.db.select().from(runs).where(eq(runs.id,worker.id));
  expect(prior?.cancelRequestedAt).toBeTruthy();
  const key=await lab.services.keys.issueForAgent(x.id,x.agent,"old","standing");
  const denied=await lab.request("POST","/api/v1/agents/me/assignment-delivery",{action:"read_delivery"},boundAgent(key.token,worker.id));
  expect(denied.status).not.toBe(200);
});

it("orders a message after the reopen even if its transaction started first",async()=>{
  const x=await setup();
  await lab.services.tasks.patch(x.id,x.a,{status:"cancelled"},x.user);
  await lab.db.transaction(async tx=>{
    await tx.execute(sql`select now()`);
    await lab.services.tasks.patch(x.id,x.a,{status:"todo"},x.user);
    await lab.services.mail.replyWithin(tx,x.id,x.user.id,x.t,{deliveryKey:newId(),body:"Which gate?"},[]);
  });
  expect((await readDashboardLifecycle(lab.db,x.id,x.team.businessFunctionId)).delivery?.phase).toBe("responding");
});

it("does not repeatedly enqueue a wake the agent cannot accept",async()=>{
  const x=await setup(),turn=await x.post();
  await x.clear(x.t);
  await lab.db.update(agents).set({lastError:"Disconnected"}).where(eq(agents.id,x.agent));
  for(let i=1;i<=4;i++) await lab.services.mail.recoverReplies(new Date(Date.now()+360000*i));
  expect((await x.events(x.t)).filter(w=>w.payload.privateReplyRecovery===turn)).toHaveLength(0);
});

it("requires an addressed answer on every harness",async()=>{
  const x=await setup(), turn=await x.post();
  const [row]=await lab.db.select().from(taskComments).where(eq(taskComments.id,turn));
  expect(row?.mailKind).toBe("question");
});

it.each(["duplicate","refused"] as const)("rolls back a required handoff on %s without coverage",async kind=>{
  const x=await setup(), turn=await x.post(), key=newId();
  const run=await x.tick(x.t);
  const queue=vi.spyOn(lab.services.wakes,"enqueue").mockResolvedValueOnce(kind==="duplicate" ?
    {kind} : {kind,code:"agent_paused",reason:null,wake:null});
  try{
    expect((await x.answer(turn,run.runId,"amend",key)).status).toBe(409);
    expect(await lab.db.select().from(taskComments).where(eq(taskComments.id,key))).toEqual([]);
    expect((await readDashboardLifecycle(lab.db,x.id,x.team.businessFunctionId)).delivery?.phase).toBe("responding");
  }finally{queue.mockRestore()}
  expect((await x.answer(turn,run.runId,"amend",key)).status).toBe(201);
  expect(await x.pending()).toHaveLength(1);
});

it("gives a direct message priority over a carry-on wake",async()=>{
  const x=await setup();
  await lab.services.wakes.enqueue(null,{companyId:x.id,taskId:x.a,agentId:x.agent,
    reason:"continuation",detail:"carry",payload:{carryOn:true},requestedBy:null});
  const turn=await x.direct();
  expect((await x.pending()).map(w=>[w.reason,w.payload.commentIds])).toEqual([["commented",[turn.id]]]);
});

it("keeps a dropped recovery eligible and never spends an attempt before admission",async()=>{
  const x=await setup(),turn=await x.post();
  await x.clear(x.t);
  for(let n=1;n<=5;n++){
    await lab.services.mail.recoverReplies(new Date(Date.now()+n*360000));
    const [request]=await x.pending(x.t);
    expect(request?.payload.privateReplyRecovery).toBe(turn);
    expect(request?.runId).toBeNull();
    await x.clear(x.t);
  }
  expect((await x.events(x.t)).filter(w=>w.payload.privateReplyRecovery===turn)).toHaveLength(5);
});

it("crosses from Inbox to a direct answer then back before resuming the amended work",async()=>{
  const x=await setup(), t1=await x.post(), direct=await x.direct(), t3=await x.post();
  const run=await x.tick(x.t);
  expect((await x.answer(t3,run.runId)).status).toBe(409);
  expect((await x.answer(t1,run.runId,"amend")).status).toBe(201);
  await lab.fakeAdapter.releaseAll();
  await lab.runtime.drain();
  const active=await x.tick();
  const res=await lab.request("POST","/api/v1/companies/"+x.id+"/tasks/"+x.a+"/comments",{
    body:"I’ll update the route.",assignmentResponse:{turnId:direct.id,assignmentEffect:{effect:"amend"}}
  },boundAgent(active.env.FLYWHEEL_API_KEY!,active.runId));
  expect(res.status,await res.clone().text()).toBe(201);
  expect((await lab.db.select().from(runs).where(eq(runs.id,active.runId)))[0]?.marks.deliveryHandedOff).toBe(true);
  await lab.fakeAdapter.releaseAll();
  await lab.runtime.drain();
  const last=await x.tick(x.t);
  expect((await x.answer(t3,last.runId)).status).toBe(201);
  await lab.fakeAdapter.releaseAll();
  await lab.runtime.drain();
  await x.tick();
  expect(await x.starts()).toHaveLength(2);
});

it("surfaces an answer missing its disposition without asking for a duplicate", async () => {
  const x = await setup(), turn = await x.post();
  await x.clear(x.t);
  await lab.db.insert(taskComments).values({companyId:x.id,id:newId(),taskId:x.t,authorKind:"agent",
    authorId:x.agent,body:"Answered without a decision.",replyTo:turn,mailKind:"final"});
  await lab.services.mail.recoverReplies(new Date(Date.now()+360000));
  expect(await x.pending(x.t)).toHaveLength(0);
  const home = await readDashboardLifecycle(lab.db,x.id,x.team.businessFunctionId);
  expect(home.delivery?.phase).toBe("missingDisposition");
  const worker = await startRun(lab, x.id, x.agent, x.a);
  const key = await lab.services.keys.issueForAgent(x.id, x.agent, "worker", "standing");
  const response = await lab.request("POST", "/api/v1/agents/me/assignment-delivery",
    {action:"read_delivery"}, boundAgent(key.token, worker.id));
  expect(await response.json()).toMatchObject({phase:"missingDisposition", blocked:expect.stringMatching(/reply.*decision/i), pendingTurns:[]});
  await finishRun(lab, worker.id);
  await expect(lab.db.transaction(tx=>lab.services.tasks.doneWithin(tx,x.id,x.a,"Ready",x.user)))
    .rejects.toThrow(/reply.*decision/i);
});

it("loads one ordered set per assignment when both channels need recovery", async () => {
  const x = await setup();
  await x.post();
  await x.direct();
  await x.clear(x.t);
  await x.clear(x.a);
  const facts = vi.spyOn(turnRepo, "loadTurnFacts");
  try {
    await lab.services.mail.recoverReplies(new Date(Date.now()+360000));
    expect(await x.pending(x.t)).toHaveLength(1);
    expect(await x.pending(x.a)).toHaveLength(0);
    expect(facts).toHaveBeenCalledTimes(1);
  } finally { facts.mockRestore(); }
});

it("keeps every source on the wake used to recover an interrupted reply", async () => {
  const x = await setup();
  const first = await x.post(), second = await x.post();
  const queued = await x.pending(x.t);
  expect(queued.map(w => w.payload.commentIds)).toEqual([[first, second]]);
  const run = await x.tick(x.t);
  expect((await x.answer(first, run.runId)).status).toBe(201);
  await lab.fakeAdapter.releaseAll();
  await lab.runtime.drain();
  await lab.db.update(runs).set({ summary: "Route verified." }).where(eq(runs.id, run.runId));
  await lab.services.mail.recoverReplies(new Date(Date.now() + 360000));
  expect((await x.pending(x.t))[0]?.payload).toMatchObject({ privateReplyRecovery: second, savedReplyResult: "Route verified." });
});

it("leaves an unanswered direct turn to bounded recovery after every start", async () => {
  const x = await setup();
  const turn = await x.direct();
  for (let i = 0; i <= 3; i++) {
    await x.tick();
    await lab.fakeAdapter.releaseAll();
    await lab.runtime.drain();
    expect((await x.pending()).map(w => w.reason)).toEqual([]);
    await lab.services.mail.recoverReplies(new Date(Date.now() + 360000));
    expect((await x.pending()).map(w => w.payload.privateReplyRecovery)).toEqual(i === 3 ? [] : [turn.id]);
  }
  expect(await x.starts()).toHaveLength(4);
});

it("does not expose an unaddressed comment on an unstamped assignment thread", async () => {
  const x = await setup(), turn = await x.post();
  await lab.db.update(taskComments).set({ mailKind: null }).where(eq(taskComments.id, turn));
  const run = await x.tick(x.t);
  const comment = await lab.services.tasks.addComment(x.id, x.t, { body: "Internal notes." },
    { kind: "agent", id: x.agent, runId: run.runId });
  const [row] = await lab.db.select().from(taskComments).where(eq(taskComments.id, comment.id));
  expect(row?.mailKind).toBe("internal");
});

it("keeps a message for an unavailable recipient and records only one notice", async () => {
  const x = await setup();
  await lab.db.update(agents).set({ status: "retired" }).where(eq(agents.id, x.agent));
  const turn = await x.post();
  for (let i = 1; i <= 4; i++) await lab.services.mail.recoverReplies(new Date(Date.now() + i * 360000));
  expect(await x.events(x.t)).toHaveLength(0);
  const replies = await lab.db.select().from(taskComments).where(eq(taskComments.replyTo, turn));
  expect(replies.map(r => r.authorKind)).toEqual(["system"]);
});
