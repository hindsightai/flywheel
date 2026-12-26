import { describe, expect, it } from "vitest";
import { evaluate, transition } from "../../src/services/assignment-lifecycle";
import type { ReviewRecord } from "../../src/repos/assignment-review";

function beginReview(current: typeof first, previous: ReviewRecord | null, runId: string) {
  const duty = { phase: "owner" as const, direction: current.direction, generation: previous?.generation ?? 0 };
  const result = transition({current, previous, spec: null, pending:0}, {runId, duty}, {action:"request_delivery_review"});
  if (result.kind === "deny") throw new Error(result.reason);
  if (result.kind !== "record") throw new Error(result.kind);
  return result.review;
}

function requestCorrections(current: ReviewRecord, runId: string, assessment: string, affectedKeys?: string[]) {
  const duty = {phase:"deliveryReview" as const, direction:current.direction, generation:current.generation};
  const previous = {...current, reviewerRun:runId, reads:Object.fromEntries(current.inventory.map(i => [i.key,i.revisionId!]))};
  const result = transition({current,previous,spec:null,pending:0}, {runId,duty},
    {action:"record_delivery_review",decision:"changes",assessment,affectedKeys, ...(!affectedKeys && {missingRequirement:assessment})});
  if (result.kind === "deny") throw new Error(result.reason);
  if (result.kind !== "record") throw new Error(result.kind);
  return result.review;
}

const item = (key: string, revisionId: string) => ({ key, revisionId, workProductId: key + "-id", sha256: null });
const first = { direction: "route", snapshot: "v1", specRevisionId: "plan", inventory: [item("map", "a"), item("hours", "b")] };
const next = { ...first, snapshot: "v2", inventory: [item("map", "c"), item("hours", "b")] };
const opened = () => beginReview(first, null, "writer");
const change = () => requestCorrections(opened(), "reviewer", "Wrong entrance", ["map"]);

describe("the scope of a delivery correction", () => {
  it("keeps the prior finding through a fresh session and gives a different result its own correction", () => {
    const second = beginReview(next, change(), "writer2");
    expect(second).toMatchObject({ reads: {}, generation: 2, correction: { assessment: "Wrong entrance", changedKeys: ["map"] } });
    const hours = requestCorrections(second, "reviewer2", "Closed on Sunday", ["hours"]);
    expect(hours.status).toBe("changes");
    const last = beginReview({ ...next, snapshot: "v3" }, hours, "writer3");
    expect(requestCorrections(last, "reviewer3", "Still closed", ["hours"]).status).toBe("unresolved");
  });
  it("does not grant a new budget for a renamed, unchanged or already reviewed product", () => {
    const second = beginReview(next, change(), "owner");
    expect(requestCorrections(second, "r", "Wrong map", ["map"]).status).toBe("unresolved");
    expect(() => requestCorrections(second, "r", "Missing", ["unknown"])).toThrow(/key/);
    const same = beginReview(first, change(), "owner");
    expect(requestCorrections(same, "r", "No progress", ["hours"]).status).toBe("unresolved");
    const renamed = beginReview({ ...next, inventory: [{ ...item("map", "c"), key: "new" }] }, change(), "owner");
    expect(requestCorrections(renamed, "r", "Again", ["new"]).status).toBe("unresolved");
  });
  it("starts over only on a new user direction and preserves the unscoped single correction limit", () => {
    const generic = requestCorrections(opened(), "r", "Missing");
    const second = beginReview(next, generic, "w");
    const unresolved = requestCorrections(second, "r2", "Again", ["hours"]);
    expect(unresolved.status).toBe("unresolved");
    expect(() => beginReview(next, unresolved, "w")).toThrow(/Unresolved/);
    const fresh = beginReview({ ...next, direction: "different" }, unresolved, "w");
    expect(fresh.corrections).toBe(0);
    expect(fresh.correction).toBeUndefined();
  });
});

it("a partial amendment never replenishes the allowance of an unrelated result",()=>{
  const previous = change();
  const current = {...next,direction:"new hours"};
  const result = transition({current,previous,pending:0,spec:null,scoped:["hours-id"]},
    {runId:"new owner",duty:{phase:"owner",generation:1,direction:current.direction}}, {action:"request_delivery_review"});
  if (result.kind!=="record") throw new Error(result.kind);
  expect(requestCorrections(result.review,"r","Still wrong",["map"]).status).toBe("unresolved");
  expect(requestCorrections(result.review,"r","New hours",["hours"]).status).toBe("changes");
});

it.each([
  ["in_progress","deferred",false,"pause"],["todo","coalesced",false,"pause"],
  ["blocked","dependency",true,"resume"],["blocked","dependency",false,undefined],
  ["in_progress","browser_capacity",false,undefined],["done",null,true,undefined],
] as const)("projects the same discussion action the command permits (%s, %s, %s)",(status,blockedReasonCode,held,expected)=>{
  const facts = {status,blockedReasonCode,held};
  expect(evaluate(facts).discussionAction).toBe(expected);
  for (const action of ["pause","resume"] as const)
    expect(transition(facts,{action}).kind === "apply").toBe(expected === action);
});

it("does not let refreshed evidence rewrite the frozen criteria", () => {
  const frozen = {version:1 as const,outcome:"Route",recipient:"Crew",intendedUse:"Visit",outputs:[
    {key:"map",title:"Map",purpose:"Find the site",completionCriteria:["Accessible"],sourceRevisionIds:[]}]};
  const facts = {current:{...first,specRevisionId:"new"},previous:opened(),pending:0,frozen};
  const revise = (criteria:string) => ({...frozen,outputs:[{...frozen.outputs[0]!,completionCriteria:[criteria],sourceRevisionIds:["source"]}]});
  expect(evaluate({...facts,spec:revise("Accessible")}).phase).toBe("reviewing");
  expect(evaluate({...facts,spec:revise("Anything")}).duty).toBe("owner");
  expect(evaluate({...facts,spec:revise("Accessible"),frozen:null}).review).toBeNull();
});

it("hands the next turn across channels without treating a thank-you as a new assignment",()=>{
  const turn = {action:"response" as const,taskId:"task",thread:"mail",amended:false,direct:false,status:"in_progress",waiting:false,next:undefined};
  expect(transition(turn).wake).toBeNull();
  expect(transition({...turn,waiting:true,next:"task"}).wake).toBe("assignment");
  expect(transition({...turn,thread:"task",next:"mail",direct:true}).wake).toBe("thread");
  expect(transition({...turn,waiting:true,next:"mail"}).wake).toBeNull();
  expect(transition({...turn,waiting:true,status:"blocked"}).wake).toBeNull();
});
