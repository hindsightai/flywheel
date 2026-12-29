import { describe, it, expect } from "vitest";
import { DeliverySpecV1 } from "@hindsightai/shared";
import { deliveryTransition } from "../../src/services/assignment-lifecycle";

const spec = { version: 1 as const, outcome: "Restore service", recipient: "Operator", intendedUse: "Respond", outputs: [] };
const continuing = { kind: "ongoing" as const, decision: "Monitor the queue until saturation recovers.",
  nextTriggerId: "181a7568-d395-4de0-9f02-f7aa24b3c7dc" };
const current = { direction: "initial", inventory: [], snapshot: "one", specRevisionId: "r" };
const owner = { runId: "o", duty: {phase:"owner" as const, direction:"initial", generation:0} };
const reviewer = { runId: "r", duty: {phase:"deliveryReview" as const, direction:"initial", generation:1} };
const request = { action:"request_delivery_review" as const };
const accept = { action:"record_delivery_review" as const, decision:"accept" as const, assessment:"The request is ongoing.", reviewedKind:"ongoing" as const, requirements:["ongoing" as const] };
describe("ownership across setup and delivery", () => {
  it("permits a single operator without manufacturing a product", () => {
    expect(DeliverySpecV1.parse({...spec,responsibility:continuing}).responsibility).toEqual(continuing);
    expect(DeliverySpecV1.safeParse({...spec,responsibility:{kind:"bounded"}}).success).toBe(false);
  });
  it("rejects review while there is no decision", () => {
    const facts = {current,previous:null,pending:0,spec:{...spec,responsibility:continuing},evidence:{returns:[],detached:[],operation:null,consideredReturns:undefined,fingerprint:"missing"}};
    expect(deliveryTransition(facts,owner,request)).toMatchObject({kind:"deny",reason:expect.stringContaining("decisionRevisionId")});
  });
  it("requires the reviewer to read the current decision and invalidates changed operations", () => {
    const facts = {evidence:{operation:{decision:{body:"Inspect saturation"},trigger:{id:continuing.nextTriggerId}}},current:{...current, responsibilityDigest:"live"},previous:null,pending:0,spec:{...spec,responsibility:continuing}};
    const started = deliveryTransition(facts,owner,request);
    if(started.kind!=="request") throw Error(started.kind);
    const reviewing = {...facts,previous:started.review};
    expect(deliveryTransition(reviewing,reviewer,accept).kind).toBe("deny");
    const read = deliveryTransition(reviewing,reviewer,{action:"read_delivery"});
    if(read.kind!=="read" || !read.updated) throw Error("missing read");
    const ready = {...facts,previous:read.updated};
    expect(deliveryTransition(ready,reviewer,accept).kind).toBe("accept");
    expect(deliveryTransition(ready,reviewer,{...accept,reviewedKind:"setup"}).kind).toBe("deny");
    expect(deliveryTransition({...ready,current:{...current,responsibilityDigest:"disabled"}},reviewer,accept).kind).toBe("deny");
  });
});
